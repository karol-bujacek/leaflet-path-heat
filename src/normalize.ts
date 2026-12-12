/**
 * Normalization: the count that maps to the end of the gradient (`max`). The `scale` is applied while colorizing
 * (`colorizeGrid`), on the main thread: a custom `scale` is a function, which can't be sent to a worker.
 */

import {type GridPaths, type Grid, rasterize} from './grid.js';
import type {HeatMax} from './options.js';

/** `max` with `'auto'` resolved: a fixed count, or where to take the percentile from. */
export type ResolvedMax = number | {from: 'view' | 'data'; percentile: number};

/** The percentile used when `max` names none. */
const DEFAULT_PERCENTILE = 0.99;

/**
 * Resolves the `max` option: `'auto'` is `{from: 'view', percentile: 0.99}`, a missing percentile is 0.99.
 * Throws if a fixed max is not a positive number or a percentile is outside 0..1.
 */
export function resolveMax(max: HeatMax): ResolvedMax {
    if (max === 'auto') return {from: 'view', percentile: DEFAULT_PERCENTILE};
    if (typeof max === 'number') {
        if (!(max > 0)) throw new Error(`Invalid max: ${max}`);
        return max;
    }
    if (max.from !== 'view' && max.from !== 'data') throw new Error(`Invalid max.from: ${String(max.from)}`);
    const percentile = max.percentile ?? DEFAULT_PERCENTILE;
    if (!(percentile >= 0 && percentile <= 1)) throw new Error(`Invalid max.percentile: ${percentile}`);
    return {from: max.from, percentile};
}

/**
 * The index of the percentile `p` (0..1) in `n` sorted values: the nearest rank, so `p = 1` is the largest value and
 * `p = 0` the smallest.
 */
function rankIndex(n: number, p: number): number {
    return Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
}

/** The percentile `p` (0..1) of values sorted from the smallest; 0 if there are none. */
export function sortedPercentile(sorted: ArrayLike<number>, p: number): number {
    return sorted.length ? sorted[rankIndex(sorted.length, p)] : 0;
}

/** Buffers kept between calls of `viewMax`, so that redraws don't allocate. */
export class ViewMaxBuffers {
    values = new Float32Array(0);
}

/**
 * The percentile `p` (0..1) of the non-zero cells of the grid (exact); 0 if all cells are 0.
 * Takes O(cells) time on average: the values are not sorted, only the one at the rank is selected.
 */
export function viewMax(grid: Grid, p: number, buffers = new ViewMaxBuffers()): number {
    const data = grid.data;
    if (buffers.values.length < data.length) buffers.values = new Float32Array(data.length);
    const values = buffers.values;

    let n = 0;
    for (let i = 0; i < data.length; i++) {
        if (data[i] > 0) values[n++] = data[i];
    }
    if (n === 0) return 0;

    const k = rankIndex(n, p);
    // the largest value is the common case (small view, p close to 1): one pass is enough
    if (k === n - 1) {
        let max = 0;
        for (let i = 0; i < n; i++) if (values[i] > max) max = values[i];
        return max;
    }
    return select(values, k, n);
}

/** Moves the k-th smallest of the first n values to index k and returns it (quickselect, Hoare partition). */
function select(values: Float32Array, k: number, n: number): number {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
        const pivot = values[(lo + hi) >> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const t = values[i];
                values[i++] = values[j];
                values[j--] = t;
            }
        }
        if (k <= j) hi = j;
        else if (k >= i) lo = i;
        else break;
    }
    return values[k];
}

/** What `dataCounts` needs to know about the grid: the same as for the grid that is drawn. */
export interface DataCountsOptions {
    /** Zoom-0 pixels times `scale` are absolute pixels at the current zoom. */
    scale: number;
    /** Cell size, in CSS pixels. */
    cellSize: number;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /** Zoom-0 pixels per unit of `width`, for each point (see `pixelsPerMeter`). */
    widthScale?: ArrayLike<number>;
    /** Device pixels per CSS pixel. */
    pixelRatio?: number;
}

