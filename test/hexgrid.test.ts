import {describe, expect, it} from 'vitest';
import {GridBuffers, type GridPaths, type GridView} from '../src/grid.js';
import {hexAt, hexCenter, hexCorners, walkHexes} from '../src/hex.js';
import {computeHexGrid, type HexGrid, type HexGridOptions} from '../src/hexgrid.js';

const SQRT3 = Math.sqrt(3);

type Point = [number, number];
type TestPath = Point[] | {points: Point[]; weight: number};

/** A deterministic pseudo-random sequence in 0..1. */
function random(seed: number): () => number {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

function pathsOf(list: TestPath[]): GridPaths {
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

function view(x: number, y: number, width: number, height: number, scale = 1): GridView {
    return {origin: {x, y}, size: {x: width, y: height}, scale};
}

function hexGrid(list: TestPath[], v: GridView, options: Partial<HexGridOptions> = {}): HexGrid {
    return computeHexGrid(pathsOf(list), v, {hexSize: 10, width: 0, ...options});
}

const key = (q: number, r: number) => `${q},${r}`;

/** The hexagons of the grid with a count, by axial coordinates. */
function counts(g: HexGrid): Map<string, number> {
    const result = new Map<string, number>();
    for (let i = 0; i < g.rows; i++) {
        const r = g.r0 + i;
        for (let j = 0; j < g.cols; j++) {
            const v = g.data[i * g.cols + j];
            if (v) result.set(key(g.c0 + j - Math.floor(r / 2), r), v);
        }
    }
    return result;
}

function walk(a: Point, b: Point, size: number): string[] {
    const hexes: string[] = [];
    walkHexes(a[0], a[1], b[0], b[1], size, (q, r) => hexes.push(key(q, r)));
    return hexes;
}

/** The hexagons of hexAt at the points, in order, without repeating the same one twice in a row. */
function hexesAt(points: Point[], size: number): string[] {
    const hexes: string[] = [];
    for (const [x, y] of points) {
        const hex = hexAt(x, y, size);
        if (hexes.at(-1) !== key(hex.q, hex.r)) hexes.push(key(hex.q, hex.r));
    }
    return hexes;
}

/** The part of the segment inside the open hexagon (Cyrus–Beck), as the length of its parameter range. */
function insideHex(a: Point, b: Point, q: number, r: number, size: number): number {
    const c = hexCorners(q, r, size);
    let t0 = 0, t1 = 1;
    for (let i = 0; i < 6; i++) {
        const [x0, y0, x1, y1] = [c[2 * i], c[2 * i + 1], c[(2 * i + 2) % 12], c[(2 * i + 3) % 12]];
        // inside is to the right of each edge, clockwise on screen
        const side = (x: number, y: number) => (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
        const sa = side(a[0], a[1]);
        const sb = side(b[0], b[1]);
        if (sa <= 0 && sb <= 0) return 0;
        if (sa < 0 || sb < 0) {
            const t = sa / (sa - sb);
            if (sa < 0) t0 = Math.max(t0, t);
            else t1 = Math.min(t1, t);
        }
    }
    return t1 - t0;
}

/** The distance from the point to the segment. */
function distanceToSegment(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** The hexagons near the segment, by brute force. */
function hexesNear(a: Point, b: Point, size: number, reach: number, accept: (q: number, r: number) => boolean) {
    const result = new Set<string>();
    const minR = Math.floor((Math.min(a[1], b[1]) - reach) / (1.5 * size)) - 2;
    const maxR = Math.ceil((Math.max(a[1], b[1]) + reach) / (1.5 * size)) + 2;
    for (let r = minR; r <= maxR; r++) {
        const minQ = Math.floor((Math.min(a[0], b[0]) - reach) / (SQRT3 * size) - r / 2) - 2;
        const maxQ = Math.ceil((Math.max(a[0], b[0]) + reach) / (SQRT3 * size) - r / 2) + 2;
        for (let q = minQ; q <= maxQ; q++) if (accept(q, r)) result.add(key(q, r));
    }
    return result;
}

describe('walkHexes', () => {
    it('visits exactly the hexagons a random segment crosses', () => {
        const next = random(1);
        for (let n = 0; n < 500; n++) {
            const size = 1 + next() * 20;
            const spread = next() < 0.2 ? 10 * size : 200;
            const a: Point = [(next() - 0.5) * 2000, (next() - 0.5) * 2000];
            const b: Point = [a[0] + (next() - 0.5) * spread, a[1] + (next() - 0.5) * spread];

            const visited = walk(a, b, size);
            const set = new Set(visited);
            // every hexagon whose inside the segment crosses is visited ...
            const crossed = hexesNear(a, b, size, 0, (q, r) => insideHex(a, b, q, r, size) > 1e-9);
            for (const hex of crossed) expect(set, `${hex} of ${a} - ${b}`).toContain(hex);
            // ... and only those (a random segment doesn't pass through corners or along edges)
            expect([...set].sort()).toEqual([...crossed].sort());
            // in order: the same as hexAt of densely sampled points
            const samples: Point[] = [];
            for (let i = 0; i <= 2000; i++) samples.push([a[0] + (b[0] - a[0]) * i / 2000, a[1] + (b[1] - a[1]) * i / 2000]);
            const sampled = hexesAt(samples, size);
            expect(visited.filter(hex => sampled.includes(hex))).toEqual(sampled);
        }
    });

    it('visits the same hexagons in both directions', () => {
        const next = random(2);
        for (let n = 0; n < 200; n++) {
            const a: Point = [(next() - 0.5) * 500, (next() - 0.5) * 500];
            const b: Point = [(next() - 0.5) * 500, (next() - 0.5) * 500];
            expect(walk(b, a, 7)).toEqual(walk(a, b, 7).reverse());
        }
    });

    it('starts and ends in the hexagons of hexAt, never visits one twice in a row', () => {
        const next = random(3);
        for (let n = 0; n < 200; n++) {
            const a: Point = [(next() - 0.5) * 500, (next() - 0.5) * 500];
            const b: Point = [(next() - 0.5) * 500, (next() - 0.5) * 500];
            const visited = walk(a, b, 9);
            const start = hexAt(a[0], a[1], 9), end = hexAt(b[0], b[1], 9);
            expect(visited[0]).toBe(key(start.q, start.r));
            expect(visited.at(-1)).toBe(key(end.q, end.r));
            for (let i = 1; i < visited.length; i++) expect(visited[i]).not.toBe(visited[i - 1]);
        }
    });

    it('walks along a row of centers', () => {
        // y = 0 passes through the centers of row 0 and the middle of the edges between them
        expect(walk([0, 0], [3 * SQRT3 * 10, 0], 10)).toEqual(['0,0', '1,0', '2,0', '3,0']);
        expect(walk([3 * SQRT3 * 10, 0], [-10, 0], 10)).toEqual(['3,0', '2,0', '1,0', '0,0', '-1,0']);
    });

    it('walks exactly through corners and along edges, like hexAt', () => {
        // x = 0 runs along the edges between hexagons and through their corners, at multiples of the size; between
        // them the hexagon doesn't change
        const size = 10;
        for (const [y0, y1] of [[-35, 65], [65, -35], [0, 30], [30, 0], [10, 20], [20, 10], [-0.5, 0.5]]) {
            const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
            const between: number[] = [];
            for (let y = Math.floor(lo / 5) * 5; y <= hi; y += 5) if (y > lo && y < hi) between.push(y);
            if (y1 < y0) between.reverse();
            const points: Point[] = [[0, y0], ...between.map((y): Point => [0, y])];
            points.push([0, y1]);
            expect(walk([0, y0], [0, y1], size), `${y0} - ${y1}`).toEqual(hexesAt(points, size));
        }
    });

    it('visits one hexagon for a segment inside it, or of length 0', () => {
        expect(walk([1, 2], [3, -2], 10)).toEqual(['0,0']);
        expect(walk([5, 5], [5, 5], 10)).toEqual(['0,0']);
        expect(walk([0, 10], [0, 10], 10)).toEqual([key(hexAt(0, 10, 10).q, hexAt(0, 10, 10).r)]);
    });

    it('works far from the origin', () => {
        const next = random(4);
        for (let n = 0; n < 50; n++) {
            const a: Point = [1e8 + next() * 1000, 5e7 + next() * 1000];
            const b: Point = [a[0] + (next() - 0.5) * 300, a[1] + (next() - 0.5) * 300];
            const crossed = hexesNear(a, b, 8, 0, (q, r) => insideHex(a, b, q, r, 8) > 1e-6);
            const visited = new Set(walk(a, b, 8));
            for (const hex of crossed) expect(visited).toContain(hex);
            expect(visited.size).toBeLessThanOrEqual(crossed.size + 2);
        }
    });
});

describe('computeHexGrid', () => {
    const v = view(0, 0, 200, 150);

    it('counts a looping path once per hexagon', () => {
        const loop: Point[] = [[20, 20], [150, 25], [140, 120], [30, 110], [20, 20]];
        const looping: Point[] = [];
        for (let i = 0; i < 5; i++) looping.push(...loop, [140, 120], [20, 20]);

        const once = counts(hexGrid([[...loop, [140, 120]]], v));
        const many = counts(hexGrid([looping], v));
        expect(Math.max(...many.values())).toBe(1);
        expect(many).toEqual(once);
        expect(many.size).toBeGreaterThan(20);
    });

    it('adds the weights of different paths', () => {
        const g = counts(hexGrid([
            {points: [[10, 52.5], [190, 52.5]], weight: 2.5},
            [[100, 5], [100, 145]],
            {points: [[10, 100], [190, 100]], weight: 0}
        ], v));
        const cross = hexAt(100, 52.5, 10);
        expect(g.get(key(cross.q, cross.r))).toBe(3.5);
        const left = hexAt(10, 52.5, 10);
        expect(g.get(key(left.q, left.r))).toBe(2.5);
        const top = hexAt(100, 5, 10);
        expect(g.get(key(top.q, top.r))).toBe(1);
        expect([...g.values()].every(value => value === 1 || value === 2.5 || value === 3.5)).toBe(true);
        const bottom = hexAt(10, 100, 10);
        expect(g.has(key(bottom.q, bottom.r))).toBe(false);
    });

    it('has the hexagons of the walk, and places them as the grid says', () => {
        const next = random(5);
        for (let n = 0; n < 50; n++) {
            const origin: Point = [(next() - 0.5) * 1e5, (next() - 0.5) * 1e5];
            const a: Point = [origin[0] + next() * 200, origin[1] + next() * 150];
            const b: Point = [origin[0] + next() * 200, origin[1] + next() * 150];
            const g = hexGrid([[a, b]], view(origin[0], origin[1], 200, 150));

            expect(counts(g)).toEqual(new Map(walk(a, b, 10).map(hex => [hex, 1])));
            for (let i = 0; i < g.rows; i++) {
                const r = g.r0 + i;
                for (let j = 0; j < g.cols; j++) {
                    if (!g.data[i * g.cols + j]) continue;
                    const c = hexCenter(g.c0 + j - Math.floor(r / 2), r, 10);
                    expect(g.x + SQRT3 * 10 * (j + (r & 1) / 2)).toBeCloseTo(c.x - origin[0], 6);
                    expect(g.y + 15 * i).toBeCloseTo(c.y - origin[1], 6);
                }
            }
        }
    });

    it('covers every hexagon that overlaps the view', () => {
        for (const [x, y] of [[0, 0], [3.3, -7.1], [-1234.5, 987.6], [17.32, 15]]) {
            const g = hexGrid([], view(x, y, 100, 80));
            const inGrid = new Set<string>();
            for (let i = 0; i < g.rows; i++) {
                const r = g.r0 + i;
                for (let j = 0; j < g.cols; j++) inGrid.add(key(g.c0 + j - Math.floor(r / 2), r));
            }
            for (let py = y; py <= y + 80; py += 0.5) {
                for (let px = x; px <= x + 100; px += 0.5) {
                    const hex = hexAt(px, py, 10);
                    expect(inGrid).toContain(key(hex.q, hex.r));
                }
            }
        }
    });

    it('keeps the hexagons in place while panning', () => {
        const path: Point[] = [[30, 40], [400, 90], [250, 300]];
        const reference = counts(hexGrid([path], view(0, 0, 500, 400)));
        const next = random(6);
        for (let n = 0; n < 30; n++) {
            const dx = (next() - 0.5) * 50, dy = (next() - 0.5) * 50;
            const panned = counts(hexGrid([path], view(dx, dy, 500, 400)));
            // the same hexagons, as far as the panned view still shows them
            for (const [hex, value] of panned) expect(reference.get(hex), hex).toBe(value);
        }
    });

    it('clips long segments without losing hexagons in the view', () => {
        const short = counts(hexGrid([[[-50, 33.3], [250, 77.7]]], v));
        const t = 1e7;
        const long = counts(hexGrid([[[-50 - 300 * t, 33.3 - 44.4 * t], [250 + 300 * t, 77.7 + 44.4 * t]]], v));
        for (const [hex, value] of short) {
            const [q, r] = hex.split(',').map(Number);
            const c = hexCenter(q, r, 10);
            if (c.x > 20 && c.x < 180 && c.y > 20 && c.y < 130) expect(long.get(hex), hex).toBe(value);
        }
        expect(counts(hexGrid([[[-1e9, -1e9], [-1e9 + 10, -1e9]]], v)).size).toBe(0);
    });

    it('applies the scale and the pixel ratio', () => {
        const path: Point[] = [[3, 4], [40, 9], [25, 30]];
        const atScale = counts(hexGrid([path], view(0, 0, 400, 300, 8)));
        const scaled = counts(hexGrid([path.map(([x, y]) => [x * 8, y * 8] as Point)], view(0, 0, 400, 300)));
        expect(atScale).toEqual(scaled);

        // device pixels: hexagons of 2 x 10 device pixels at twice the coordinates are the same hexagons
        const hiDpi = counts(hexGrid([path], view(0, 0, 400, 300, 8), {pixelRatio: 2}));
        expect(hiDpi).toEqual(atScale);
        const g = hexGrid([path], view(0, 0, 400, 300, 8), {pixelRatio: 2});
        expect(g.hexSize).toBe(10);
    });

    it('skips paths of fewer than two points, draws two equal points as one hexagon', () => {
        expect(counts(hexGrid([[], [[50, 50]]], v)).size).toBe(0);
        expect(counts(hexGrid([[[50, 50], [50, 50]]], v))).toEqual(new Map([[key(hexAt(50, 50, 10).q, hexAt(50, 50, 10).r), 1]]));
    });

    it('draws thick paths: each hexagon whose center is within half the width', () => {
        const next = random(7);
        for (let n = 0; n < 60; n++) {
            const width = 10 * SQRT3 + next() * 60;
            const a: Point = [next() * 200, next() * 150];
            const b: Point = [next() * 200, next() * 150];
            const thin = counts(hexGrid([[a, b]], v));
            const thick = counts(hexGrid([[a, b]], v, {width}));

            // the thick line has all hexagons of the thin one
            for (const hex of thin.keys()) expect(thick.get(hex)).toBe(1);
            // and every hexagon of the grid whose center is within half the width (with a margin for rounding)
            const g = hexGrid([], v);
            for (let i = 0; i < g.rows; i++) {
                const r = g.r0 + i;
                for (let j = 0; j < g.cols; j++) {
                    const q = g.c0 + j - Math.floor(r / 2);
                    const c = hexCenter(q, r, 10);
                    const d = distanceToSegment([c.x, c.y], a, b);
                    if (d < width / 2 - 1e-9) expect(thick.get(key(q, r))).toBe(1);
                    if (d > width / 2 + 1e-9 && !thin.has(key(q, r))) expect(thick.has(key(q, r))).toBe(false);
                }
            }
        }
    });

    it('draws a thin line below the width of a hexagon', () => {
        const a: Point = [20, 70], b: Point = [180, 80];
        expect(counts(hexGrid([[a, b]], v, {width: 17}))).toEqual(counts(hexGrid([[a, b]], v)));
    });

    it('draws a path just outside the view that reaches into it with its width', () => {
        const g = counts(hexGrid([[[-60, -40], [260, -40]]], v, {width: 100}));
        const inside = hexAt(100, 5, 10);
        expect(g.get(key(inside.q, inside.r))).toBe(1);
    });

    it('takes the width per point from widthScale', () => {
        const path: Point[] = [[20, 70], [100, 70], [180, 70]];
        const scaled = counts(hexGrid([path], v, {width: 5, widthScale: new Float32Array([8, 2, 2])}));
        const wide = counts(hexGrid([[[20, 70], [100, 70]]], v, {width: 40}));
        const narrow = counts(hexGrid([[[100, 70], [180, 70]]], v, {width: 10}));
        expect(scaled).toEqual(new Map([...narrow, ...wide]));
    });

    it('reuses buffers between calls', () => {
        const buffers = new GridBuffers();
        const paths = pathsOf([[[20, 20], [180, 130]]]);
        const first = counts(computeHexGrid(paths, v, {hexSize: 10, width: 0}, buffers));
        const data = buffers.data;
        computeHexGrid(pathsOf([[[20, 130], [180, 20]]]), v, {hexSize: 10, width: 0}, buffers);
        const again = counts(computeHexGrid(paths, v, {hexSize: 10, width: 0}, buffers));
        expect(buffers.data).toBe(data);
        expect(again).toEqual(first);

        buffers.stamp = 0xffffffff - 1;
        expect(counts(computeHexGrid(paths, v, {hexSize: 10, width: 0}, buffers))).toEqual(first);
    });

    it('rejects an invalid hex size', () => {
        expect(() => hexGrid([], v, {hexSize: 0})).toThrow('Invalid hex size: 0');
        expect(() => hexGrid([], v, {hexSize: NaN})).toThrow('Invalid hex size');
    });
});
