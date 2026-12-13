import {describe, expect, it} from 'vitest';
import {blurGrid, lineGain} from '../src/blur.js';
import {
    clampCounts, countAt, drawGrid, drawHexes, gradientTable, HexDrawBuffers, normalizeGrid, paintGrid,
    type NormalizeOptions
} from '../src/colorize.js';
import type {Grid} from '../src/grid.js';
import {hexAt} from '../src/hex.js';
import type {HexGrid} from '../src/hexgrid.js';
import {sharedDefaults} from '../src/options.js';

function gridOf(values: number[], cols = values.length, cellSize = 1): Grid {
    return {data: new Float32Array(values), cols, rows: values.length / cols, x: 0, y: 0, cellSize};
}

/** A table whose color i is (i, i, i) with the given opacity, so a pixel's red is its value times 255. */
function grayTable(alpha = 255): Uint8ClampedArray {
    const table = new Uint8ClampedArray(1024);
    for (let i = 0; i < 256; i++) table.set([i, i, i, alpha], 4 * i);
    return table;
}

type ColorizeOptions = NormalizeOptions & {table: Uint8ClampedArray};

/** Normalizes and paints the grid, as the layer does when it doesn't blur. */
function colorizeGrid(grid: Grid, options: ColorizeOptions, image?: ImageData): ImageData {
    return paintGrid(normalizeGrid(grid, options), options.table, image);
}

function colorize(values: number[], options: Partial<ColorizeOptions> = {}): ImageData {
    return colorizeGrid(gridOf(values), {max: 10, scale: 'linear', table: grayTable(), minOpacity: 0, ...options});
}

function normalize(values: number[], options: Partial<NormalizeOptions> = {}): number[] {
    return Array.from(normalizeGrid(gridOf(values), {max: 10, scale: 'linear', minOpacity: 0, ...options}).data);
}

/** The red channel (= value times 255) of each pixel. */
function reds(image: ImageData): number[] {
    return Array.from(image.data.filter((_, i) => i % 4 === 0));
}

function alphas(image: ImageData): number[] {
    return Array.from(image.data.filter((_, i) => i % 4 === 3));
}

function color(table: Uint8ClampedArray, i: number): number[] {
    return Array.from(table.subarray(4 * i, 4 * i + 4));
}

describe('gradientTable', () => {
    it('has 256 colors', () => {
        expect(gradientTable(sharedDefaults.gradient).length).toBe(1024);
    });

    it('has the colors of the first and the last stop at its ends', () => {
        const table = gradientTable({0.4: 'blue', 0.65: 'lime', 1: 'red'});
        expect(color(table, 0)).toEqual([0, 0, 255, 255]);
        // below the first stop: the first stop's color
        expect(color(table, 100)).toEqual([0, 0, 255, 255]);
        expect(color(table, 255)).toEqual([255, 0, 0, 255]);
    });

    it('extends the last stop to the end', () => {
        const table = gradientTable({0: '#000', 0.5: '#fff'});
        expect(color(table, 0)).toEqual([0, 0, 0, 255]);
        expect(color(table, 200)).toEqual([255, 255, 255, 255]);
        expect(color(table, 255)).toEqual([255, 255, 255, 255]);
    });

    it('interpolates between the stops', () => {
        const table = gradientTable({0: '#000', 1: '#fff'});
        for (const i of [64, 128, 192]) expect(Math.abs(table[4 * i] - i)).toBeLessThanOrEqual(1);
    });

    it('keeps the opacity of the colors', () => {
        const table = gradientTable({0: 'rgba(255, 0, 0, 0)', 1: 'rgba(255, 0, 0, 1)'});
        expect(table[3]).toBe(0);
        expect(table[1023]).toBe(255);
    });

    it('throws on an invalid stop', () => {
        expect(() => gradientTable({1.5: 'red'})).toThrow();
    });
});

