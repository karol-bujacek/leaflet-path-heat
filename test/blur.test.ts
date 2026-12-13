import {describe, expect, it} from 'vitest';
import {blurGrid, BlurBuffers, lineGain} from '../src/blur.js';
import type {Grid} from '../src/grid.js';

function gridOf(cols: number, rows: number, cells: [number, number, number][] = [], cellSize = 1): Grid {
    const data = new Float32Array(cols * rows);
    for (const [col, row, v] of cells) data[row * cols + col] = v;
    return {data, cols, rows, x: 0, y: 0, cellSize};
}

function total(g: Grid): number {
    return g.data.reduce((a, b) => a + b, 0);
}

function at(g: Grid, col: number, row: number): number {
    return g.data[row * g.cols + col];
}

/** Columns and rows of the cells that are not 0, as [min, max]. */
function extent(g: Grid): {cols: [number, number]; rows: [number, number]} {
    const cols: [number, number] = [Infinity, -Infinity];
    const rows: [number, number] = [Infinity, -Infinity];
    for (let row = 0; row < g.rows; row++) {
        for (let col = 0; col < g.cols; col++) {
            if (at(g, col, row) === 0) continue;
            cols[0] = Math.min(cols[0], col);
            cols[1] = Math.max(cols[1], col);
            rows[0] = Math.min(rows[0], row);
            rows[1] = Math.max(rows[1], row);
        }
    }
    return {cols, rows};
}

describe('blurGrid', () => {
    it('leaves the grid as it is with blur 0', () => {
        const g = gridOf(5, 4, [[1, 1, 3], [4, 3, 0.5]]);
        const before = g.data.slice();
        expect(blurGrid(g, 0)).toBe(g);
        expect(g.data).toEqual(before);
        blurGrid(g, 0.4); // below half a cell
        expect(g.data).toEqual(before);
    });

    it('keeps the total weight away from the edges', () => {
        const g = gridOf(40, 30, [[20, 15, 1], [12, 10, 2.5], [25, 18, 7], [26, 18, 1]]);
        for (const radius of [1, 2, 3, 5, 8]) {
            const h = gridOf(40, 30);
            h.data.set(g.data);
            blurGrid(h, radius);
            expect(total(h)).toBeCloseTo(11.5, 4);
        }
    });

    it('loses weight only over the edges', () => {
        const g = gridOf(10, 10, [[0, 0, 1]]);
        blurGrid(g, 4);
        const left = total(g);
        expect(left).toBeGreaterThan(0);
        expect(left).toBeLessThan(1);
    });

    it('spreads a single cell symmetrically, as far as the radius', () => {
        const n = 21;
        const c = 10;
        for (const radius of [1, 2, 3, 4, 6, 8]) {
            const g = blurGrid(gridOf(n, n, [[c, c, 1]]), radius);
            expect(extent(g)).toEqual({cols: [c - radius, c + radius], rows: [c - radius, c + radius]});
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    const v = at(g, c + dx, c + dy);
                    expect(at(g, c - dx, c + dy)).toBeCloseTo(v, 7);
                    expect(at(g, c + dx, c - dy)).toBeCloseTo(v, 7);
                    expect(at(g, c + dy, c + dx)).toBeCloseTo(v, 7);
                }
            }
        }
    });

    it('peaks in the middle and falls off like a bell', () => {
        const g = blurGrid(gridOf(31, 31, [[15, 15, 1]]), 9);
        const row = Array.from({length: 10}, (_, d) => at(g, 15 + d, 15));
        for (let d = 1; d < row.length; d++) expect(row[d]).toBeLessThan(row[d - 1]);
        // three boxes of 3: the 1D profile is their convolution, divided by 7^3
        const profile = [1];
        for (let pass = 0; pass < 3; pass++) {
            const next = Array.from({length: profile.length + 6}, () => 0);
            profile.forEach((v, i) => {
                for (let k = 0; k < 7; k++) next[i + k] += v / 7;
            });
            profile.splice(0, profile.length, ...next);
        }
        const middle = (profile.length - 1) / 2;
        for (let d = 0; d < 10; d++) expect(row[d]).toBeCloseTo(profile[middle + d] * profile[middle], 6);
    });

    it('keeps empty cells exactly 0', () => {
        const g = gridOf(60, 20, [[5, 10, 0.1], [6, 10, 1e6], [7, 11, 0.3]]);
        blurGrid(g, 6);
        for (let row = 0; row < g.rows; row++) {
            for (let col = 0; col < g.cols; col++) {
                const v = at(g, col, row);
                expect(v).toBeGreaterThanOrEqual(0);
                if (col > 13 || row < 4 || row > 17) expect(v).toBe(0);
            }
        }
    });

    it('measures the radius in CSS pixels', () => {
        const g = blurGrid(gridOf(21, 21, [[10, 10, 1]], 4), 8); // 2 cells
        expect(extent(g)).toEqual({cols: [8, 12], rows: [8, 12]});
    });

    it('blurs grids smaller than the radius and empty grids', () => {
        const g = blurGrid(gridOf(3, 2, [[1, 0, 1]]), 5);
        expect(g.data.every(v => v > 0)).toBe(true);
        expect(blurGrid(gridOf(0, 0), 5).data.length).toBe(0);
    });

    it('reuses buffers and gives the same result', () => {
        const buffers = new BlurBuffers();
        const big = blurGrid(gridOf(30, 30, [[3, 4, 2]]), 5, buffers);
        const temp = buffers.temp;
        expect(temp.length).toBe(900);
        // a smaller grid in the same buffers, after a different one
        const small = blurGrid(gridOf(12, 12, [[6, 6, 1]]), 3, buffers);
        expect(buffers.temp).toBe(temp);
        expect(small.data).toEqual(blurGrid(gridOf(12, 12, [[6, 6, 1]]), 3).data);
        expect(big.data).toEqual(blurGrid(gridOf(30, 30, [[3, 4, 2]]), 5).data);
    });

    it('works on a subarray of a larger buffer', () => {
        const buffer = new Float32Array(100).fill(9);
        const data = buffer.subarray(0, 25).fill(0);
        data[12] = 1;
        blurGrid({data, cols: 5, rows: 5, x: 0, y: 0, cellSize: 1}, 2);
        expect(total({data, cols: 5, rows: 5, x: 0, y: 0, cellSize: 1})).toBeCloseTo(1, 5);
        expect(buffer[25]).toBe(9);
    });
});

