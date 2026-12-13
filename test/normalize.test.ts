import {describe, expect, it} from 'vitest';
import {computeGrid, type Grid, type GridPaths} from '../src/grid.js';
import {computeHexGrid} from '../src/hexgrid.js';
import {
    dataCounts, DataCountsCache, hexDataCounts, resolveMax, sortedPercentile, viewMax, ViewMaxBuffers,
    type DataCountsOptions, type HexDataCountsOptions
} from '../src/normalize.js';

type Points = [number, number][];

function pathsOf(list: (Points | {points: Points; weight: number})[]): GridPaths {
    const coords: number[] = [];
    const offsets = [0];
    const weights: number[] = [];
    for (const path of list) {
        const points = Array.isArray(path) ? path : path.points;
        for (const [x, y] of points) coords.push(x, y);
        offsets.push(coords.length / 2);
        weights.push(Array.isArray(path) ? 1 : path.weight);
    }
    return {
        coords: new Float64Array(coords),
        offsets: new Uint32Array(offsets),
        weights: new Float32Array(weights),
        pathCount: list.length
    };
}

function gridOf(values: number[], cols = values.length): Grid {
    return {data: new Float32Array(values), cols, rows: values.length / cols, x: 0, y: 0, cellSize: 1};
}

/** Nearest-rank percentile of the values above 0, by sorting. */
function sortedNonZero(values: ArrayLike<number>): Float32Array {
    return Float32Array.from(values).filter(v => v > 0).sort();
}

/** A seeded random number generator, so that failures can be repeated. */
function random(seed: number): () => number {
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
    };
}

function randomPaths(rand: () => number, count: number, points: number, size: number, weights = false): GridPaths {
    const list = [];
    for (let i = 0; i < count; i++) {
        const path: Points = [];
        let x = rand() * size;
        let y = rand() * size;
        for (let j = 0; j < points; j++) {
            path.push([x, y]);
            x += (rand() - 0.5) * size / 4;
            y += (rand() - 0.5) * size / 4;
        }
        list.push(weights ? {points: path, weight: Math.round(rand() * 4) / 2} : path);
    }
    return pathsOf(list);
}

/** The counts above 0 of a grid that covers all of the paths, sorted. */
function countsInGrid(paths: GridPaths, options: DataCountsOptions, extent: number): Float32Array {
    const g = computeGrid(paths, {origin: {x: -extent, y: -extent}, size: {x: 2 * extent, y: 2 * extent},
        scale: options.scale}, options);
    return sortedNonZero(g.data);
}

describe('resolveMax', () => {
    it('keeps a fixed max', () => {
        expect(resolveMax(12.5)).toBe(12.5);
    });

    it('resolves auto to the 0.99 percentile of the view', () => {
        expect(resolveMax('auto')).toEqual({from: 'view', percentile: 0.99});
    });

    it('fills in the default percentile', () => {
        expect(resolveMax({from: 'data'})).toEqual({from: 'data', percentile: 0.99});
        expect(resolveMax({from: 'view', percentile: 0.5})).toEqual({from: 'view', percentile: 0.5});
        expect(resolveMax({from: 'data', percentile: 0})).toEqual({from: 'data', percentile: 0});
        expect(resolveMax({from: 'data', percentile: 1})).toEqual({from: 'data', percentile: 1});
    });

    it('throws on an invalid max', () => {
        for (const max of [0, -1, NaN]) expect(() => resolveMax(max)).toThrow('Invalid max');
        expect(() => resolveMax({from: 'view', percentile: 1.5})).toThrow('percentile');
        expect(() => resolveMax({from: 'view', percentile: -0.1})).toThrow('percentile');
        expect(() => resolveMax({from: 'view', percentile: NaN})).toThrow('percentile');
        expect(() => resolveMax({from: 'all' as 'view'})).toThrow('max.from');
    });
});

describe('sortedPercentile', () => {
    const hundred = Float32Array.from({length: 100}, (_, i) => i + 1);

    it('takes the nearest rank', () => {
        expect(sortedPercentile(hundred, 0.99)).toBe(99);
        expect(sortedPercentile(hundred, 0.5)).toBe(50);
        expect(sortedPercentile(hundred, 0.505)).toBe(51);
        expect(sortedPercentile(hundred, 1)).toBe(100);
        expect(sortedPercentile(hundred, 0)).toBe(1);
    });

    it('is the largest value for p = 0.99 when there are few values', () => {
        expect(sortedPercentile([1, 2, 7], 0.99)).toBe(7);
        expect(sortedPercentile([4], 0)).toBe(4);
    });

    it('is 0 without values', () => {
        expect(sortedPercentile([], 0.99)).toBe(0);
    });
});

