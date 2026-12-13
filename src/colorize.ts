// Turning the gradient into a 256-color palette on a canvas, and coloring by opacity, are inherited from
// Leaflet.heat (https://github.com/Leaflet/Leaflet.heat), see LICENSE.

/**
 * Colorizing: a density grid normalized with `max` and `scale` to values, the values painted into an image colored
 * by the gradient, and the image drawn on the map's canvas. A blurred style blurs the values between the two steps,
 * so that its edges fade out.
 */

import type {Grid} from './grid.js';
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
}

/**
 * Normalizes the counts of the grid to values in 0..1, in place (its `data` is overwritten), and returns it. A cell
 * with count `c > 0` gets `scale(c, max)` clamped to `minOpacity`..1 (see `HeatScale`); a cell with count 0 stays 0.
 */
export function normalizeGrid(grid: Grid, options: NormalizeOptions): Grid {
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

    for (let i = 0, n = grid.cols * grid.rows; i < n; i++) {
        const c = data[i];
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
 * Paints a grid of values (from `normalizeGrid`, maybe blurred) into an image of `cols` x `rows` pixels, one per
 * cell. A cell's value is multiplied by `gain` (see `lineGain`) and clamped to 0..1, giving `v`; the cell gets the
 * gradient's color at `v` and the opacity `v` times the color's own opacity, with no minimum: cells at 0 are
 * transparent and small values fade out.
 *
 * Reuses `image` if it has the grid's size.
 */
export function paintGrid(grid: Grid, table: Uint8ClampedArray, image?: ImageData, gain = 1): ImageData {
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
