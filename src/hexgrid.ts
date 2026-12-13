/**
 * The grid engine of the `hexbin` style: turns projected paths into counts on the hexagon grid of `hex.ts`, where
 * each hexagon holds the summed weights of the paths that touch it. Each path counts once per hexagon, however often
 * it passes through it.
 *
 * Pure function without DOM, like `computeGrid`.
 */

import {capsule, capsuleSpan, clip, clipped, span, type Capsule} from './geometry.js';
import {
    forEachSegment, GridBuffers, prepareBuffers, SIMPLIFY_TOLERANCE, type GridPaths, type GridView
} from './grid.js';
import {walkHexes} from './hex.js';

const SQRT3 = Math.sqrt(3);

export interface HexGridOptions {
    /** Hexagon size (center to corner), in CSS pixels. */
    hexSize: number;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /** Zoom-0 pixels per unit of `width`, for each point (see `GridOptions`). Leave out when `width` is in pixels. */
    widthScale?: ArrayLike<number>;
    /** Device pixels per CSS pixel. */
    pixelRatio?: number;
}

/**
 * Counts on the hexagons that cover the view, row by row. A row holds hexagons of the same `r`; row `i` is
 * `r = r0 + i`, and item `j` of it is `q = c0 + j - floor(r / 2)`, so that the items of a row are left to right and
 * those of rows with an odd `r` are half a hexagon to the right of those above and below.
 */
export interface HexGrid {
    /** Summed weights of the paths that touch each hexagon; `cols * rows` items. */
    data: Float32Array;
    cols: number;
    rows: number;
    r0: number;
    c0: number;
    /**
     * The center of item `j` of row `i`, relative to the view's top-left corner in CSS pixels, is
     * `x + sqrt(3) * hexSize * (j + (r & 1) / 2)`, `y + 1.5 * hexSize * i`.
     */
    x: number;
    y: number;
    /** Hexagon size, in CSS pixels. */
    hexSize: number;
}

/**
 * Computes the counts on the hexagons in the view. Hexagons are aligned to absolute pixels (see `hex.ts`), so they
 * don't shift while panning, and half-open (see `hexAt`). A path touches:
 * - with a width below the width of a hexagon (sqrt(3) * hexSize): each hexagon its center line passes through,
 * - otherwise also each hexagon whose center is within half the width of the center line (round caps and joins).
 *
 * Paths of fewer than two points and paths of weight 0 are skipped, like in `computeGrid`.
 */
export function computeHexGrid(
    paths: GridPaths, view: GridView, options: HexGridOptions, buffers = new GridBuffers()
): HexGrid {
    const pixelRatio = options.pixelRatio ?? 1;
    const size = options.hexSize * pixelRatio;
    if (!(size > 0)) throw new Error(`Invalid hex size: ${options.hexSize}`);
    const w = SQRT3 * size;
    const h = 1.5 * size;

    // the rows and columns of the hexagons that overlap the view, a few more at the edges
    const originX = view.origin.x * pixelRatio;
    const originY = view.origin.y * pixelRatio;
    const r0 = Math.floor((originY - size) / h);
    const c0 = Math.floor(originX / w) - 1;
    const rows = Math.max(0, Math.ceil((originY + view.size.y * pixelRatio + size) / h) - r0 + 1);
    const cols = Math.max(0, Math.ceil((originX + view.size.x * pixelRatio) / w) - c0 + 1);
    const count = cols * rows;

    prepareBuffers(buffers, count, paths.pathCount);
    const data = buffers.data;
    const lastPath = buffers.lastPath;
    let stamp = 0;
    let weight = 0;

    rasterizeHexes(paths, {
        scale: view.scale * pixelRatio,
        pixelRatio,
        size,
        // the hexagons of the grid lie within these bounds
        minX: c0 * w - w / 2,
        minY: r0 * h - size,
        maxX: (c0 + cols) * w,
        maxY: (r0 + rows - 1) * h + size,
        width: options.width,
        widthScale: options.widthScale
    }, (pathStamp, pathWeight) => {
        stamp = pathStamp;
        weight = pathWeight;
    }, (q, r) => {
        const row = r - r0;
        const col = q + Math.floor(r / 2) - c0;
        if (row < 0 || col < 0 || row >= rows || col >= cols) return;
        const i = row * cols + col;
        if (lastPath[i] !== stamp) {
            lastPath[i] = stamp;
            data[i] += weight;
        }
    }, buffers);

    return {
        data: data.subarray(0, count),
        cols,
        rows,
        r0,
        c0,
        x: (c0 * w - originX) / pixelRatio,
        y: (r0 * h - originY) / pixelRatio,
        hexSize: options.hexSize
    };
}