describe('viewMax', () => {
    it('takes the percentile of the cells above 0 only', () => {
        // 90 empty cells would make the median 0 if they counted
        const values = new Array<number>(100).fill(0);
        for (let i = 0; i < 10; i++) values[i * 10] = i + 1;
        const g = gridOf(values, 10);
        expect(viewMax(g, 0.5)).toBe(5);
        expect(viewMax(g, 1)).toBe(10);
        expect(viewMax(g, 0.99)).toBe(10);
        expect(viewMax(g, 0.9)).toBe(9);
        expect(viewMax(g, 0)).toBe(1);
    });

    it('is 0 for an empty grid', () => {
        expect(viewMax(gridOf([0, 0, 0, 0], 2), 0.99)).toBe(0);
        expect(viewMax(gridOf([]), 0.5)).toBe(0);
    });

    it('equals the percentile of the sorted cells', () => {
        const rand = random(7);
        const buffers = new ViewMaxBuffers();
        for (let trial = 0; trial < 20; trial++) {
            // many repeated values (as counts are) and fractions (weights, blur)
            const values = Array.from({length: 2000}, () => {
                const r = rand();
                return r < 0.6 ? 0 : r < 0.9 ? Math.ceil(rand() * 5) : rand() * 50;
            });
            const g = gridOf(values, 40);
            const sorted = sortedNonZero(values);
            for (const p of [0, 0.1, 0.5, 0.75, 0.9, 0.99, 0.999, 1]) {
                expect(viewMax(g, p, buffers)).toBe(sortedPercentile(sorted, p));
            }
        }
    });

    it('leaves the grid as it is and reuses its buffers', () => {
        const values = [0, 3, 1, 0, 2, 5, 4, 0];
        const g = gridOf(values, 4);
        const buffers = new ViewMaxBuffers();
        expect(viewMax(g, 0.5, buffers)).toBe(3);
        const kept = buffers.values;
        expect(viewMax(gridOf([1, 2, 3]), 0.5, buffers)).toBe(2);
        expect(buffers.values).toBe(kept);
        expect(Array.from(g.data)).toEqual(values);
    });
});

