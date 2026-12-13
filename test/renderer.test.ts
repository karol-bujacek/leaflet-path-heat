import {describe, expect, it} from 'vitest';
import {computeGrid, type GridPaths, type GridView} from '../src/grid.js';
import {dataCounts, sortedPercentile, viewMax} from '../src/normalize.js';
import {rendererFor, type RenderInput} from '../src/renderer.js';

type Points = [number, number][];

function pathsOf(list: Points[]): GridPaths {
    const coords: number[] = [];
    const offsets = [0];
    for (const points of list) {
        for (const [x, y] of points) coords.push(x, y);
        offsets.push(coords.length / 2);
    }
    return {
        coords: new Float64Array(coords),
        offsets: new Uint32Array(offsets),
        weights: new Float32Array(list.length).fill(1),
        pathCount: list.length
    };
}

/** A seeded random number generator, so that failures can be repeated. */
function random(seed: number): () => number {
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
    };
}

/** Paths of a few points each, in zoom-0 pixels around (100, 100). */
function randomPaths(rand: () => number, count: number): GridPaths {
    const list: Points[] = [];
    for (let i = 0; i < count; i++) {
        const path: Points = [];
        let x = 95 + rand() * 10;
        let y = 95 + rand() * 10;
        for (let j = 0; j < 6; j++) {
            path.push([x, y]);
            x += (rand() - 0.5) * 2;
            y += (rand() - 0.5) * 2;
        }
        list.push(path);
    }
    return pathsOf(list);
}

const rand = random(7);
const paths = randomPaths(rand, 60);

// zoom-0 pixels times 64: the paths span about 1000 px; a view of 400 x 300 in their middle, at an odd offset
const scale = 64;
const view: GridView = {origin: {x: 6200 + 3.5, y: 6250 + 1.25}, size: {x: 400, y: 300}, scale};
// a view that shows all paths
const all: GridView = {origin: {x: 5600, y: 5600}, size: {x: 1600, y: 1600}, scale};

function maxes(blur: number, pixelRatio: number, width: number, v: GridView) {
    const input: RenderInput = {paths, width, pixelRatio};
    const renderer = rendererFor({style: 'smooth', styleOptions: {blur}});
    renderer.grid(input, v);
    // cells of blur CSS pixels, or one device pixel without blur
    const cellSize = blur > 0 ? blur : 1 / pixelRatio;
    const expected = computeGrid(paths, v, {cellSize, width, pixelRatio});
    return {renderer, input, expected, cellSize};
}

describe('smooth max', () => {
    for (const [blur, pixelRatio, width] of [[8, 1, 2], [5, 1, 12], [6, 2, 3], [0, 1, 2], [0, 2, 2]]) {
        it(`counts the view in cells of blur ${blur} px (pixel ratio ${pixelRatio}, width ${width})`, () => {
            const {renderer, input, expected} = maxes(blur, pixelRatio, width, view);
            const counts = renderer.maxCounts(input, view);
            expect(Array.from(counts.data)).toEqual(Array.from(expected.data));
            for (const p of [0.5, 0.99, 1]) expect(viewMax(counts, p)).toBe(viewMax(expected, p));
        });

        it(`counts all data in cells of blur ${blur} px (pixel ratio ${pixelRatio}, width ${width})`, () => {
            const {renderer, input, cellSize} = maxes(blur, pixelRatio, width, all);
            const counts = renderer.dataCounts(input, scale);
            expect(Array.from(counts)).toEqual(Array.from(dataCounts(paths, {scale, cellSize, width, pixelRatio})));
            // the view shows all data: 'view' and 'data' agree
            const viewCounts = renderer.maxCounts(input, all);
            for (const p of [0.5, 0.99, 1]) expect(sortedPercentile(counts, p)).toBe(viewMax(viewCounts, p));
        });
    }

    it('counts in more paths than one pixel holds, when paths run side by side', () => {
        // 10 parallel paths, 1 px apart at zoom 6
        const band = pathsOf(Array.from({length: 10}, (_, i) => [[90, 100 + i / 64], [110, 100 + i / 64]] as Points));
        const input: RenderInput = {paths: band, width: 2, pixelRatio: 1};
        const renderer = rendererFor({style: 'smooth', styleOptions: {blur: 8}});
        const grid = renderer.grid(input, view);
        expect(viewMax(grid, 1)).toBeLessThanOrEqual(2);
        expect(viewMax(renderer.maxCounts(input, view), 1)).toBeGreaterThanOrEqual(8);
    });

    it('takes the cells of the max from the blur, so that its data counts are cleared when the blur changes', () => {
        const renderer = rendererFor({style: 'smooth', styleOptions: {blur: 8}});
        const key = renderer.cellKey;
        expect(rendererFor({style: 'smooth', styleOptions: {blur: 4}}, renderer).cellKey).not.toBe(key);
    });

    it('a pixel grid takes the max from the grid that is drawn', () => {
        const input: RenderInput = {paths, width: 2, pixelRatio: 1};
        const renderer = rendererFor({style: 'pixel', styleOptions: {cellSize: 8}});
        const grid = renderer.grid(input, view);
        expect(renderer.maxCounts(input, view)).toBe(grid);
    });
});
