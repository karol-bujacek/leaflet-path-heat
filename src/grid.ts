/**
 * The grid engine: turns projected paths into a density grid, where each cell holds the summed weights of the paths
 * that touch it. Each path counts once per cell, however often it passes through it.
 *
 * Pure function without DOM: typed arrays and plain objects in, a `Float32Array` out, so it can run in a worker.
 */

/** Projected paths, in the layout of the path store: zoom-0 pixels as flat typed arrays. */
export interface GridPaths {
    /** Points as x, y pairs, in pixels at zoom 0. */
    readonly coords: ArrayLike<number>;
    /** Path `i` is the points `offsets[i]` to `offsets[i + 1]` (exclusive). */
    readonly offsets: ArrayLike<number>;
    /** The weight of each path. */
    readonly weights: ArrayLike<number>;
    /** The number of paths to draw. */
    readonly pathCount: number;
}

/** The part of the map the grid is computed for. */
export interface GridView {
    /** Absolute pixel (at the current zoom) of the view's top-left corner. */
    readonly origin: {readonly x: number; readonly y: number};
    /** Size of the view, in CSS pixels. */
    readonly size: {readonly x: number; readonly y: number};
    /** Zoom-0 pixels times `scale` are absolute pixels at the current zoom. */
    readonly scale: number;
}

export interface GridOptions {
    /** Cell size, in CSS pixels. */
    cellSize: number;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /**
     * Zoom-0 pixels per unit of `width` (e.g. per meter), for each point: item `j` is used for the segment that
     * starts at point `j`. See `pixelsPerMeter`. Leave out when `width` is in pixels.
     */
    widthScale?: ArrayLike<number>;
    /**
     * Extra space around the view, in CSS pixels, covered by the grid as well (e.g. the blur radius, so that
     * blurring doesn't fade out at the view's edges). The width of the paths needs no margin: paths just outside
     * the grid that reach into it with their width are drawn anyway.
     */
    margin?: number;
    /** Device pixels per CSS pixel. */
    pixelRatio?: number;
}

/** A density grid, row by row. */
export interface Grid {
    /** Summed weights of the paths that touch each cell; `cols * rows` items. */
    data: Float32Array;
    cols: number;
    rows: number;
    /** Position of the grid's top-left corner relative to the view's top-left corner, in CSS pixels (<= 0). */
    x: number;
    y: number;
    /** Cell size, in CSS pixels. */
    cellSize: number;
}

/** Points closer than this to the previous point of a path (in device pixels) are skipped. */
const SIMPLIFY_TOLERANCE = 0.5;

/** Buffers kept between calls of `computeGrid`, so that redraws don't allocate. */
export class GridBuffers {
    data = new Float32Array(0);
    /** For each cell, the stamp of the last path that added to it. */
    lastPath = new Uint32Array(0);
    /** The stamp of the last path; grows over calls, so that `lastPath` doesn't need clearing. */
    stamp = 0;
}

/**
 * Computes the density grid of the paths in the view.
 *
 * Cells are aligned to absolute pixels, so the grid doesn't shift while panning. A cell includes its top and left
 * edges but not its bottom and right ones, so a line exactly on a cell border counts in the cells below or to the
 * right of it. A path touches:
 * - with a width below the cell size: each cell its center line passes through,
 * - otherwise also each cell whose center is within half the width of the center line (round caps and joins).
 *
 * Like a `Polyline`, a path needs at least two points: paths with fewer are skipped (two equal points touch the
 * cells around that point). Paths with weight 0 are skipped as well.
 */
export function computeGrid(
    paths: GridPaths, view: GridView, options: GridOptions, buffers = new GridBuffers()
): Grid {
    const pixelRatio = options.pixelRatio ?? 1;
    const cell = options.cellSize * pixelRatio;
    const margin = (options.margin ?? 0) * pixelRatio;
    if (!(cell > 0)) throw new Error(`Invalid cell size: ${options.cellSize}`);

    // the grid in absolute cells, covering the view and the margin
    const originX = view.origin.x * pixelRatio;
    const originY = view.origin.y * pixelRatio;
    const col0 = Math.floor((originX - margin) / cell);
    const row0 = Math.floor((originY - margin) / cell);
    const cols = Math.max(0, Math.ceil((originX + view.size.x * pixelRatio + margin) / cell) - col0);
    const rows = Math.max(0, Math.ceil((originY + view.size.y * pixelRatio + margin) / cell) - row0);
    const size = cols * rows;

    if (buffers.data.length < size) {
        buffers.data = new Float32Array(size);
        buffers.lastPath = new Uint32Array(size);
    } else {
        buffers.data.fill(0, 0, size);
    }
    if (buffers.stamp + paths.pathCount >= 0xffffffff) {
        buffers.lastPath.fill(0);
        buffers.stamp = 0;
    }

    const data = buffers.data;
    const lastPath = buffers.lastPath;
    let stamp = 0;
    let weight = 0;

    rasterize(paths, {
        scale: view.scale * pixelRatio,
        pixelRatio,
        cell,
        offsetX: -col0,
        offsetY: -row0,
        cols,
        rows,
        width: options.width,
        widthScale: options.widthScale
    }, (pathStamp, pathWeight) => {
        stamp = pathStamp;
        weight = pathWeight;
    }, (col, row) => {
        if (col < 0 || row < 0 || col >= cols || row >= rows) return;
        const i = row * cols + col;
        if (lastPath[i] !== stamp) {
            lastPath[i] = stamp;
            data[i] += weight;
        }
    }, buffers);

    return {
        data: data.subarray(0, size),
        cols,
        rows,
        x: (col0 * cell - originX) / pixelRatio,
        y: (row0 * cell - originY) / pixelRatio,
        cellSize: options.cellSize
    };
}