describe('dataCounts', () => {
    const options: DataCountsOptions = {scale: 1, cellSize: 1, width: 0};

    it('counts each path once per cell, with its weight', () => {
        const loop: Points = [[0.5, 0.5], [3.5, 0.5], [3.5, 2.5], [0.5, 2.5], [0.5, 0.5], [3.5, 0.5], [3.5, 2.5]];
        const counts = dataCounts(pathsOf([loop, {points: [[0.5, 0.5], [2.5, 0.5]], weight: 2.5}]), options);
        // the loop touches its 10 border cells once; the second path adds 2.5 to 3 of them
        expect(Array.from(counts)).toEqual([1, 1, 1, 1, 1, 1, 1, 3.5, 3.5, 3.5]);
    });

    it('is sorted', () => {
        const counts = dataCounts(randomPaths(random(3), 50, 20, 100), options);
        for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    });

    it('has the counts of a grid that covers all paths', () => {
        const rand = random(11);
        for (const opts of [
            {scale: 1, cellSize: 1, width: 0},
            {scale: 1, cellSize: 1, width: 3},
            {scale: 4, cellSize: 8, width: 2},
            {scale: 0.5, cellSize: 1, width: 5, pixelRatio: 2},
            {scale: 2, cellSize: 3, width: 12}
        ]) {
            const paths = randomPaths(rand, 40, 15, 60, true);
            expect(dataCounts(paths, opts)).toEqual(countsInGrid(paths, opts, 400));
        }
    });

    it('takes the width in units of widthScale', () => {
        const rand = random(5);
        const paths = randomPaths(rand, 20, 10, 50);
        const widthScale = Float32Array.from({length: paths.coords.length / 2}, () => 0.5 + rand());
        const opts = {scale: 2, cellSize: 2, width: 3, widthScale};
        expect(dataCounts(paths, opts)).toEqual(countsInGrid(paths, opts, 400));
    });

    it('works with negative and large coordinates', () => {
        const paths = pathsOf([[[-1000.5, -20.5], [-990.5, -20.5]], [[1e6, 1e6], [1e6 + 5, 1e6]]]);
        expect(Array.from(dataCounts(paths, options))).toEqual(new Array(17).fill(1));
    });

    it('works when cell keys would not fit a number exactly', () => {
        // a world of 256 zoom-0 pixels at zoom 22 with 1 px cells: 2^30 x 2^30 cells
        const scale = 2 ** 22;
        const paths = pathsOf([
            [[0.1, 0.1], [0.1 + 3 / scale, 0.1]],
            [[255.9, 255.9], [255.9 + 3 / scale, 255.9]],
            [[0.1, 0.1], [0.1 + 1 / scale, 0.1]]
        ]);
        // 4 cells at the top-left, 2 of them shared with the third path, and 4 cells at the bottom-right
        expect(Array.from(dataCounts(paths, {scale, cellSize: 1, width: 0}))).toEqual([1, 1, 1, 1, 1, 1, 2, 2]);
    });

    it('skips paths of fewer than two points and paths of weight 0', () => {
        const paths = pathsOf([[[1, 1]], {points: [[0, 0], [5, 0]], weight: 0}]);
        expect(dataCounts(paths, options).length).toBe(0);
        expect(dataCounts(pathsOf([]), options).length).toBe(0);
    });

    it('throws on an invalid cell size', () => {
        expect(() => dataCounts(pathsOf([[[0, 0], [1, 1]]]), {...options, cellSize: 0})).toThrow('cell size');
    });

    it('gives the same max as the view when the view covers all data', () => {
        const paths = randomPaths(random(9), 60, 20, 80);
        const opts = {scale: 1, cellSize: 1, width: 2};
        const g = computeGrid(paths, {origin: {x: -400, y: -400}, size: {x: 800, y: 800}, scale: 1}, opts);
        const counts = dataCounts(paths, opts);
        for (const p of [0.5, 0.9, 0.99, 1]) expect(sortedPercentile(counts, p)).toBe(viewMax(g, p));
    });
});

/** The counts above 0 of a hexagon grid that covers all of the paths, sorted. */
function countsInHexGrid(paths: GridPaths, options: HexDataCountsOptions, extent: number): Float32Array {
    const g = computeHexGrid(paths, {origin: {x: -extent, y: -extent}, size: {x: 2 * extent, y: 2 * extent},
        scale: options.scale}, options);
    return sortedNonZero(g.data);
}

