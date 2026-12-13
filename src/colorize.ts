// Turning the gradient into a 256-color palette on a canvas, and coloring by opacity, are inherited from
// Leaflet.heat (https://github.com/Leaflet/Leaflet.heat), see LICENSE.

/**
 * Colorizing: a density grid normalized with `max` and `scale` to values, the values painted into an image colored
 * by the gradient, and the image drawn on the map's canvas. A blurred style clamps the counts (`clampCounts`) and
 * blurs them before it normalizes, so that its edges fade out and the blur adds up path counts, not values.
 */

import type {Counts, Grid} from './grid.js';
import type {HexGrid} from './hexgrid.js';
import type {HeatGradient, HeatScale} from './options.js';

/**
 * The gradient as a lookup table of 256 RGBA colors (1024 bytes): color `i` is the gradient at `i / 255`. Below the
 * first stop it has the first stop's color, above the last one the last one's. Throws if a stop is outside 0..1 or
 * a color can't be parsed.
 */
export function gradientTable(gradient: HeatGradient): Uint8ClampedArray {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) throw new Error('Canvas 2D is not supported');

    // pixels are sampled at their centers: pixel i at i + 0.5, which this maps to i / 255
    const fill = ctx.createLinearGradient(0.5, 0, 255.5, 0);
    for (const [stop, color] of Object.entries(gradient)) {
        fill.addColorStop(Number(stop), color);
    }
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 256, 1);
    return ctx.getImageData(0, 0, 256, 1).data;
}

/** How the counts of a grid are normalized to values. */
export interface NormalizeOptions {
    /** The count that maps to the end of the gradient. */
    max: number;
    /** How a count is mapped to 0..1. */
    scale: HeatScale;
    /** The smallest value of a count above 0 (cells with count 0 stay 0). */
    minOpacity: number;
    /** Each count is multiplied by it before `scale` (see `lineGain`); 1 if not set. */
    gain?: number;
}

/**
 * Normalizes the counts of the grid to values in 0..1, in place (its `data` is overwritten), and returns it. A cell
 * with count `c > 0` gets `scale(c * gain, max)` clamped to `minOpacity`..1 (see `HeatScale`); a cell with count 0
 * stays 0.
 */
export function normalizeGrid<G extends Counts>(grid: G, options: NormalizeOptions): G {
    const data = grid.data;
    const {max, scale} = options;
    const minOpacity = Math.min(1, Math.max(0, options.minOpacity));

    // built-in scales are computed inline, a function is called and its result clamped
    const kind = !(max > 0) ? 0 : scale === 'linear' ? 1 : scale === 'sqrt' ? 2 : scale === 'log' ? 3 :
        typeof scale === 'function' ? 4 : -1;
    if (kind < 0) throw new Error(`Unknown scale: ${String(scale)}`);
    const custom = kind === 4 ? scale as (count: number, max: number) => number : undefined;
    const invMax = 1 / max;
    const invLogMax = 1 / Math.log1p(max);
    const gain = options.gain ?? 1;

    for (let i = 0, n = grid.cols * grid.rows; i < n; i++) {
        const c = data[i] * gain;
        if (!(c > 0)) {
            data[i] = 0;
            continue;
        }

        let v: number;
        switch (kind) {
        case 1: v = c * invMax; break;
        case 2: v = Math.sqrt(c * invMax); break;
        case 3: v = Math.log1p(c) * invLogMax; break;
        case 4: v = custom!(c, max); break;
        default: v = 1; // max not positive
        }
        // clamps to minOpacity..1, NaN included
        if (!(v > minOpacity)) v = minOpacity;
        else if (v > 1) v = 1;
        data[i] = v;
    }
    return grid;
}

/**
 * The count that `scale` maps to `value` (0..1) with this `max`: the count where a place starts at `value`. For a
 * custom function it is found by bisection in 0..max, assuming the function rises; `max` if the function stays below
 * `value` up to `max`. 0 for a value of 0 or less and when `max` is not positive.
 */
export function countAt(scale: HeatScale, max: number, value: number): number {
    if (!(value > 0) || !(max > 0)) return 0;
    if (value >= 1) return max;
    switch (scale) {
    case 'linear': return value * max;
    case 'sqrt': return value * value * max;
    case 'log': return Math.expm1(value * Math.log1p(max));
    }
    if (typeof scale !== 'function') throw new Error(`Unknown scale: ${String(scale)}`);
    if (!(scale(max, max) >= value)) return max;
    // the smallest count that reaches the value, to a precision far below a path's weight
    let lo = 0;
    let hi = max;
    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (scale(mid, max) >= value) hi = mid;
        else lo = mid;
    }
    return hi;
}

/**
 * Clamps the counts above 0 to `min`..`max`, in place; counts of 0 stay 0. A blurred style does it before blurring
 * the counts: with `min` from `countAt(scale, max, minOpacity)`, the center of a single path starts at `minOpacity`,
 * and a very busy cell doesn't spread more than `max` around.
 */
export function clampCounts<G extends Counts>(grid: G, min: number, max: number): G {
    const data = grid.data;
    for (let i = 0, n = grid.cols * grid.rows; i < n; i++) {
        const c = data[i];
        if (!(c > 0)) data[i] = 0;
        else if (c < min) data[i] = min;
        else if (c > max) data[i] = max;
    }
    return grid;
}

/**
 * Paints a grid of values (from `normalizeGrid`) into an image of `cols` x `rows` pixels, one per cell. A cell's
 * value is multiplied by `gain` and clamped to 0..1, giving `v`; the cell gets the gradient's color at `v` and the
 * opacity `v` times the color's own opacity, with no minimum: cells at 0 are transparent and small values fade out.
 *
 * Reuses `image` if it has the grid's size.
 */