describe('lineGain', () => {
    /** The middle row of a vertical line `width` cells wide, blurred, times the gain. */
    function blurredLine(width: number, radius: number): number[] {
        const size = 2 * (radius + width) + 21;
        const left = (size - width) >> 1;
        const cells: [number, number, number][] = [];
        for (let row = 0; row < size; row++) {
            for (let col = left; col < left + width; col++) cells.push([col, row, 1]);
        }
        const g = blurGrid(gridOf(size, size, cells), radius);
        const gain = lineGain(radius, width, 1);
        return Array.from(g.data.subarray((size >> 1) * size, (size >> 1) * size + size), v => v * gain);
    }

    it('brings the center of a blurred line back to its value', () => {
        for (const [width, radius] of [[1, 8], [2, 8], [3, 8], [4, 5], [2, 1], [1, 30]]) {
            expect(Math.max(...blurredLine(width, radius))).toBeCloseTo(1, 5);
        }
    });

    it('is 1 without a blur and for a line as wide as the blur reaches', () => {
        expect(lineGain(0, 2, 1)).toBe(1);
        expect(lineGain(0.4, 2, 1)).toBe(1);
        expect(lineGain(8, 17, 1)).toBe(1);
        expect(lineGain(8, 100, 1)).toBe(1);
        expect(lineGain(8, 16, 1)).toBeGreaterThan(1);
    });

    it('grows as the line gets narrower than the blur', () => {
        expect(lineGain(8, 1, 1)).toBeGreaterThan(lineGain(8, 2, 1));
        expect(lineGain(8, 2, 1)).toBeGreaterThan(lineGain(8, 4, 1));
        // a line narrower than a cell still touches one
        expect(lineGain(8, 0.2, 1)).toBe(lineGain(8, 1, 1));
    });

    it('measures the radius and the width in CSS pixels', () => {
        expect(lineGain(16, 4, 2)).toBe(lineGain(8, 2, 1));
    });
});
