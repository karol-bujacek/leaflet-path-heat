/**
 * Renderers: turn the projected paths into a density grid, and blur its values once they are normalized. The layer
 * picks one by `style`. `smooth` and `pixel` share the grid renderer; they differ only in cell size and blur.
 */

import {blurGrid, BlurBuffers, lineGain} from './blur.js';
import {computeGrid, GridBuffers, type Grid, type GridPaths, type GridView} from './grid.js';
import {dataCounts} from './normalize.js';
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
    /** The density grid of the view: the counts, not blurred. The grid and its buffer are reused between calls. */
    grid(input: RenderInput, view: GridView): Grid;
    /**
     * Blurs the grid after its counts are normalized to values (`normalizeGrid`), in place, if the style blurs.
     * Blurring the values, not the counts, makes the edges fade out to 0. Returns the gain to multiply the blurred
     * values by, so that the center of a single path `lineWidth` CSS pixels wide keeps its value (see `lineGain`);
     * 1 if the style doesn't blur.
     */
    blurValues(values: Grid, lineWidth: number): number;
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
    // the last gain and what it was computed for (blur, line width, cell size), so that redraws reuse it
    private gain = 1;
    private readonly gainFor = [NaN, NaN, NaN];

    /**
     * @param cellSize Cell size in CSS pixels; one device pixel when not set.
     * @param blur How far a line spreads, in CSS pixels (0: no blur).
     */
    constructor(public cellSize: number | undefined, public blur: number) {}

    get cellKey(): string {
        return String(this.cellSize);
    }

    private cell(pixelRatio: number): number {
        return this.cellSize ?? 1 / pixelRatio;
    }

    grid(input: RenderInput, view: GridView): Grid {
        return computeGrid(input.paths, view, {
            cellSize: this.cell(input.pixelRatio),
            width: input.width,
            widthScale: input.widthScale,
            margin: this.blur,
            pixelRatio: input.pixelRatio
        }, this.gridBuffers);
    }

    blurValues(values: Grid, lineWidth: number): number {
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
    case 'hexbin':
        check('hexSize', style.styleOptions.hexSize, true);
        throw new Error('The hexbin style is not drawn yet');
    }

    if (current instanceof GridRenderer) {
        current.cellSize = cellSize;
        current.blur = blur;
        return current;
    }
    return new GridRenderer(cellSize, blur);
}