/**
 * The counts of all cells that any path touches at the given zoom (`scale`), not only those in the view, sorted
 * from the smallest. Cells are the same as in `computeGrid`, but kept sparse (only the touched ones) and not blurred,
 * so for a blurred style the result is approximate: blurring lowers the peaks.
 *
 * Takes time and memory in proportion to the length of all paths at that zoom, in cells: cache the result.
 */
export function dataCounts(paths: GridPaths, options: DataCountsOptions): Float32Array {
    const pixelRatio = options.pixelRatio ?? 1;
    const cell = options.cellSize * pixelRatio;
    if (!(cell > 0)) throw new Error(`Invalid cell size: ${options.cellSize}`);
    const k = options.scale * pixelRatio / cell;

    // the bounds of all points, in cells, widened by the largest radius, so that every touched cell is >= 0
    const {coords, offsets} = paths;
    const widthScale = options.widthScale;
    const pointCount = offsets[paths.pathCount] ?? 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxWidthScale = 0;
    for (let j = 0; j < pointCount; j++) {
        const x = coords[2 * j];
        const y = coords[2 * j + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (widthScale && widthScale[j] > maxWidthScale) maxWidthScale = widthScale[j];
    }
    if (!(maxX >= minX)) return new Float32Array(0);

    const radius = (widthScale ?
        options.width * maxWidthScale * options.scale * pixelRatio :
        options.width * pixelRatio) / cell / 2;
    const pad = Math.ceil(radius) + 1;
    const offsetX = pad - Math.floor(minX * k);
    const offsetY = pad - Math.floor(minY * k);
    const stride = Math.ceil(maxX * k) + offsetX + pad + 1;
    const height = Math.ceil(maxY * k) + offsetY + pad + 1;
    // numbers as keys while they stay exact, otherwise strings (only for huge data at a very high zoom)
    const numericKeys = stride * height <= Number.MAX_SAFE_INTEGER;

    const index = new Map<number | string, number>();
    let counts = new Float64Array(1024);
    let lastPath = new Uint32Array(1024);
    let n = 0;
    let stamp = 0;
    let weight = 0;

    rasterize(paths, {
        scale: options.scale * pixelRatio,
        pixelRatio,
        cell,
        offsetX,
        offsetY,
        cols: Infinity,
        rows: Infinity,
        width: options.width,
        widthScale
    }, (pathStamp, pathWeight) => {
        stamp = pathStamp;
        weight = pathWeight;
    }, (col, row) => {
        const key = numericKeys ? row * stride + col : `${row},${col}`;
        let i = index.get(key);
        if (i === undefined) {
            if (n === counts.length) {
                const grownCounts = new Float64Array(n * 2);
                grownCounts.set(counts);
                counts = grownCounts;
                const grownLast = new Uint32Array(n * 2);
                grownLast.set(lastPath);
                lastPath = grownLast;
            }
            i = n++;
            index.set(key, i);
        }
        if (lastPath[i] !== stamp) {
            lastPath[i] = stamp;
            counts[i] += weight;
        }
    }, {stamp: 0});

    return Float32Array.from(counts.subarray(0, n)).sort();
}

/** The number of zoom levels whose `dataCounts` are kept. */
const CACHED_ZOOMS = 8;

/**
 * Keeps the `dataCounts` of the last few zoom levels. Clear it when the data changes, or an option that changes the
 * cells (style, cell size, width) does.
 */
export class DataCountsCache {
    private readonly counts = new Map<number, Float32Array>();

    /** The counts at the zoom, computed by `compute` if they are not cached. */
    get(zoom: number, compute: () => Float32Array): Float32Array {
        let counts = this.counts.get(zoom);
        if (counts) {
            // most recently used last
            this.counts.delete(zoom);
        } else {
            counts = compute();
            if (this.counts.size >= CACHED_ZOOMS) this.counts.delete(this.counts.keys().next().value as number);
        }
        this.counts.set(zoom, counts);
        return counts;
    }

    clear(): void {
        this.counts.clear();
    }
}