type Mark = (col: number, row: number) => void;

/** Where `rasterize` draws: cells in device pixels, relative to a grid of `cols` x `rows` cells. */
export interface RasterTarget {
    /** Zoom-0 pixels times `scale` are absolute device pixels at the current zoom. */
    scale: number;
    /** Device pixels per CSS pixel. */
    pixelRatio: number;
    /** Cell size, in device pixels. */
    cell: number;
    /** Added to absolute cells to get the column / row in the grid. */
    offsetX: number;
    offsetY: number;
    /** Cells outside 0..cols x 0..rows are not visited (may be `Infinity`). */
    cols: number;
    rows: number;
    /** Width of a path: in CSS pixels, or in the unit of `widthScale` when that is given. */
    width: number;
    /** Zoom-0 pixels per unit of `width`, for each point (see `GridOptions`). */
    widthScale?: ArrayLike<number>;
}

/**
 * Visits the cells each path touches (see `computeGrid` for the rules). `startPath` is called before each path that
 * is drawn, with a stamp unique to that path; `mark` may be called more than once for a cell of the same path, and for
 * cells just outside the target.
 */
export function rasterize(
    paths: GridPaths, target: RasterTarget, startPath: (stamp: number, weight: number) => void, mark: Mark,
    stamps: {stamp: number}
): void {
    const {cell, offsetX, offsetY, cols, rows, widthScale} = target;

    // zoom-0 pixels to grid cells; widths in cells: a fixed one, or per segment
    const k = target.scale / cell;
    const fixedWidth = target.width * target.pixelRatio / cell;
    const widthFactor = target.width * target.scale / cell;

    const tolerance2 = (SIMPLIFY_TOLERANCE / cell) ** 2;
    const {coords, offsets, weights} = paths;

    function segment(ax: number, ay: number, bx: number, by: number, width: number): void {
        // each point of a cell is within sqrt(2) / 2 of its center, so from a width of sqrt(2) cells on, the capsule
        // has all cells of the center line
        if (width < Math.SQRT2) walk(ax, ay, bx, by, cols, rows, mark);
        if (width >= 1) capsule(ax, ay, bx, by, width / 2, cols, rows, mark);
    }

    for (let i = 0; i < paths.pathCount; i++) {
        const start = offsets[i];
        const end = offsets[i + 1];
        const weight = weights[i];
        if (end - start < 2 || !(weight > 0)) continue;
        startPath(++stamps.stamp, weight);

        let prev = start;
        let px = coords[2 * start] * k + offsetX;
        let py = coords[2 * start + 1] * k + offsetY;

        for (let j = start + 1; j < end; j++) {
            const qx = coords[2 * j] * k + offsetX;
            const qy = coords[2 * j + 1] * k + offsetY;
            // skip points close to the previous one, but keep the last one
            if (j < end - 1 && (qx - px) ** 2 + (qy - py) ** 2 < tolerance2) continue;

            segment(px, py, qx, qy, widthScale ? widthFactor * widthScale[prev] : fixedWidth);
            prev = j;
            px = qx;
            py = qy;
        }
    }
}

// the result of clip: the parameters of the clipped part
let clipT0 = 0;
let clipT1 = 1;

/** Narrows clipT0..clipT1 to where p * t <= q; returns false if nothing is left. */
function clipEdge(p: number, q: number): boolean {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
        if (t > clipT1) return false;
        if (t > clipT0) clipT0 = t;
    } else {
        if (t < clipT0) return false;
        if (t < clipT1) clipT1 = t;
    }
    return true;
}

/**
 * Clips the segment from a to b to the rectangle [minX, maxX] x [minY, maxY] (Liang–Barsky). Returns false if nothing
 * is left; otherwise the clipped part is from clipT0 to clipT1 along the segment.
 */
function clip(
    ax: number, ay: number, bx: number, by: number, minX: number, minY: number, maxX: number, maxY: number
): boolean {
    clipT0 = 0;
    clipT1 = 1;
    return clipEdge(ax - bx, ax - minX) && clipEdge(bx - ax, maxX - ax) &&
        clipEdge(ay - by, ay - minY) && clipEdge(by - ay, maxY - ay);
}

/**
 * Marks each cell that contains a point of the segment from a to b (in cells), within the grid: a supercover walk
 * (Amanatides–Woo). Cells are half-open: [col, col + 1) x [row, row + 1).
 */
