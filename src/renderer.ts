/**
 * Renderers: turn the projected paths into a density grid, and draw its values once they are normalized. The layer
 * picks one by `style`. `smooth` and `pixel` share the grid renderer; they differ only in cell size and blur.
 * `hexbin` has its own.
 */

import {blurGrid, BlurBuffers, lineGain} from './blur.js';
import {drawGrid, drawHexes, HexDrawBuffers, paintGrid} from './colorize.js';
import {computeGrid, GridBuffers, type Counts, type Grid, type GridPaths, type GridView} from './grid.js';
import {computeHexGrid, type HexGrid} from './hexgrid.js';
import {dataCounts, hexDataCounts} from './normalize.js';
import type {ResolvedStyle} from './options.js';

/** The paths to render, with the options all renderers share. */
export interface RenderInput {
    paths: GridPaths;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /** Zoom-0 pixels per unit of `width`, for each point (see `computeGrid`). */
    widthScale?: ArrayLike<number>;
    /** Device pixels per CSS pixel. */
    pixelRatio: number;
}

export interface HeatRenderer {
    /**
     * Computes the density grid of the view and returns its counts, not blurred. The renderer keeps the grid for
     * `draw`; the grid and its buffer are reused between calls.
     */
    grid(input: RenderInput, view: GridView): Counts;
    /**
     * Draws the grid of the last `grid` call on the canvas, after its counts were normalized to values
     * (`normalizeGrid`). A style that blurs blurs the values first, not the counts, so that the edges fade out to 0,
     * keeping the center of a single path `lineWidth` CSS pixels wide at its value (see `lineGain`).
     */
    draw(ctx: CanvasRenderingContext2D, table: Uint8ClampedArray, lineWidth: number): void;
    /** The counts of all cells the paths touch at `scale` (zoom-0 pixels times `scale` are absolute pixels), sorted. */
    dataCounts(input: RenderInput, scale: number): Float32Array;
    /**
     * Changes when an option changes the cells of `dataCounts` (not counting the input), so that their cache must be
     * cleared.
     */
    readonly cellKey: string;
}

/** A square grid, optionally blurred. */
class GridRenderer implements HeatRenderer {
    private readonly gridBuffers = new GridBuffers();
    private readonly blurBuffers = new BlurBuffers();
    private last: Grid | undefined;
    // the colorized grid, and a canvas to draw it from
    private image: ImageData | undefined;
    private scratch: HTMLCanvasElement | undefined;
    // the last gain and what it was computed for (blur, line width, cell size), so that redraws reuse it
    private gain = 1;
    private readonly gainFor = [NaN, NaN, NaN];

    /**
     * @param cellSize Cell size in CSS pixels; one device pixel when not set.
     * @param blur How far a line spreads, in CSS pixels (0: no blur).
     */
    constructor(public cellSize: number | undefined, public blur: number) {}

    get cellKey(): string {
        return `cell ${this.cellSize}`;
    }

    private cell(pixelRatio: number): number {
        return this.cellSize ?? 1 / pixelRatio;
    }

    grid(input: RenderInput, view: GridView): Grid {
        this.last = computeGrid(input.paths, view, {
            cellSize: this.cell(input.pixelRatio),
            width: input.width,
            widthScale: input.widthScale,
            margin: this.blur,
            pixelRatio: input.pixelRatio
        }, this.gridBuffers);
        return this.last;
    }

    draw(ctx: CanvasRenderingContext2D, table: Uint8ClampedArray, lineWidth: number): void {
        const values = this.last;
        if (!values) return;
        const gain = this.blurValues(values, lineWidth);
        this.image = paintGrid(values, table, this.image, gain);
        this.scratch ??= document.createElement('canvas');
        drawGrid(ctx, values, this.image, this.scratch);
    }

    /** Blurs the values in place, if the style blurs, and returns the gain to multiply them by (1 without blur). */
    private blurValues(values: Grid, lineWidth: number): number {
        if (!(this.blur > 0)) return 1;
        blurGrid(values, this.blur, this.blurBuffers);
        const last = this.gainFor;
        if (last[0] !== this.blur || last[1] !== lineWidth || last[2] !== values.cellSize) {
            this.gain = lineGain(this.blur, lineWidth, values.cellSize);
            last[0] = this.blur;
            last[1] = lineWidth;
            last[2] = values.cellSize;
        }
        return this.gain;
    }

    dataCounts(input: RenderInput, scale: number): Float32Array {
        return dataCounts(input.paths, {
            scale,
            cellSize: this.cell(input.pixelRatio),
            width: input.width,
            widthScale: input.widthScale,
            pixelRatio: input.pixelRatio
        });
    }
}

/** A grid of hexagons, not blurred. */
class HexRenderer implements HeatRenderer {
    private readonly gridBuffers = new GridBuffers();
    private readonly drawBuffers = new HexDrawBuffers();
    private last: HexGrid | undefined;

    /** @param hexSize Hexagon size (center to corner), in CSS pixels. */
    constructor(public hexSize: number) {}

    get cellKey(): string {
        return `hex ${this.hexSize}`;
    }

    grid(input: RenderInput, view: GridView): HexGrid {
        this.last = computeHexGrid(input.paths, view, {
            hexSize: this.hexSize,
            width: input.width,
            widthScale: input.widthScale,
            pixelRatio: input.pixelRatio
        }, this.gridBuffers);
        return this.last;
    }

    draw(ctx: CanvasRenderingContext2D, table: Uint8ClampedArray): void {
        if (this.last) drawHexes(ctx, this.last, table, this.drawBuffers);
    }

    dataCounts(input: RenderInput, scale: number): Float32Array {
        return hexDataCounts(input.paths, {
            scale,
            hexSize: this.hexSize,
            width: input.width,
            widthScale: input.widthScale,
            pixelRatio: input.pixelRatio
        });
    }
}

function check(name: string, value: number, positive: boolean): void {
    if (!(positive ? value > 0 : value >= 0) || value === Infinity) {
        throw new Error(`Invalid ${name}: ${value}`);
    }
}

/**
 * The renderer of the style. Reuses `current` (and its buffers) when it is of the right kind. Throws on an invalid
 * style option.
 */
export function rendererFor(style: ResolvedStyle, current?: HeatRenderer): HeatRenderer {
    let cellSize: number | undefined, blur: number;
    switch (style.style) {
    case 'smooth':
        blur = style.styleOptions.blur;
        check('blur', blur, false);
        break;
    case 'pixel':
        cellSize = style.styleOptions.cellSize;
        check('cellSize', cellSize, true);
        blur = 0;
        break;
    case 'hexbin': {
        const hexSize = style.styleOptions.hexSize;
        check('hexSize', hexSize, true);
        if (current instanceof HexRenderer) {
            current.hexSize = hexSize;
            return current;
        }
        return new HexRenderer(hexSize);
    }
    }

    if (current instanceof GridRenderer) {
        current.cellSize = cellSize;
        current.blur = blur;
        return current;
    }
    return new GridRenderer(cellSize, blur);
}