export function paintGrid(grid: Counts, table: Uint8ClampedArray, image?: ImageData, gain = 1): ImageData {
    const {cols, rows, data} = grid;
    const out = image && image.width === cols && image.height === rows ? image : new ImageData(cols || 1, rows || 1);
    const pixels = out.data;

    for (let i = 0, n = cols * rows; i < n; i++) {
        let v = data[i] * gain;
        const p = 4 * i;
        if (!(v > 0)) {
            pixels[p + 3] = 0;
            continue;
        }
        if (v > 1) v = 1;

        const j = 4 * Math.round(v * 255);
        pixels[p] = table[j];
        pixels[p + 1] = table[j + 1];
        pixels[p + 2] = table[j + 2];
        pixels[p + 3] = v * table[j + 3];
    }
    return out;
}

/**
 * Draws the colorized image of the grid on the canvas: each pixel of the image becomes a cell of `cellSize` CSS
 * pixels, at the grid's position, upscaled without smoothing (sharp cells). `scratch` is a canvas reused between
 * draws to hold the image.
 */
export function drawGrid(
    ctx: CanvasRenderingContext2D, grid: Grid, image: ImageData, scratch: HTMLCanvasElement
): void {
    if (!grid.cols || !grid.rows) return;
    if (scratch.width < image.width) scratch.width = image.width;
    if (scratch.height < image.height) scratch.height = image.height;
    const scratchCtx = scratch.getContext('2d');
    if (!scratchCtx) throw new Error('Canvas 2D is not supported');
    scratchCtx.putImageData(image, 0, 0);

    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, grid.cols, grid.rows,
        grid.x, grid.y, grid.cols * grid.cellSize, grid.rows * grid.cellSize);
    ctx.imageSmoothingEnabled = smoothing;
}

/** Buffers kept between calls of `drawHexes`, so that redraws don't allocate. */
export class HexDrawBuffers {
    /** The hexagons sorted by color: the items of `data` of each color, from color 1 up (color 0 is not drawn). */
    order = new Uint32Array(0);
    /** Where the hexagons of each color are in `order`; 257 items. */
    starts = new Uint32Array(257);
}

const SQRT3 = Math.sqrt(3);

/**
 * Draws a grid of hexagons with values (from `normalizeGrid`) on the canvas, each hexagon filled with the color and
 * opacity `paintGrid` gives a cell of that value (gain 1). Hexagons of the same color are filled as one path, so that
 * no seams show between them. The edges are antialiased; between hexagons of different colors that leaves a faint
 * seam.
 */
export function drawHexes(
    ctx: CanvasRenderingContext2D, grid: HexGrid, table: Uint8ClampedArray, buffers = new HexDrawBuffers()
): void {
    const {data, cols, rows} = grid;
    const n = cols * rows;
    if (buffers.order.length < n) buffers.order = new Uint32Array(n);
    const {order, starts} = buffers;

    // counting sort by color; color 0 (transparent) is left out
    starts.fill(0);
    for (let i = 0; i < n; i++) {
        const c = colorIndex(data[i]);
        if (c > 0) starts[c + 1]++;
    }
    for (let c = 1; c <= 256; c++) starts[c] += starts[c - 1];
    for (let i = 0; i < n; i++) {
        const c = colorIndex(data[i]);
        if (c > 0) order[starts[c]++] = i;
    }
    // starts[c] is now where color c ends, and so where color c + 1 starts (starts[0] = 0)

    // Corners lie on a lattice of half a hexagon's width by half its size. Each corner is computed from its integer
    // lattice indices, so that a corner the hexagons share has exactly the same coordinates in each of them: then
    // their shared edges cancel out, without pinholes in the fill.
    const size = grid.hexSize;
    const halfW = SQRT3 * size / 2;
    const halfH = size / 2;
    const {x, y} = grid;
    for (let c = 1; c <= 255; c++) {
        const start = starts[c - 1];
        const end = starts[c];
        // the opacity of paintGrid, for the value of the color
        const alpha = table[4 * c + 3] / 255 * c / 255;
        if (end === start || !(alpha > 0)) continue;

        ctx.beginPath();
        for (let k = start; k < end; k++) {
            const i = order[k];
            const row = Math.floor(i / cols);
            // the center, in lattice units
            const cx = 2 * (i - row * cols) + ((grid.r0 + row) & 1);
            const cy = 3 * row;
            // clockwise from the top corner, as HEX_CORNERS
            ctx.moveTo(x + cx * halfW, y + (cy - 2) * halfH);
            ctx.lineTo(x + (cx + 1) * halfW, y + (cy - 1) * halfH);
            ctx.lineTo(x + (cx + 1) * halfW, y + (cy + 1) * halfH);
            ctx.lineTo(x + cx * halfW, y + (cy + 2) * halfH);
            ctx.lineTo(x + (cx - 1) * halfW, y + (cy + 1) * halfH);
            ctx.lineTo(x + (cx - 1) * halfW, y + (cy - 1) * halfH);
            ctx.closePath();
        }
        ctx.fillStyle = `rgb(${table[4 * c]} ${table[4 * c + 1]} ${table[4 * c + 2]} / ${alpha})`;
        ctx.fill();
    }
}

/** The color of a value in the gradient table, as in `paintGrid`: 0 (transparent) up to 255. */
function colorIndex(v: number): number {
    if (!(v > 0)) return 0;
    return v >= 1 ? 255 : Math.round(v * 255);
}