function walk(ax: number, ay: number, bx: number, by: number, cols: number, rows: number, mark: Mark): void {
    if (!clip(ax, ay, bx, by, 0, 0, cols, rows)) return;

    const dx = bx - ax;
    const dy = by - ay;
    const x0 = ax + clipT0 * dx;
    const y0 = ay + clipT0 * dy;
    const x1 = ax + clipT1 * dx;
    const y1 = ay + clipT1 * dy;

    let col = Math.floor(x0);
    let row = Math.floor(y0);
    const endCol = Math.floor(x1);
    const endRow = Math.floor(y1);
    const stepX = Math.sign(endCol - col);
    const stepY = Math.sign(endRow - row);

    // the parameter (0..1 along the clipped part) at which the next column / row starts, and the step between them;
    // moving forwards a cell starts at its edge, moving backwards it ends just past it
    const ddx = x1 - x0;
    const ddy = y1 - y0;
    const deltaX = stepX ? Math.abs(1 / ddx) : Infinity;
    const deltaY = stepY ? Math.abs(1 / ddy) : Infinity;
    let nextX = stepX ? (stepX > 0 ? col + 1 - x0 : x0 - col) * deltaX : Infinity;
    let nextY = stepY ? (stepY > 0 ? row + 1 - y0 : y0 - row) * deltaY : Infinity;

    mark(col, row);
    while (col !== endCol || row !== endRow) {
        // through a corner, the cell at the corner is touched when moving forwards along one axis and backwards along
        // the other: the forward step comes first
        const both = nextX === nextY && stepX === stepY;
        if (nextX < nextY || (nextX === nextY && !both && stepX > 0)) {
            col += stepX;
            nextX = col === endCol ? Infinity : nextX + deltaX;
        } else if (both) {
            col += stepX;
            row += stepY;
            nextX = col === endCol ? Infinity : nextX + deltaX;
            nextY = row === endRow ? Infinity : nextY + deltaY;
        } else {
            row += stepY;
            nextY = row === endRow ? Infinity : nextY + deltaY;
        }
        mark(col, row);
    }
}

// the interval of a capsule on a row's center line, built by disc and edge
let left = Infinity;
let right = -Infinity;

/** Widens the interval by the disc of radius sqrt(r2) around (x, y), on the line at height cy. */
function disc(x: number, y: number, cy: number, r2: number): void {
    const h2 = r2 - (cy - y) ** 2;
    if (h2 < 0) return;
    const h = Math.sqrt(h2);
    if (x - h < left) left = x - h;
    if (x + h > right) right = x + h;
}

/** Widens the interval by the point where the edge from p to q crosses the line at height cy, if it does. */
function edge(px: number, py: number, qx: number, qy: number, cy: number): void {
    if ((py - cy) * (qy - cy) > 0 || py === qy) return;
    const x = px + (cy - py) * (qx - px) / (qy - py);
    if (x < left) left = x;
    if (x > right) right = x;
}

/** Marks each cell whose center is within `r` of the segment from a to b (in cells), within the grid. */
function capsule(
    ax: number, ay: number, bx: number, by: number, r: number, cols: number, rows: number, mark: Mark
): void {
    // the part of the center line farther than r from the grid adds no cells
    if (!clip(ax, ay, bx, by, -r, -r, cols + r, rows + r)) return;

    const dx = bx - ax;
    const dy = by - ay;
    const x0 = ax + clipT0 * dx;
    const y0 = ay + clipT0 * dy;
    const x1 = ax + clipT1 * dx;
    const y1 = ay + clipT1 * dy;

    // the rectangle around the center line: corners a + n, b + n, b - n, a - n, with n normal to it, |n| = r
    const length = Math.hypot(x1 - x0, y1 - y0);
    const nx = length ? -(y1 - y0) / length * r : 0;
    const ny = length ? (x1 - x0) / length * r : 0;
    const r2 = r * r;

    const firstRow = Math.max(0, Math.ceil(Math.min(y0, y1) - r - 0.5));
    const lastRow = Math.min(rows - 1, Math.floor(Math.max(y0, y1) + r - 0.5));

    for (let row = firstRow; row <= lastRow; row++) {
        const cy = row + 0.5;

        // the capsule is convex, so its intersection with the row's center line is one interval: the union of the
        // intersections with the two end discs and the rectangle
        left = Infinity;
        right = -Infinity;
        disc(x0, y0, cy, r2);
        disc(x1, y1, cy, r2);
        if (length) {
            edge(x0 + nx, y0 + ny, x1 + nx, y1 + ny, cy);
            edge(x1 + nx, y1 + ny, x1 - nx, y1 - ny, cy);
            edge(x1 - nx, y1 - ny, x0 - nx, y0 - ny, cy);
            edge(x0 - nx, y0 - ny, x0 + nx, y0 + ny, cy);
        }

        const firstCol = Math.max(0, Math.ceil(left - 0.5));
        const lastCol = Math.min(cols - 1, Math.floor(right - 0.5));
        for (let col = firstCol; col <= lastCol; col++) mark(col, row);
    }
}
