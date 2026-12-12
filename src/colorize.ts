// Turning the gradient into a 256-color palette on a canvas, and coloring by opacity, are inherited from
// Leaflet.heat (https://github.com/Leaflet/Leaflet.heat), see LICENSE.

/**
 * Colorizing: a density grid, normalized with `max` and `scale`, to an image colored by the gradient, and the image
 * drawn on the map's canvas.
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

/** How a grid is colorized. */
export interface ColorizeOptions {
    /** The count that maps to the end of the gradient. */
    max: number;
    /** How a count is mapped to 0..1. */
    scale: HeatScale;
    /** The gradient, from `gradientTable`. */
    table: Uint8ClampedArray;
    /** Opacity of the smallest count above 0 (cells with count 0 stay transparent). */
    minOpacity: number;
}

/**
 * Colorizes the grid into an image of `cols` x `rows` pixels, one per cell, in one pass. A cell with count `c` gets
 * the value `v = scale(c, max)` clamped to 0..1 (see `scaleCount`), raised to `minOpacity` if `c > 0`; its color is
 * the gradient at `v` and its opacity is `v` times the color's own opacity. Cells with count 0 are transparent.
 *
 * Reuses `image` if it has the grid's size.
 */
export function colorizeGrid(grid: Grid, options: ColorizeOptions, image?: ImageData): ImageData {
    const {cols, rows, data} = grid;
    const out = image && image.width === cols && image.height === rows ? image : new ImageData(cols || 1, rows || 1);
    const pixels = out.data;
    const {max, scale, table} = options;
    const minOpacity = Math.min(1, Math.max(0, options.minOpacity));

    // built-in scales are computed inline, a function is called and its result clamped
    const kind = !(max > 0) ? 0 : scale === 'linear' ? 1 : scale === 'sqrt' ? 2 : scale === 'log' ? 3 :
        typeof scale === 'function' ? 4 : -1;
    if (kind < 0) throw new Error(`Unknown scale: ${String(scale)}`);
    const custom = kind === 4 ? scale as (count: number, max: number) => number : undefined;
    const invMax = 1 / max;
    const invLogMax = 1 / Math.log1p(max);

    for (let i = 0, n = cols * rows; i < n; i++) {
        const c = data[i];
        const p = 4 * i;
        if (!(c > 0)) {
            pixels[p + 3] = 0;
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
