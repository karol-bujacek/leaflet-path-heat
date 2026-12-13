/**
 * Segment geometry shared by the grids: clipping a segment to a rectangle, and where a capsule (a segment widened by
 * a radius, with round caps) crosses a horizontal line.
 *
 * The results are written into module-level objects, so that the hot loops don't allocate.
 */

/** The result of `clip`: the clipped part of the segment is from `t0` to `t1` (0..1 along the segment). */
export const clipped = {t0: 0, t1: 1};

/** Narrows clipped.t0..t1 to where p * t <= q; returns false if nothing is left. */
function clipEdge(p: number, q: number): boolean {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
        if (t > clipped.t1) return false;
        if (t > clipped.t0) clipped.t0 = t;
    } else {
        if (t < clipped.t0) return false;
        if (t < clipped.t1) clipped.t1 = t;
    }
    return true;
}

/**
 * Clips the segment from a to b to the rectangle [minX, maxX] x [minY, maxY] (Liang–Barsky). Returns false if nothing
 * is left; otherwise the clipped part is from `clipped.t0` to `clipped.t1` along the segment.
 */
export function clip(
    ax: number, ay: number, bx: number, by: number, minX: number, minY: number, maxX: number, maxY: number
): boolean {
    clipped.t0 = 0;
    clipped.t1 = 1;
    return clipEdge(ax - bx, ax - minX) && clipEdge(bx - ax, maxX - ax) &&
        clipEdge(ay - by, ay - minY) && clipEdge(by - ay, maxY - ay);
}

/** The result of `capsuleSpan`: the capsule covers left..right of the line; empty when left > right. */
export const span = {left: Infinity, right: -Infinity};

/** Widens the span by the disc of radius sqrt(r2) around (x, y), on the line at height cy. */
function disc(x: number, y: number, cy: number, r2: number): void {
    const h2 = r2 - (cy - y) ** 2;
    if (h2 < 0) return;
    const h = Math.sqrt(h2);
    if (x - h < span.left) span.left = x - h;
    if (x + h > span.right) span.right = x + h;
}

/** Widens the span by the point where the edge from p to q crosses the line at height cy, if it does. */
function edge(px: number, py: number, qx: number, qy: number, cy: number): void {
    if ((py - cy) * (qy - cy) > 0 || py === qy) return;
    const x = px + (cy - py) * (qx - px) / (qy - py);
    if (x < span.left) span.left = x;
    if (x > span.right) span.right = x;
}

/** A segment widened by a radius, prepared for `capsuleSpan` by `capsule`. */
export interface Capsule {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    /** The normal of the segment, as long as the radius (0, 0 for a segment of length 0). */
    nx: number;
    ny: number;
    /** The radius, squared. */
    r2: number;
}

/** Prepares the capsule of radius r around the segment from x0, y0 to x1, y1. Writes into `out` and returns it. */
export function capsule(x0: number, y0: number, x1: number, y1: number, r: number, out: Capsule): Capsule {
    const length = Math.hypot(x1 - x0, y1 - y0);
    out.x0 = x0;
    out.y0 = y0;
    out.x1 = x1;
    out.y1 = y1;
    out.nx = length ? -(y1 - y0) / length * r : 0;
    out.ny = length ? (x1 - x0) / length * r : 0;
    out.r2 = r * r;
    return out;
}

/** Finds where the capsule crosses the horizontal line at height cy; the result is in `span`. */
export function capsuleSpan(c: Capsule, cy: number): void {
    // the capsule is convex, so its intersection with the line is one interval: the union of the intersections with
    // the two end discs and the rectangle around the segment (corners p0 + n, p1 + n, p1 - n, p0 - n)
    const {x0, y0, x1, y1, nx, ny, r2} = c;
    span.left = Infinity;
    span.right = -Infinity;
    disc(x0, y0, cy, r2);
    disc(x1, y1, cy, r2);
    if (nx || ny) {
        edge(x0 + nx, y0 + ny, x1 + nx, y1 + ny, cy);
        edge(x1 + nx, y1 + ny, x1 - nx, y1 - ny, cy);
        edge(x1 - nx, y1 - ny, x0 - nx, y0 - ny, cy);
        edge(x0 - nx, y0 - ny, x0 + nx, y0 + ny, cy);
    }
}