describe('hexDataCounts', () => {
    const options: HexDataCountsOptions = {scale: 1, hexSize: 2, width: 0};

    it('counts each path once per hexagon, with its weight', () => {
        // a horizontal loop driven three times through the centers of hexagons 0..3 of row 0, and a shorter path
        const w = 2 * Math.sqrt(3);
        const loop: Points = [[0, 0], [3 * w, 0], [0, 0], [3 * w, 0], [0, 0]];
        const counts = hexDataCounts(pathsOf([loop, {points: [[0, 0], [w, 0]], weight: 2.5}]), options);
        expect(Array.from(counts)).toEqual([1, 1, 3.5, 3.5]);
    });

    it('has the counts of a hexagon grid that covers all paths', () => {
        const rand = random(12);
        for (const opts of [
            {scale: 1, hexSize: 1, width: 0},
            {scale: 1, hexSize: 1, width: 3},
            {scale: 4, hexSize: 8, width: 2},
            {scale: 4, hexSize: 3, width: 20},
            {scale: 0.5, hexSize: 1, width: 5, pixelRatio: 2},
            {scale: 2, hexSize: 3, width: 12}
        ]) {
            const paths = randomPaths(rand, 40, 15, 60, true);
            expect(hexDataCounts(paths, opts)).toEqual(countsInHexGrid(paths, opts, 400));
        }
    });

    it('takes the width in units of widthScale', () => {
        const rand = random(6);
        const paths = randomPaths(rand, 20, 10, 50);
        const widthScale = Float32Array.from({length: paths.coords.length / 2}, () => 0.5 + rand());
        const opts = {scale: 2, hexSize: 2, width: 6, widthScale};
        expect(hexDataCounts(paths, opts)).toEqual(countsInHexGrid(paths, opts, 400));
    });

    it('works with negative and large coordinates', () => {
        const near: Points = [[-1000.5, -20.5], [-990.5, -20.5]];
        const far: Points = [[1e6, 1e6], [1e6 + 5, 1e6]];
        // the counts of the views around each path
        const around = (path: Points, x: number, y: number) => Array.from(computeHexGrid(pathsOf([path]),
            {origin: {x: x - 50, y: y - 50}, size: {x: 100, y: 100}, scale: 1}, options).data).filter(v => v > 0);
        const expected = [...around(near, -1000, -20), ...around(far, 1e6, 1e6)];
        expect(expected.length).toBeGreaterThan(4);
        expect(Array.from(hexDataCounts(pathsOf([near, far]), options))).toEqual(expected);
    });

    it('works when hexagon keys would not fit a number exactly', () => {
        // a world of 256 zoom-0 pixels at zoom 22 with hexagons of 1 px: about 2^30 x 2^30 hexagons
        const scale = 2 ** 22;
        const opts = {scale, hexSize: 1, width: 0};
        const a: Points = [[0.1, 0.1], [0.1 + 4 / scale, 0.1]];
        const b: Points = [[255.9, 255.9], [255.9 + 4 / scale, 255.9]];
        const one = hexDataCounts(pathsOf([a]), opts).length;
        expect(one).toBeGreaterThan(1);
        expect(Array.from(hexDataCounts(pathsOf([a, b, a]), opts))).toEqual(
            [...new Array(hexDataCounts(pathsOf([b]), opts).length).fill(1), ...new Array(one).fill(2)]);
    });

    it('skips paths of fewer than two points and paths of weight 0', () => {
        const paths = pathsOf([[[1, 1]], {points: [[0, 0], [5, 0]], weight: 0}]);
        expect(hexDataCounts(paths, options).length).toBe(0);
        expect(hexDataCounts(pathsOf([]), options).length).toBe(0);
    });

    it('throws on an invalid hexagon size', () => {
        expect(() => hexDataCounts(pathsOf([[[0, 0], [1, 1]]]), {...options, hexSize: 0})).toThrow('hex size');
    });

    it('gives the same max as the view when the view covers all data', () => {
        const paths = randomPaths(random(10), 60, 20, 80);
        const opts = {scale: 1, hexSize: 3, width: 2};
        const g = computeHexGrid(paths, {origin: {x: -400, y: -400}, size: {x: 800, y: 800}, scale: 1}, opts);
        const counts = hexDataCounts(paths, opts);
        for (const p of [0.5, 0.9, 0.99, 1]) expect(sortedPercentile(counts, p)).toBe(viewMax(g, p));
    });
});

describe('DataCountsCache', () => {
    it('computes the counts once per zoom', () => {
        const cache = new DataCountsCache();
        let calls = 0;
        const compute = (): Float32Array => {
            calls++;
            return new Float32Array([calls]);
        };
        const at10 = cache.get(10, compute);
        expect(cache.get(10, compute)).toBe(at10);
        expect(calls).toBe(1);
        expect(cache.get(11, compute)).not.toBe(at10);
        expect(cache.get(10, compute)).toBe(at10);
        expect(calls).toBe(2);
    });

    it('drops the counts when cleared', () => {
        const cache = new DataCountsCache();
        let calls = 0;
        const compute = (): Float32Array => new Float32Array([++calls]);
        cache.get(5, compute);
        cache.clear();
        expect(cache.get(5, compute)[0]).toBe(2);
    });

    it('keeps the last 8 zoom levels used', () => {
        const cache = new DataCountsCache();
        const computed: number[] = [];
        const compute = (zoom: number) => (): Float32Array => {
            computed.push(zoom);
            return new Float32Array(0);
        };
        for (let zoom = 0; zoom < 8; zoom++) cache.get(zoom, compute(zoom));
        cache.get(0, compute(0)); // used again: now the most recent
        cache.get(8, compute(8)); // drops zoom 1
        cache.get(0, compute(0));
        cache.get(1, compute(1));
        expect(computed).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 1]);
    });
});
