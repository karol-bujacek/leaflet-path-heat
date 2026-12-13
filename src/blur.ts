/**
 * Blur of the density grid, for the `smooth` style: three passes of a box blur in each direction, which is close to
 * a Gaussian blur and costs the same for any radius.
 *
 * Pure function without DOM, so it can run in a worker.
 */

import type {Grid} from './grid.js';

/** Buffers kept between calls of `blurGrid`, so that redraws don't allocate. */
export class BlurBuffers {
    /** A second grid to blur between. */
    temp = new Float32Array(0);
    /** Running sums of the columns, for the vertical passes. */
    sums = new Float64Array(0);
    /** Number of non-zero cells in the window of each column, for the vertical passes. */
    counts = new Uint32Array(0);
}

/**
 * Blurs the grid in place (its `data` is overwritten) and returns it.
 *
 * `radius` is in CSS pixels and is the reach of the whole blur: a cell spreads to the cells at most `radius` away
 * in each direction (rounded to whole cells), so a grid with a margin of `radius` around the view blurs without
 * fading out at the view's edges. It is split between the three passes, whose box radii add up to it.
 *
 * The total weight is kept, apart from what spreads out over the grid's edges. Cells whose surroundings are empty
 * stay exactly 0. A radius below half a cell leaves the grid as it is.
 */
export function blurGrid(grid: Grid, radius: number, buffers = new BlurBuffers()): Grid {
    const r = Math.round(radius / grid.cellSize);
    const {cols, rows} = grid;
    const size = cols * rows;
    if (!(r > 0) || size === 0) return grid;

    if (buffers.temp.length < size) buffers.temp = new Float32Array(size);
    if (buffers.sums.length < cols) {
        buffers.sums = new Float64Array(cols);
        buffers.counts = new Uint32Array(cols);
    }

    const boxes = boxRadii(r);

    let src: Float32Array = grid.data;
    let dst: Float32Array = buffers.temp.subarray(0, size);
    for (const box of boxes) {
        for (let row = 0; row < rows; row++) boxRow(src, dst, row * cols, cols, box);
        [src, dst] = [dst, src];
    }
    for (const box of boxes) {
        boxColumns(src, dst, cols, rows, box, buffers.sums, buffers.counts);
        [src, dst] = [dst, src];
    }
    // as many horizontal as vertical passes: an even number, so the result is back in grid.data

    return grid;
}

/** The box radii of the passes, adding up to `r` cells, e.g. 8 = 2 + 3 + 3. */
function boxRadii(r: number): number[] {
    return [Math.floor(r / 3), Math.floor((r + 1) / 3), Math.floor((r + 2) / 3)].filter(b => b > 0);
}

/**
 * The factor that brings the center of a straight line, `width` CSS pixels wide, back to its value before
 * `blurGrid` with the same `radius` and `cellSize`. The blur keeps the total weight, so it spreads a line narrower
 * than its reach over a wider band and lowers its center; multiplying the blurred grid by this factor keeps the
 * value of a single line at its center, while its edges still fade out to 0. It is 1 for a line at least as wide
 * as the blur's reach and when there is no blur.
 */
export function lineGain(radius: number, width: number, cellSize: number): number {
    const r = Math.round(radius / cellSize);
    if (!(r > 0)) return 1;
    // the cells across the line, as the grid touches them (at least the one its center line passes through);
    // from 2r + 1 cells on, the center keeps its value
    const n = Math.min(Math.max(1, Math.round(width / cellSize)), 2 * r + 1);
    if (n === 2 * r + 1) return 1;

    // the line's cross-section with r free cells on both sides, blurred by the horizontal passes of blurGrid
    // (the vertical ones keep a long line as it is)
    const len = n + 2 * r;
    let src = new Float32Array(len).fill(1, r, r + n);
    let dst = new Float32Array(len);
    for (const box of boxRadii(r)) {
        boxRow(src, dst, 0, len, box);
        [src, dst] = [dst, src];
    }
    // the center of the line, or the higher of the two middle cells
    return 1 / src[r + (n >> 1)];
}

/** One horizontal box pass over the row of `len` cells that starts at `start`; cells outside the row count as 0. */
function boxRow(src: Float32Array, dst: Float32Array, start: number, len: number, box: number): void {
    const end = start + len;
    const scale = 1 / (2 * box + 1);
    let sum = 0;
    let count = 0;
    for (let i = start; i < Math.min(start + box, end); i++) {
        sum += src[i];
        if (src[i] !== 0) count++;
    }
    for (let i = start; i < end; i++) {
        // the window is i - box .. i + box: add its new right cell, write, drop its left cell
        const add = i + box;
        if (add < end) {
            sum += src[add];
            if (src[add] !== 0) count++;
        }
        dst[i] = count > 0 && sum > 0 ? sum * scale : 0;
        const drop = i - box;
        if (drop >= start) {
            sum -= src[drop];
            if (src[drop] !== 0) count--;
        }
        // with nothing left in the window, forget the rounding errors of the sum
        if (count === 0) sum = 0;
    }
}

/**
 * One vertical box pass over the whole grid. It goes row by row, keeping a running sum per column, so that it
 * reads memory in order.
 */
function boxColumns(
    src: Float32Array, dst: Float32Array, cols: number, rows: number, box: number,
    sums: Float64Array, counts: Uint32Array
): void {
    const scale = 1 / (2 * box + 1);
    sums.fill(0, 0, cols);
    counts.fill(0, 0, cols);

    function add(row: number, sign: 1 | -1): void {
        const offset = row * cols;
        for (let col = 0; col < cols; col++) {
            const v = src[offset + col];
            if (v !== 0) {
                sums[col] += sign * v;
                counts[col] += sign;
                if (counts[col] === 0) sums[col] = 0;
            }
        }
    }

    for (let row = 0; row < Math.min(box, rows); row++) add(row, 1);
    for (let row = 0; row < rows; row++) {
        if (row + box < rows) add(row + box, 1);
        const offset = row * cols;
        for (let col = 0; col < cols; col++) {
            const sum = sums[col];
            dst[offset + col] = counts[col] > 0 && sum > 0 ? sum * scale : 0;
        }
        if (row - box >= 0) add(row - box, -1);
    }
}
