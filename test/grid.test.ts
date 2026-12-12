import {describe, expect, it} from 'vitest';
import {computeGrid, GridBuffers, type Grid, type GridOptions, type GridPaths, type GridView} from '../src/grid.js';

type Points = [number, number][];
type TestPath = Points | {points: Points; weight: number};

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

/** A view of cols x rows cells of 1 px at scale 1, starting at absolute pixel 0, 0. */
function cellView(cols: number, rows: number): GridView {
    return {origin: {x: 0, y: 0}, size: {x: cols, y: rows}, scale: 1};
}

function grid(list: TestPath[], view: GridView, options: Partial<GridOptions> = {}): Grid {
    return computeGrid(pathsOf(list), view, {cellSize: 1, width: 0, ...options});
}

/** The grid as text, a line per row: '.' for 0, otherwise the value. */
function picture(g: Grid): string[] {
    const lines = [];
    for (let row = 0; row < g.rows; row++) {
        let line = '';
        for (let col = 0; col < g.cols; col++) {
            const v = g.data[row * g.cols + col];
            line += v ? String(v) : '.';
        }
        lines.push(line);
    }
    return lines;
}

function rowsOf(g: Grid): number[][] {
    const rows = [];
    for (let row = 0; row < g.rows; row++) rows.push(Array.from(g.data.subarray(row * g.cols, (row + 1) * g.cols)));
    return rows;
}

function touched(g: Grid): string[] {
    const cells = [];
    for (let row = 0; row < g.rows; row++) {
        for (let col = 0; col < g.cols; col++) {
            if (g.data[row * g.cols + col]) cells.push(`${col},${row}`);
        }
    }
    return cells;
}

/** Whether the segment crosses the open cell (a check of the walk for segments that don't pass through corners). */
function crossesCell(a: [number, number], b: [number, number], col: number, row: number): boolean {
    let t0 = 0, t1 = 1;
    const d = [b[0] - a[0], b[1] - a[1]];
    for (const axis of [0, 1]) {
        const min = axis ? row : col;
        if (d[axis] === 0) {
            if (a[axis] <= min || a[axis] >= min + 1) return false;
            continue;
        }
        let ta = (min - a[axis]) / d[axis], tb = (min + 1 - a[axis]) / d[axis];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
    }
    return t1 > t0;
}

