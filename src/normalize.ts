/**
 * Normalization: the count that maps to the end of the gradient (`max`). The `scale` is applied in `normalizeGrid`,
 * on the main thread: a custom `scale` is a function, which can't be sent to a worker.
 */

import {rasterize, type Counts, type GridPaths} from './grid.js';
import {rasterizeHexes} from './hexgrid.js';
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
export function viewMax(grid: Counts, p: number, buffers = new ViewMaxBuffers()): number {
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

/** What `dataCounts` needs to know about the grid: the same as for the grid a `'view'` max is taken from. */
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
 * from the smallest. Cells are the same as in `computeGrid`, but kept sparse (only the touched ones). They are plain
 * counts, like the grid a `'view'` max is taken from (for a blurred style: cells the size of the blur, not blurred).
 *
 * Takes time and memory in proportion to the length of all paths at that zoom, in cells: cache the result.
 */
export function dataCounts(paths: GridPaths, options: DataCountsOptions): Float32Array {
    const pixelRatio = options.pixelRatio ?? 1;
    const cell = options.cellSize * pixelRatio;
    if (!(cell > 0)) throw new Error(`Invalid cell size: ${options.cellSize}`);
    const k = options.scale * pixelRatio / cell;

    const bounds = pathBounds(paths, options.widthScale);
    if (!bounds) return new Float32Array(0);

    // the bounds of all points, in cells, widened by the largest radius, so that every touched cell is >= 0
    const pad = Math.ceil(widthRadius(bounds, options) / cell) + 1;
    const offsetX = pad - Math.floor(bounds.minX * k);
    const offsetY = pad - Math.floor(bounds.minY * k);
    const stride = Math.ceil(bounds.maxX * k) + offsetX + pad + 1;
    const height = Math.ceil(bounds.maxY * k) + offsetY + pad + 1;

    return sparseCounts(stride, height, (startPath, mark, stamps) => {
        rasterize(paths, {
            scale: options.scale * pixelRatio,
            pixelRatio,
            cell,
            offsetX,
            offsetY,
            cols: Infinity,
            rows: Infinity,
            width: options.width,
            widthScale: options.widthScale
        }, startPath, mark, stamps);
    });
}

/** What `hexDataCounts` needs to know about the hexagons: the same as for the hexagons that are drawn. */
export interface HexDataCountsOptions extends Omit<DataCountsOptions, 'cellSize'> {
    /** Hexagon size (center to corner), in CSS pixels. */
    hexSize: number;
}

/**
 * The counts of all hexagons that any path touches at the given zoom (`scale`), sorted from the smallest: like
 * `dataCounts`, for the hexagons of `computeHexGrid`.
 */
export function hexDataCounts(paths: GridPaths, options: HexDataCountsOptions): Float32Array {
    const pixelRatio = options.pixelRatio ?? 1;
    const size = options.hexSize * pixelRatio;
    if (!(size > 0)) throw new Error(`Invalid hex size: ${options.hexSize}`);
    const k = options.scale * pixelRatio;
    const w = Math.sqrt(3) * size;
    const h = 1.5 * size;

    const bounds = pathBounds(paths, options.widthScale);
    if (!bounds) return new Float32Array(0);

    // hexagons as rows and columns like in HexGrid: row r, column q + floor(r / 2); every touched hexagon has its
    // center within the radius plus its size of a point, so within these bounds
    const pad = widthRadius(bounds, options) + 2 * size;
    const r0 = Math.floor((bounds.minY * k - pad) / h) - 1;
    const c0 = Math.floor((bounds.minX * k - pad) / w) - 1;
    const stride = Math.ceil((bounds.maxX * k + pad) / w) - c0 + 2;
    const height = Math.ceil((bounds.maxY * k + pad) / h) - r0 + 2;

    return sparseCounts(stride, height, (startPath, mark, stamps) => {
        rasterizeHexes(paths, {
            scale: k,
            pixelRatio,
            size,
            minX: -Infinity,
            minY: -Infinity,
            maxX: Infinity,
            maxY: Infinity,
            width: options.width,
            widthScale: options.widthScale
        }, startPath, (q, r) => mark(q + Math.floor(r / 2) - c0, r - r0), stamps);
    });
}

interface PathBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    /** The largest item of `widthScale` (0 without it). */
    maxWidthScale: number;
}

/** The bounds of all points, in zoom-0 pixels; undefined if there are none. */
function pathBounds(paths: GridPaths, widthScale: ArrayLike<number> | undefined): PathBounds | undefined {
    const {coords, offsets} = paths;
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
    return maxX >= minX ? {minX, minY, maxX, maxY, maxWidthScale} : undefined;
}

/** Half the largest width of a path, in device pixels. */
function widthRadius(bounds: PathBounds, options: Omit<DataCountsOptions, 'cellSize'>): number {
    const pixelRatio = options.pixelRatio ?? 1;
    return (options.widthScale ?
        options.width * bounds.maxWidthScale * options.scale * pixelRatio :
        options.width * pixelRatio) / 2;
}

type SparseRun = (
    startPath: (stamp: number, weight: number) => void, mark: (col: number, row: number) => void,
    stamps: {stamp: number}
) => void;

/**
 * Counts each path once per cell it marks, with its weight, keeping only the marked cells, and returns the counts
 * sorted. `run` visits the paths like `rasterize`, marking cells in `0..stride` x `0..height`.
 */
function sparseCounts(stride: number, height: number, run: SparseRun): Float32Array {
    // numbers as keys while they stay exact, otherwise strings (only for huge data at a very high zoom)
    const numericKeys = stride * height <= Number.MAX_SAFE_INTEGER;

    const index = new Map<number | string, number>();
    let counts = new Float64Array(1024);
    let lastPath = new Uint32Array(1024);
    let n = 0;
    let stamp = 0;
    let weight = 0;

    run((pathStamp, pathWeight) => {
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
 * cells (style, cell or hexagon size, width) does.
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
