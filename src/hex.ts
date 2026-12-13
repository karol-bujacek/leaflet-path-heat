/**
 * The hexagon grid of the `hexbin` style: pointy-top hexagons in screen pixels, aligned to absolute pixels (pixel
 * coordinates of the whole map at the current zoom, not of the view), so the grid doesn't shift while panning.
 *
 * A hexagon is named by its axial coordinates `q`, `r` (cube coordinates with `s = -q - r` left out): `q` grows to
 * the right, `r` down and to the right. Hexagon 0, 0 is centered at absolute pixel 0, 0. The size of a hexagon is its
 * circumradius: the distance from its center to each corner, which is also the length of each edge. It is
 * `sqrt(3) * size` wide (between opposite edges) and `2 * size` tall (between the top and bottom corners).
 *
 * Pure functions without DOM; any pixel unit works (CSS or device pixels), as long as the size is in the same unit.
 */

/** Axial coordinates of a hexagon. */
export interface Hex {
    q: number;
    r: number;
}

const SQRT3 = Math.sqrt(3);

/**
 * The hexagon that contains the point x, y (in absolute pixels), for hexagons of the given size. Writes into `out`
 * and returns it.
 *
 * Hexagons are half-open like the cells of the square grid: a point on an edge or a corner belongs to exactly one of
 * the hexagons that meet there, always the same one.
 */
export function hexAt(x: number, y: number, size: number, out: Hex = {q: 0, r: 0}): Hex {
    // Three families of parallel lines, 60° apart, cut the plane into equilateral triangles: a = q - r, b = r - s and
    // c = s - q are integers on them (q, r, s fractional cube coordinates of the point). The edges of the hexagons lie
    // on these lines, and each triangle belongs to the one hexagon whose center is one of its corners. Taking the
    // floor of a, b, c finds the triangle, and makes the triangles and so the hexagons half-open.
    const px = x / size * (SQRT3 / 3);
    const py = y / size;
    const a = Math.floor(px - py);
    const b = Math.floor(px + py);
    const c = Math.floor(-2 * px);

    // the corners of the triangle, as (a, b): (a + 1, b), (a, b + 1), and (a, b) if it points up-left (the sum of the
    // floors is -1), or (a + 1, b + 1) if it points down-right (the sum is -2); a corner is a hexagon center when
    // b - a is divisible by 3. The sum is 0 where the three lines cross (a center or a corner of a hexagon): the point
    // is then (a, b) itself, which takes the place of the up-left corner.
    const up = a + b + c > -2;
    let ca, cb;
    const d = mod3(b - a);
    if (d === 1) {
        ca = a + 1;
        cb = b;
    } else if (d === 2) {
        ca = a;
        cb = b + 1;
    } else {
        ca = up ? a : a + 1;
        cb = up ? b : b + 1;
    }

    // a = q - r and b = r - s = q + 2r give r = (b - a) / 3
    out.r = (cb - ca) / 3;
    out.q = out.r + ca;
    return out;
}

function mod3(n: number): number {
    return ((n % 3) + 3) % 3;
}

/** The center of hexagon q, r, in absolute pixels. Writes into `out` and returns it. */
export function hexCenter(
    q: number, r: number, size: number, out = {x: 0, y: 0}
): {x: number; y: number} {
    out.x = size * SQRT3 * (q + r / 2);
    out.y = size * 1.5 * r;
    return out;
}

/** Offsets of the corners from the center of a hexagon of size 1, clockwise on screen from the top one. */
const CORNERS = [
    0, -1,
    SQRT3 / 2, -0.5,
    SQRT3 / 2, 0.5,
    0, 1,
    -SQRT3 / 2, 0.5,
    -SQRT3 / 2, -0.5
];

/**
 * The six corners of hexagon q, r, in absolute pixels, as x, y pairs: clockwise on screen (y down), starting with the
 * top corner. Writes into `out` (12 numbers) and returns it.
 */
export function hexCorners(
    q: number, r: number, size: number, out: number[] | Float64Array = new Float64Array(12)
): number[] | Float64Array {
    const cx = size * SQRT3 * (q + r / 2);
    const cy = size * 1.5 * r;
    for (let i = 0; i < 12; i += 2) {
        out[i] = cx + CORNERS[i] * size;
        out[i + 1] = cy + CORNERS[i + 1] * size;
    }
    return out;
}