describe('normalizeGrid', () => {
    it('overwrites the counts with values in 0..1', () => {
        const grid = gridOf([0, 2.5, 10, 20]);
        expect(normalizeGrid(grid, {max: 10, scale: 'linear', minOpacity: 0})).toBe(grid);
        expect(Array.from(grid.data)).toEqual([0, 0.25, 1, 1]);
    });

    it('raises counts above 0 to minOpacity and keeps 0 at 0', () => {
        expect(normalize([0, 0.5, 5], {minOpacity: 0.2})).toEqual([0, Math.fround(0.2), 0.5]);
    });

    it('clamps minOpacity to 0..1', () => {
        expect(normalize([0, 5], {minOpacity: 2})).toEqual([0, 1]);
        expect(normalize([0, 5], {minOpacity: -1})).toEqual([0, 0.5]);
    });
});

describe('countAt', () => {
    it('inverts the built-in scales', () => {
        for (const scale of ['linear', 'sqrt', 'log'] as const) {
            for (const value of [0.05, 0.3, 0.9]) {
                const count = countAt(scale, 40, value);
                expect(count).toBeGreaterThan(0);
                expect(count).toBeLessThan(40);
                expect(normalize([count], {max: 40, scale})[0]).toBeCloseTo(value, 5);
            }
        }
        expect(countAt('linear', 40, 0.25)).toBe(10);
        expect(countAt('sqrt', 40, 0.5)).toBe(10);
    });

    it('finds the count of a rising custom scale by bisection', () => {
        const scale = (count: number, max: number) => (count / max) ** 0.3;
        const count = countAt(scale, 50, 0.4);
        expect(scale(count, 50)).toBeGreaterThanOrEqual(0.4);
        expect(scale(count, 50)).toBeCloseTo(0.4, 6);
        // a step: the first count that reaches it
        expect(countAt(c => (c >= 3 ? 1 : 0), 10, 0.5)).toBeCloseTo(3, 6);
    });

    it('is max when a custom scale stays below the value, and 0 for a value of 0 or no max', () => {
        expect(countAt(() => 0.1, 10, 0.5)).toBe(10);
        expect(countAt(() => NaN, 10, 0.5)).toBe(10);
        expect(countAt('linear', 10, 0)).toBe(0);
        expect(countAt('linear', 10, -1)).toBe(0);
        expect(countAt('linear', 0, 0.5)).toBe(0);
        expect(countAt('sqrt', 10, 1)).toBe(10);
        expect(countAt('sqrt', 10, 2)).toBe(10);
    });
});

describe('clampCounts', () => {
    it('clamps counts above 0 to min..max and keeps 0 at 0', () => {
        const grid = gridOf([0, 0.5, 2, 5, 12, -1, NaN]);
        expect(clampCounts(grid, 2, 10)).toBe(grid);
        expect(Array.from(grid.data)).toEqual([0, 2, 2, 5, 10, 0, 0]);
    });
});

describe('normalizeGrid gain', () => {
    it('multiplies the counts before the scale', () => {
        const [v, zero] = normalize([4, 0], {scale: 'sqrt', max: 16, gain: 2});
        expect(v).toBeCloseTo(Math.sqrt(0.5), 6);
        expect(zero).toBe(0);
        expect(normalize([1], {scale: 'log', max: 3, gain: 3})[0]).toBeCloseTo(1, 6);
    });
});

describe('paintGrid', () => {
    it('paints values with no minimum opacity', () => {
        const image = paintGrid(gridOf([0, 0.01, 0.5, 1, 2]), grayTable());
        expect(alphas(image)).toEqual([0, 3, 128, 255, 255]);
        expect(reds(image)).toEqual([0, 3, 128, 255, 255]);
    });

    it('multiplies the values by the gain before clamping', () => {
        const image = paintGrid(gridOf([0, 0.1, 0.25, 0.5]), grayTable(), undefined, 4);
        expect(alphas(image)).toEqual([0, 102, 255, 255]);
    });

    it('fades the edge of a blurred line out to 0', () => {
        // a vertical line one cell wide with count 1, normalized with minOpacity, blurred, and painted with the gain
        // of the blur; the profile is taken across the middle row, from the line to the right
        const size = 41;
        const values = new Array<number>(size * size).fill(0);
        for (let row = 0; row < size; row++) values[row * size + 20] = 1;
        const grid = normalizeGrid(gridOf(values, size), {max: 10, scale: 'linear', minOpacity: 0.3});
        blurGrid(grid, 8);
        const middle = 20 * size;
        const reach = Array.from(grid.data.slice(middle + 20, middle + size));
        const image = paintGrid(grid, grayTable(), undefined, lineGain(8, 1, 1));
        const profile = alphas(image).slice(middle + 20, middle + size);

        // the center keeps its value (minOpacity), the blur reaches 8 cells out
        expect(Math.abs(profile[0] - 0.3 * 255)).toBeLessThanOrEqual(1);
        expect(reach[8]).toBeGreaterThan(0);
        expect(reach[9]).toBe(0);
        // from the line outwards the opacity never rises and fades out to 0 at the reach, with no jump from
        // minOpacity to 0 there
        for (let i = 1; i < profile.length; i++) expect(profile[i]).toBeLessThanOrEqual(profile[i - 1]);
        expect(profile[8]).toBeGreaterThan(0);
        expect(profile[8]).toBeLessThan(profile[0] / 10);
        expect(profile[9]).toBe(0);
    });
});

