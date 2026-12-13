import {describe, expect, it} from 'vitest';
import {hexAt, hexCenter, hexCorners, type Hex} from '../src/hex.js';

const SQRT3 = Math.sqrt(3);

/** A deterministic pseudo-random sequence in 0..1. */
function random(seed: number): () => number {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

/** The squared distance from x, y to the center of hexagon q, r. */
function distance2(x: number, y: number, q: number, r: number, size: number): number {
    const c = hexCenter(q, r, size);
    return (x - c.x) ** 2 + (y - c.y) ** 2;
}

/** The hexagons whose centers are nearest to x, y (more than one on an edge or a corner), by brute force. */
function nearest(x: number, y: number, size: number): {hexes: Hex[]; d2: number} {
    const r0 = Math.round(y / (1.5 * size));
    const q0 = Math.round(x / (SQRT3 * size) - r0 / 2);
    let best = Infinity;
    let hexes: Hex[] = [];
    for (let r = r0 - 2; r <= r0 + 2; r++) {
        for (let q = q0 - 2; q <= q0 + 2; q++) {
            const d2 = distance2(x, y, q, r, size);
            if (d2 < best - 1e-9) {
                best = d2;
                hexes = [{q, r}];
            } else if (d2 <= best + 1e-9) {
                hexes.push({q, r});
            }
        }
    }
    return {hexes, d2: best};
}

const NEIGHBORS: [number, number][] = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

describe('hexCenter', () => {
    it('puts hexagon 0, 0 at absolute pixel 0, 0', () => {
        expect(hexCenter(0, 0, 10)).toEqual({x: 0, y: 0});
    });

    it('lays out pointy-top hexagons: q to the right, r down and to the right', () => {
        const c = (q: number, r: number) => hexCenter(q, r, 10);
        expect(c(1, 0).x).toBeCloseTo(10 * SQRT3);
        expect(c(1, 0).y).toBe(0);
        expect(c(0, 1).x).toBeCloseTo(5 * SQRT3);
        expect(c(0, 1).y).toBe(15);
        expect(c(-1, 2).x).toBeCloseTo(0);
        expect(c(-1, 2).y).toBe(30);
    });

    it('puts the six neighbors at the same distance, sqrt(3) * size', () => {
        for (const [dq, dr] of NEIGHBORS) {
            expect(Math.sqrt(distance2(0, 0, dq, dr, 10))).toBeCloseTo(10 * SQRT3);
        }
    });
});

describe('hexCorners', () => {
    it('gives the corners of a pointy-top hexagon, clockwise from the top', () => {
        const corners = [...hexCorners(0, 0, 10)];
        const expected = [0, -10, 5 * SQRT3, -5, 5 * SQRT3, 5, 0, 10, -5 * SQRT3, 5, -5 * SQRT3, -5];
        corners.forEach((v, i) => expect(v).toBeCloseTo(expected[i]));
    });

    it('puts each corner at the distance size from the center, and edges of length size', () => {
        const size = 7;
        for (const [q, r] of [[0, 0], [3, -5], [-12, 4]]) {
            const corners = hexCorners(q, r, size);
            const center = hexCenter(q, r, size);
            for (let i = 0; i < 12; i += 2) {
                expect(Math.hypot(corners[i] - center.x, corners[i + 1] - center.y)).toBeCloseTo(size);
                const j = (i + 2) % 12;
                expect(Math.hypot(corners[j] - corners[i], corners[j + 1] - corners[i + 1])).toBeCloseTo(size);
            }
        }
    });

    it('shares corners with the neighbors: the grid has no gaps', () => {
        const size = 10;
        const key = (x: number, y: number) => `${x.toFixed(6)},${y.toFixed(6)}`;
        const counts = new Map<string, number>();
        for (const [dq, dr] of [[0, 0], ...NEIGHBORS]) {
            const corners = hexCorners(5 + dq, -3 + dr, size);
            for (let i = 0; i < 12; i += 2) {
                const k = key(corners[i], corners[i + 1]);
                counts.set(k, (counts.get(k) ?? 0) + 1);
            }
        }
        // each corner of the middle hexagon is shared by it and two neighbors
        const middle = hexCorners(5, -3, size);
        for (let i = 0; i < 12; i += 2) expect(counts.get(key(middle[i], middle[i + 1]))).toBe(3);
    });

    it('writes into the given array', () => {
        const out = Array.from({length: 12}, () => 0);
        expect(hexCorners(1, 1, 4, out)).toBe(out);
        expect(out[1]).toBeCloseTo(1.5 * 4 - 4);
    });
});

describe('hexAt', () => {
    it('finds the hexagon of its center, also at negative coordinates', () => {
        for (let q = -6; q <= 6; q++) {
            for (let r = -6; r <= 6; r++) {
                const c = hexCenter(q, r, 10);
                expect(hexAt(c.x, c.y, 10)).toEqual({q, r});
            }
        }
    });

    it('finds the hexagon with the nearest center (random points)', () => {
        const next = random(1);
        for (let i = 0; i < 10000; i++) {
            const size = 1 + next() * 20;
            const x = (next() - 0.5) * 4000;
            const y = (next() - 0.5) * 4000;
            const {hexes} = nearest(x, y, size);
            if (hexes.length > 1) continue; // on an edge, see below
            expect(hexAt(x, y, size), `${x}, ${y}, size ${size}`).toEqual(hexes[0]);
        }
    });

    it('finds the hexagon of points just inside each corner and each edge', () => {
        const size = 10;
        for (const [q, r] of [[0, 0], [4, -7], [-3, -2]]) {
            const center = hexCenter(q, r, size);
            const corners = hexCorners(q, r, size);
            for (let i = 0; i < 12; i += 2) {
                const j = (i + 2) % 12;
                const points = [
                    [corners[i], corners[i + 1]],
                    [(corners[i] + corners[j]) / 2, (corners[i + 1] + corners[j + 1]) / 2]
                ];
                for (const [x, y] of points) {
                    // 1e-6 of the way towards the center
                    const px = x + (center.x - x) * 1e-6;
                    const py = y + (center.y - y) * 1e-6;
                    expect(hexAt(px, py, size)).toEqual({q, r});
                }
            }
        }
    });

    it('puts points on an edge or a corner in one of the hexagons that meet there', () => {
        const size = 10;
        // the top and bottom corners of hexagon 0, 0 are exact: 0, -10 and 0, 10
        for (const corners of [hexCorners(2, 1, size), hexCorners(0, 0, size)]) for (let i = 0; i < 12; i += 2) {
            const j = (i + 2) % 12;
            for (const [x, y] of [
                [corners[i], corners[i + 1]],
                [(corners[i] + corners[j]) / 2, (corners[i + 1] + corners[j + 1]) / 2],
                [corners[i] * 0.3 + corners[j] * 0.7, corners[i + 1] * 0.3 + corners[j + 1] * 0.7]
            ]) {
                const hex = hexAt(x, y, size);
                const {d2} = nearest(x, y, size);
                expect(distance2(x, y, hex.q, hex.r, size)).toBeCloseTo(d2, 6);
            }
        }
    });

    it('puts an exact corner in one of its three hexagons, always the same one', () => {
        // the top corner of 0, 0 is shared with 0, -1 and 1, -1
        expect(hexAt(0, -10, 10)).toEqual({q: 1, r: -1});
        expect(hexAt(0, 10, 10)).toEqual({q: 0, r: 1}); // bottom corner: 0, 0, -1, 1 and 0, 1
    });

    it('scales with the size', () => {
        const next = random(2);
        for (let i = 0; i < 1000; i++) {
            const x = (next() - 0.5) * 1000;
            const y = (next() - 0.5) * 1000;
            expect(hexAt(x * 4, y * 4, 40)).toEqual(hexAt(x, y, 10));
        }
    });

    it('writes into the given object', () => {
        const out = {q: 9, r: 9};
        expect(hexAt(0, 0, 10, out)).toBe(out);
        expect(out).toEqual({q: 0, r: 0});
    });
});

describe('alignment while panning', () => {
    // a view at absolute pixel `origin`: view pixel p is absolute pixel origin + p
    const size = 9;
    const next = random(3);
    const pans = Array.from({length: 50}, () => [Math.round((next() - 0.5) * 3000), Math.round((next() - 0.5) * 3000)]);

    it('keeps each place on the map in the same hexagon', () => {
        const origin = {x: 1234, y: -567};
        for (const [dx, dy] of pans) {
            // the map moves by dx, dy in the view: the view origin moves the other way
            const panned = {x: origin.x - dx, y: origin.y - dy};
            for (let i = 0; i < 20; i++) {
                const px = next() * 800;
                const py = next() * 600;
                // the same place on the map is at view pixel p before the pan and at p + d after it
                expect(hexAt(panned.x + px + dx, panned.y + py + dy, size)).toEqual(hexAt(origin.x + px, origin.y + py, size));
            }
        }
    });

    it('moves the corners in the view exactly by the pan, so the grid moves with the map', () => {
        const origin = {x: 300, y: 200};
        const hex = hexAt(origin.x + 400, origin.y + 300, size);
        const corners = hexCorners(hex.q, hex.r, size);
        for (const [dx, dy] of pans) {
            const panned = {x: origin.x - dx, y: origin.y - dy};
            for (let i = 0; i < 12; i += 2) {
                // view coordinates of the corner, before and after the pan
                const before = [corners[i] - origin.x, corners[i + 1] - origin.y];
                const after = [corners[i] - panned.x, corners[i + 1] - panned.y];
                expect(after[0] - before[0]).toBeCloseTo(dx, 9);
                expect(after[1] - before[1]).toBeCloseTo(dy, 9);
            }
        }
    });
});