describe('computeGrid', () => {
    it('counts a looping path once per cell', () => {
        const loop: Points = [[1.5, 1.5], [6.5, 1.5], [6.5, 4.5], [1.5, 4.5], [1.5, 1.5]];
        const looping: Points = [];
        for (let i = 0; i < 5; i++) looping.push(...loop, [6.5, 4.5], [1.5, 1.5]);

        const once = grid([[...loop, [6.5, 4.5]]], cellView(8, 6));
        const many = grid([looping], cellView(8, 6));

        expect(Math.max(...many.data)).toBe(1);
        expect(picture(many)).toEqual(picture(once));
        expect(picture(many)).toEqual([
            '........',
            '.111111.',
            '.111..1.',
            '.1..111.',
            '.111111.',
            '........'
        ]);
    });

    it('adds the weights of different paths', () => {
        const g = grid([
            {points: [[0.5, 2.5], [4.5, 2.5]], weight: 2.5},
            [[2.5, 0.5], [2.5, 4.5]],
            {points: [[0.5, 0.5], [4.5, 0.5]], weight: 0},
            [[0.5, 4.5], [4.5, 4.5]],
            [[0.5, 4.5], [2.5, 4.5]]
        ], cellView(5, 5));

        expect(rowsOf(g)).toEqual([
            [0, 0, 1, 0, 0],
            [0, 0, 1, 0, 0],
            [2.5, 2.5, 3.5, 2.5, 2.5],
            [0, 0, 1, 0, 0],
            [2, 2, 3, 1, 1]
        ]);
    });

    it('puts a line exactly on a cell border in the cells below or right of it', () => {
        const view = {origin: {x: 0, y: 0}, size: {x: 20, y: 20}, scale: 1};
        const options = {cellSize: 4};

        const vertical = grid([[[8, 2], [8, 18]]], view, options);
        expect(picture(vertical)).toEqual(['..1..', '..1..', '..1..', '..1..', '..1..']);
        expect(picture(grid([[[8, 18], [8, 2]]], view, options))).toEqual(picture(vertical));

        const horizontal = grid([[[2, 8], [18, 8]]], view, options);
        expect(picture(horizontal)).toEqual(['.....', '.....', '11111', '.....', '.....']);
        expect(picture(grid([[[18, 8], [2, 8]]], view, options))).toEqual(picture(horizontal));
    });

    it('touches every cell a diagonal crosses, in all directions', () => {
        const view = cellView(12, 8);
        const lines: [number, number][][] = [
            [[0.3, 0.2], [9.7, 6.1]],
            [[9.7, 6.1], [0.3, 0.2]],
            [[0.3, 6.1], [9.7, 0.2]],
            [[9.7, 0.2], [0.3, 6.1]],
            [[1.25, 7.9], [2.1, 0.05]],
            [[11.9, 3.3], [0.1, 3.7]]
        ];

        for (const [a, b] of lines) {
            const expected = [];
            for (let row = 0; row < 8; row++) {
                for (let col = 0; col < 12; col++) {
                    if (crossesCell(a, b, col, row)) expected.push(`${col},${row}`);
                }
            }
            const g = grid([[a, b]], view);
            expect(touched(g)).toEqual(expected);
            // no corners on these lines: each step goes to a side neighbor
            const steps = Math.abs(Math.floor(b[0]) - Math.floor(a[0])) + Math.abs(Math.floor(b[1]) - Math.floor(a[1]));
            expect(expected.length).toBe(steps + 1);
        }
    });

    it('touches the cell at a corner only when the line enters it', () => {
        const view = cellView(4, 4);

        const down = grid([[[0.5, 0.5], [3.5, 3.5]]], view);
        expect(picture(down)).toEqual(['1...', '.1..', '..1.', '...1']);
        expect(picture(grid([[[3.5, 3.5], [0.5, 0.5]]], view))).toEqual(picture(down));

        // the corner point belongs to the cell below and right of it
        const up = grid([[[3.5, 0.5], [0.5, 3.5]]], view);
        expect(picture(up)).toEqual(['...1', '..11', '.11.', '11..']);
        expect(picture(grid([[[0.5, 3.5], [3.5, 0.5]]], view))).toEqual(picture(up));
    });

    it('draws thin lines along their center line and thick ones as capsules', () => {
        const view = cellView(10, 8);
        const line: Points = [[2, 5.5], [8, 5.5]];

        const thin = [
            '..........',
            '..........',
            '..........',
            '..........',
            '..........',
            '..1111111.',
            '..........',
            '..........'
        ];
        expect(picture(grid([line], view, {width: 0}))).toEqual(thin);
        expect(picture(grid([line], view, {width: 0.9}))).toEqual(thin);

        // cells whose center is within 1.5 of the segment: round caps
        expect(picture(grid([line], view, {width: 3}))).toEqual([
            '..........',
            '..........',
            '..........',
            '..........',
            '.11111111.',
            '1111111111',
            '.11111111.',
            '..........'
        ]);
    });

    it('touches the cells of the center line also when the line is thick', () => {
        const view = cellView(30, 30);
        let seed = 1;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

        for (let i = 0; i < 100; i++) {
            const line: Points = [[random() * 30, random() * 30], [random() * 30, random() * 30]];
            const thin = touched(grid([line], view));
            const thick = new Set(touched(grid([line], view, {width: 1 + random() * 3})));
            for (const cell of thin) expect(thick.has(cell)).toBe(true);
        }
    });

    it('joins thick segments with round joins', () => {
        const g = grid([[[3.5, 3.5], [8.5, 3.5], [8.5, 8.5]]], cellView(12, 12), {width: 5});
        const at = (col: number, row: number) => g.data[row * g.cols + col];

        // around the outer corner at 8.5, 3.5: cells with their center within 2.5 of it, not a square
        expect(at(10, 1)).toBe(0); // 2, 2 from the corner
        expect(at(10, 2)).toBe(1); // 2, 1
        expect(at(9, 1)).toBe(1); // 1, 2
        // no gap at the inner corner, and each cell counted once
        expect(at(7, 5)).toBe(1);
        expect(Math.max(...g.data)).toBe(1);
    });

    it('clips paths to the view', () => {
        const view = cellView(10, 5);

        expect(touched(grid([[[-20, 2.5], [-5, 2.5]], [[15, -10], [30, 40]]], view))).toEqual([]);
        expect(picture(grid([[[-1e9, 2.5], [1e9, 2.5]]], view))).toEqual([
            '..........', '..........', '1111111111', '..........', '..........'
        ]);
        expect(touched(grid([[[-100, -100], [-100, 100], [100, 100]]], view))).toEqual([]);
    });

    it('draws the width of paths just outside the view', () => {
        const view = cellView(10, 5);
        const outside: Points = [[-5, -1], [15, -1]];

        expect(touched(grid([outside], view))).toEqual([]);
        // radius 2 reaches the centers of the first row, at distance 1.5
        expect(picture(grid([outside], view, {width: 4}))).toEqual([
            '1111111111', '..........', '..........', '..........', '..........'
        ]);
        // a cap left of the view
        expect(picture(grid([[[-1, 2.5], [-3, 2.5]]], view, {width: 4}))).toEqual([
            '..........', '1.........', '1.........', '1.........', '..........'
        ]);
    });

    it('aligns cells to absolute pixels and covers the margin', () => {
        const paths = [[[13.5, 9.5], [13.5, 9.5]] as Points];
        const options = {cellSize: 4};

        const g = grid(paths, {origin: {x: 5, y: 7}, size: {x: 20, y: 12}, scale: 1}, options);
        // columns 1 to 6 and rows 1 to 4 of absolute cells
        expect([g.cols, g.rows, g.x, g.y, g.cellSize]).toEqual([6, 4, -1, -3, 4]);
        expect(touched(g)).toEqual(['2,1']); // absolute cell 3, 2

        const margin = grid(paths, {origin: {x: 5, y: 7}, size: {x: 20, y: 12}, scale: 1}, {...options, margin: 3});
        // columns 0 to 6 and rows 1 to 5
        expect([margin.cols, margin.rows, margin.x, margin.y]).toEqual([7, 5, -5, -3]);
        expect(touched(margin)).toEqual(['3,1']);

        // panned by a part of a cell: the path stays in the same absolute cell
        const panned = grid(paths, {origin: {x: 6.5, y: 4}, size: {x: 20, y: 12}, scale: 1}, options);
        expect([panned.x, panned.y]).toEqual([-2.5, 0]);
        expect(touched(panned)).toEqual(['2,1']);
    });

    it('scales zoom-0 pixels to the current zoom', () => {
        const g = grid([[[2.6, 1.1], [2.6, 1.1]]], {origin: {x: 0, y: 0}, size: {x: 16, y: 8}, scale: 4});
        expect(touched(g)).toEqual(['10,4']);
    });

    it('works in device pixels with the pixel ratio', () => {
        const g = grid([[[5.6, 1.1], [5.6, 1.1]]], {origin: {x: 3.5, y: 0}, size: {x: 16, y: 8}, scale: 1},
            {cellSize: 1, pixelRatio: 2});
        // cells of 2 device pixels from device pixel 6; the point is at device pixel 11.2, 2.2
        expect([g.cols, g.rows, g.x, g.y, g.cellSize]).toEqual([17, 8, -0.5, 0, 1]);
        expect(touched(g)).toEqual(['2,1']);
    });

    it('simplifies dense paths without changing the touched cells', () => {
        const a: [number, number] = [0.3, 0.2];
        const b: [number, number] = [9.7, 6.1];
        const dense: Points = [];
        for (let i = 0; i <= 1000; i++) dense.push([a[0] + (b[0] - a[0]) * i / 1000, a[1] + (b[1] - a[1]) * i / 1000]);

        expect(picture(grid([dense], cellView(10, 7)))).toEqual(picture(grid([[a, b]], cellView(10, 7))));
        expect(picture(grid([dense], cellView(10, 7), {width: 2.5})))
            .toEqual(picture(grid([[a, b]], cellView(10, 7), {width: 2.5})));
    });

    it('skips paths of fewer than two points, like a Polyline', () => {
        const view = cellView(5, 5);
        expect(touched(grid([[], [[2.5, 2.5]], []], view))).toEqual([]);
        expect(touched(grid([[[2.5, 2.5]]], view, {width: 3}))).toEqual([]);
    });

    it('draws two equal points as a dot', () => {
        const view = cellView(5, 5);
        const dot: Points = [[2.5, 2.5], [2.5, 2.5]];
        expect(picture(grid([dot], view))).toEqual(['.....', '.....', '..1..', '.....', '.....']);
        expect(picture(grid([dot], view, {width: 3}))).toEqual(['.....', '.111.', '.111.', '.111.', '.....']);
    });

    it('takes widths per segment from widthScale', () => {
        const view = cellView(10, 8);
        const line: Points = [[2, 5.5], [8, 5.5]];
        const expected = picture(grid([line], view, {width: 3}));

        // 2 units at 1.5 zoom-0 pixels per unit, at scale 1
        expect(picture(grid([line], view, {width: 2, widthScale: [1.5, 1.5]}))).toEqual(expected);
        // at scale 2, 0.75 zoom-0 pixels per unit give the same
        const zoomed = {...view, scale: 2};
        const half: Points = [[1, 2.75], [4, 2.75]];
        expect(picture(grid([half], zoomed, {width: 2, widthScale: [0.75, 0.75]}))).toEqual(expected);
    });

    it('reuses buffers', () => {
        const buffers = new GridBuffers();
        const paths = pathsOf([[[0.5, 0.5], [19.5, 9.5]], [[0.5, 9.5], [19.5, 0.5]]]);
        const options = {cellSize: 1, width: 2};

        computeGrid(paths, cellView(20, 10), options, buffers);
        const data = buffers.data;

        const small = pathsOf([[[0.5, 2.5], [9.5, 2.5]], [[0.5, 2.5], [9.5, 2.5]]]);
        const reused = computeGrid(small, cellView(10, 5), options, buffers);
        expect(buffers.data).toBe(data);
        expect(Array.from(reused.data)).toEqual(Array.from(computeGrid(small, cellView(10, 5), options).data));

        // stamps start again before they overflow
        buffers.stamp = 0xffffffff - 1;
        const wrapped = computeGrid(paths, cellView(20, 10), options, buffers);
        expect(Array.from(wrapped.data)).toEqual(Array.from(computeGrid(paths, cellView(20, 10), options).data));
    });
});