describe('normalizeGrid and paintGrid', () => {
    it('makes a pixel per cell', () => {
        const image = colorizeGrid(gridOf([1, 2, 3, 4, 5, 6], 3), {
            max: 6, scale: 'linear', table: grayTable(), minOpacity: 0
        });
        expect([image.width, image.height]).toEqual([3, 2]);
        // 5 / 6 * 255 is 212.5, a bit less in floating point
        expect(reds(image)).toEqual([43, 85, 128, 170, 212, 255]);
    });

    it('leaves cells with count 0 transparent', () => {
        const image = colorize([0, 5, 0], {minOpacity: 0.3});
        expect(alphas(image)).toEqual([0, 128, 0]);
    });

    it('maps the count linearly to the max and clamps above it', () => {
        const image = colorize([1, 2.5, 5, 10, 25]);
        expect(reds(image)).toEqual([26, 64, 128, 255, 255]);
        // opacity follows the value
        expect(alphas(image)).toEqual([26, 64, 128, 255, 255]);
    });

    it('takes a fixed max', () => {
        expect(reds(colorize([4, 8], {max: 8}))).toEqual([128, 255]);
        expect(reds(colorize([4, 8], {max: 16}))).toEqual([64, 128]);
    });

    it('maps with the square root', () => {
        expect(reds(colorize([1, 2.5, 10, 40], {scale: 'sqrt'}))).toEqual(
            [Math.round(255 * Math.sqrt(0.1)), 128, 255, 255]);
    });

    it('maps with the logarithm', () => {
        const log = (c: number): number => Math.round(255 * Math.log(1 + c) / Math.log(11));
        expect(reds(colorize([0.5, 1, 4, 10, 99], {scale: 'log'}))).toEqual([log(0.5), log(1), log(4), 255, 255]);
    });

    it('maps with a function and clamps its result', () => {
        const calls: [number, number][] = [];
        const scale = (count: number, max: number): number => {
            calls.push([count, max]);
            return count === 1 ? 0.5 : count === 2 ? 3 : count === 3 ? -1 : NaN;
        };
        const image = colorize([0, 1, 2, 3, 4], {scale, minOpacity: 0.2});
        expect(reds(image)).toEqual([0, 128, 255, 51, 51]);
        expect(alphas(image)).toEqual([0, 128, 255, 51, 51]);
        // not called for empty cells
        expect(calls).toEqual([[1, 10], [2, 10], [3, 10], [4, 10]]);
    });

    it('raises the value to minOpacity, color included', () => {
        const image = colorize([0.1, 1, 5], {minOpacity: 0.25});
        expect(reds(image)).toEqual([64, 64, 128]);
        expect(alphas(image)).toEqual([64, 64, 128]);
    });

    it('draws every count above 0 fully when the max is not positive', () => {
        expect(reds(colorize([0, 0.5, 3], {max: 0}))).toEqual([0, 255, 255]);
    });

    it('multiplies the opacity by the opacity of the color', () => {
        const image = colorize([5, 10], {table: grayTable(128)});
        expect(alphas(image)).toEqual([64, 128]);
    });

    it('colors by the gradient', () => {
        const table = gradientTable({0: 'blue', 1: 'red'});
        const image = colorize([10, 0.0001], {table, minOpacity: 0});
        expect(Array.from(image.data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
        expect(Array.from(image.data.subarray(4, 7))).toEqual([0, 0, 255]);
    });

    it('reuses an image of the same size', () => {
        const options = {max: 10, scale: 'linear' as const, table: grayTable(), minOpacity: 0};
        const first = colorizeGrid(gridOf([5, 10], 2), options);
        const second = colorizeGrid(gridOf([10, 0], 2), options, first);
        expect(second).toBe(first);
        expect(alphas(second)).toEqual([255, 0]);
        expect(colorizeGrid(gridOf([1, 2, 3], 3), options, first)).not.toBe(first);
    });

    it('throws on an unknown scale', () => {
        expect(() => colorize([1], {scale: 'cubic' as 'linear'})).toThrow('Unknown scale');
    });
});

describe('drawGrid', () => {
    function canvas(width: number, height: number): CanvasRenderingContext2D {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        return c.getContext('2d')!;
    }

    it('draws each cell as a sharp square at the grid position', () => {
        // 2 x 2 cells of 4 px, the grid starting 2 px left of and above the view
        const grid = {...gridOf([10, 0, 5, 10], 2, 4), x: -2, y: -2};
        const image = colorizeGrid(grid, {max: 10, scale: 'linear', table: grayTable(), minOpacity: 1});
        const ctx = canvas(8, 8);
        ctx.imageSmoothingEnabled = true;
        drawGrid(ctx, grid, image, document.createElement('canvas'));

        const pixels = ctx.getImageData(0, 0, 8, 8).data;
        const rows = [];
        for (let y = 0; y < 8; y++) {
            let row = '';
            for (let x = 0; x < 8; x++) row += pixels[4 * (8 * y + x) + 3] ? 'x' : '.';
            rows.push(row);
        }
        expect(rows).toEqual([
            'xx......',
            'xx......',
            'xxxxxx..',
            'xxxxxx..',
            'xxxxxx..',
            'xxxxxx..',
            '........',
            '........'
        ]);
        // no smoothing: only full opacity, and smoothing is set back
        expect(new Set(pixels.filter((_, i) => i % 4 === 3))).toEqual(new Set([0, 255]));
        expect(ctx.imageSmoothingEnabled).toBe(true);
    });

    it('draws a grid smaller than the scratch canvas', () => {
        const scratch = document.createElement('canvas');
        scratch.width = 50;
        scratch.height = 50;
        const grid = gridOf([10, 10], 2);
        const image = colorizeGrid(grid, {max: 10, scale: 'linear', table: grayTable(), minOpacity: 0});
        const ctx = canvas(4, 1);
        drawGrid(ctx, grid, image, scratch);
        expect(Array.from(ctx.getImageData(0, 0, 4, 1).data.filter((_, i) => i % 4 === 3))).toEqual([255, 255, 0, 0]);
    });

    it('draws nothing for an empty grid', () => {
        const grid = gridOf([], 0);
        const image = colorizeGrid(grid, {max: 10, scale: 'linear', table: grayTable(), minOpacity: 0});
        expect(() => drawGrid(canvas(2, 2), grid, image, document.createElement('canvas'))).not.toThrow();
    });
});

describe('drawHexes', () => {
    const SQRT3 = Math.sqrt(3);

    function canvas(width: number, height: number): CanvasRenderingContext2D {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        return c.getContext('2d')!;
    }

    /** A grid of hexagons of size 10 whose hexagon 0, 0 is centered at view pixel x, y; `r0` and `c0` are 0. */
    function hexGridOf(values: number[], cols: number, x = 20, y = 20, hexSize = 10): HexGrid {
        return {data: new Float32Array(values), cols, rows: values.length / cols, r0: 0, c0: 0, x, y, hexSize};
    }

    function pixel(ctx: CanvasRenderingContext2D, x: number, y: number): number[] {
        return Array.from(ctx.getImageData(x, y, 1, 1).data);
    }

    it('fills each hexagon with the color and opacity of its value, like paintGrid', () => {
        const table = gradientTable({0: 'rgb(0, 0, 255)', 1: 'rgb(255, 0, 0)'});
        const values = [1, 0.5, 0, 0.2];
        const ctx = canvas(80, 60);
        drawHexes(ctx, hexGridOf(values, 2), table);

        // the centers of the hexagons: row 1 is half a hexagon to the right
        const w = 10 * SQRT3;
        const centers = [[20, 20], [20 + w, 20], [20 + w / 2, 35], [20 + 1.5 * w, 35]];
        const painted = paintGrid(hexGridOf(values, 4), table);
        for (let i = 0; i < 4; i++) {
            const [x, y] = centers[i];
            const got = pixel(ctx, Math.floor(x), Math.floor(y));
            const want = Array.from(painted.data.subarray(4 * i, 4 * i + 4));
            if (want[3] === 0) {
                expect(got[3]).toBe(0);
                continue;
            }
            // the canvas stores colors premultiplied: allow rounding
            expect(Math.abs(got[3] - want[3])).toBeLessThanOrEqual(1);
            for (let c = 0; c < 3; c++) expect(Math.abs(got[c] - want[c])).toBeLessThanOrEqual(3);
        }
    });

    it('draws hexagons of the right shape where the hexagon grid has them', () => {
        // hexagon 0, 0 alone, centered at 30, 30: each pixel center well inside it is drawn, well outside it is not
        const ctx = canvas(60, 60);
        drawHexes(ctx, hexGridOf([1], 1, 30, 30), grayTable());
        const data = ctx.getImageData(0, 0, 60, 60).data;
        const hex = {q: 0, r: 0};
        for (let y = 0; y < 60; y++) {
            for (let x = 0; x < 60; x++) {
                const a = data[4 * (60 * y + x) + 3];
                // the hexagon of the pixel center, and of points 1 px away: away from the edges, they agree
                const px = x + 0.5 - 30;
                const py = y + 0.5 - 30;
                const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => {
                    hexAt(px + dx, py + dy, 10, hex);
                    return hex.q === 0 && hex.r === 0;
                });
                if (around.every(Boolean)) expect(a).toBe(255);
                else if (!around.some(Boolean)) expect(a).toBe(0);
            }
        }
    });

    it('leaves no seams between hexagons of the same color', () => {
        // a 3 x 3 block of the same value: the shared edges inside it are fully opaque
        const ctx = canvas(80, 70);
        drawHexes(ctx, hexGridOf(new Array(9).fill(1), 3), grayTable());
        const w = 10 * SQRT3;
        // the edge between hexagons 0, 1 and 1, 1 of row 1 (x = 20 + w), and the corner below it
        for (let y = 31; y <= 39; y++) expect(pixel(ctx, Math.floor(20 + w), y)[3]).toBe(255);
    });

    it('draws only within the view and reuses its buffers', () => {
        const buffers = new HexDrawBuffers();
        const ctx = canvas(30, 30);
        // a grid larger than the canvas, starting left of and above it
        drawHexes(ctx, hexGridOf(new Array(64).fill(0.5), 8, -5, -5), grayTable(), buffers);
        const order = buffers.order;
        expect(order.length).toBe(64);
        expect(pixel(ctx, 15, 15)[3]).toBe(128);
        drawHexes(ctx, hexGridOf([1, 1], 2), grayTable(), buffers);
        expect(buffers.order).toBe(order);
    });

    it('draws nothing for an empty grid or values of 0', () => {
        const ctx = canvas(20, 20);
        expect(() => drawHexes(ctx, hexGridOf([], 0), grayTable())).not.toThrow();
        drawHexes(ctx, hexGridOf([0, 0, NaN, -1], 2, 5, 5), grayTable());
        expect(Array.from(ctx.getImageData(0, 0, 20, 20).data).every(v => v === 0)).toBe(true);
    });

    it('skips colors that are transparent in the gradient', () => {
        const ctx = canvas(40, 40);
        drawHexes(ctx, hexGridOf([1], 1), grayTable(0));
        expect(pixel(ctx, 20, 20)[3]).toBe(0);
    });
});