/** Where `rasterizeHexes` draws: hexagons in absolute device pixels, within bounds. */
export interface HexRasterTarget {
    /** Zoom-0 pixels times `scale` are absolute device pixels at the current zoom. */
    scale: number;
    /** Device pixels per CSS pixel. */
    pixelRatio: number;
    /** Hexagon size, in device pixels. */
    size: number;
    /**
     * Only the parts of the paths within these bounds (absolute device pixels, may be infinite) are walked, and only
     * hexagons with their centers within them are touched by the width.
     */
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /** Zoom-0 pixels per unit of `width`, for each point (see `GridOptions`). */
    widthScale?: ArrayLike<number>;
}

/**
 * Visits the hexagons each path touches (see `computeHexGrid` for the rules), by their axial coordinates.
 * `startPath` is called before each path that is drawn, with a stamp unique to that path; `mark` may be called more
 * than once for a hexagon of the same path, and for hexagons outside the bounds that the parts within them touch.
 */
export function rasterizeHexes(
    paths: GridPaths, target: HexRasterTarget, startPath: (stamp: number, weight: number) => void,
    mark: (q: number, r: number) => void, stamps: {stamp: number}
): void {
    const {size, minX, minY, maxX, maxY} = target;

    forEachSegment(paths, {
        k: target.scale,
        offsetX: 0,
        offsetY: 0,
        tolerance: SIMPLIFY_TOLERANCE,
        width: target.width * target.pixelRatio,
        widthFactor: target.width * target.scale,
        widthScale: target.widthScale
    }, startPath, stamps, (ax, ay, bx, by, width) => {
        // each point of a hexagon is within its size of its center, so from a width of twice the size on, the
        // capsule has all hexagons of the center line
        if (width < 2 * size && clip(ax, ay, bx, by, minX, minY, maxX, maxY)) {
            const dx = bx - ax;
            const dy = by - ay;
            const t1 = clipped.t1;
            walkHexes(ax + clipped.t0 * dx, ay + clipped.t0 * dy, ax + t1 * dx, ay + t1 * dy, size, mark);
        }
        if (width >= SQRT3 * size) capsuleHexes(ax, ay, bx, by, width / 2, target, mark);
    });
}

const hexCapsule: Capsule = {x0: 0, y0: 0, x1: 0, y1: 0, nx: 0, ny: 0, r2: 0};

/** Marks each hexagon whose center is within `r` of the segment from a to b and within the bounds. */
function capsuleHexes(
    ax: number, ay: number, bx: number, by: number, r: number, target: HexRasterTarget,
    mark: (q: number, r: number) => void
): void {
    const {size, minX, minY, maxX, maxY} = target;
    // the part of the center line farther than r from the bounds adds no hexagons
    if (!clip(ax, ay, bx, by, minX - r, minY - r, maxX + r, maxY + r)) return;

    const dx = bx - ax;
    const dy = by - ay;
    const c = capsule(
        ax + clipped.t0 * dx, ay + clipped.t0 * dy, ax + clipped.t1 * dx, ay + clipped.t1 * dy, r, hexCapsule
    );

    // rows of centers at y = h * row, centers of a row at x = w * (q + row / 2)
    const w = SQRT3 * size;
    const h = 1.5 * size;
    const firstRow = Math.max(Math.ceil(minY / h), Math.ceil((Math.min(c.y0, c.y1) - r) / h));
    const lastRow = Math.min(Math.floor(maxY / h), Math.floor((Math.max(c.y0, c.y1) + r) / h));

    for (let row = firstRow; row <= lastRow; row++) {
        capsuleSpan(c, row * h);
        const left = Math.max(span.left, minX);
        const right = Math.min(span.right, maxX);
        const firstQ = Math.ceil(left / w - row / 2);
        const lastQ = Math.floor(right / w - row / 2);
        for (let q = firstQ; q <= lastQ; q++) mark(q, row);
    }
}
