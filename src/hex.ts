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

    return hexOfTriangle(a, b, a + b + c > -2, out);
}

/**
 * The hexagon of the triangle with floors a, b (see `hexAt`); `up` if the sum of the three floors is above -2. Writes
 * into `out` and returns it.
 */
function hexOfTriangle(a: number, b: number, up: boolean, out: Hex): Hex {
    // the corners of the triangle, as (a, b): (a + 1, b), (a, b + 1), and (a, b) if it points up-left (the sum of the
    // floors is -1), or (a + 1, b + 1) if it points down-right (the sum is -2); a corner is a hexagon center when
    // b - a is divisible by 3. The sum is 0 where the three lines cross (a center or a corner of a hexagon): the point
    // is then (a, b) itself, which takes the place of the up-left corner.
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

const walkHex: Hex = {q: 0, r: 0};

// the last hexagon visited by walkHexes
let walkLastQ = NaN;
let walkLastR = NaN;

/**
 * Visits each hexagon that contains a point of the segment from a to b (in absolute pixels), for hexagons of the
 * given size, in order along the segment: the same hexagons as `hexAt` gives for the points of the segment.
 * Consecutive visits are of different hexagons, but a segment along the edges of hexagons can come back to one.
 */
export function walkHexes(
    ax: number, ay: number, bx: number, by: number, size: number, visit: (q: number, r: number) => void
): void {
    // Like the walk through square cells (Amanatides–Woo), but through the triangles of hexAt, crossing the lines of
    // three families instead of two. a, b, c are linear along the segment, and a + b + c = 0 everywhere.
    const pax = ax / size * (SQRT3 / 3);
    const pay = ay / size;
    const pbx = bx / size * (SQRT3 / 3);
    const pby = by / size;
    const a0 = pax - pay;
    const b0 = pax + pay;
    const c0 = -2 * pax;
    const da = pbx - pby - a0;
    const db = pbx + pby - b0;
    const dc = -2 * pbx - c0;

    // the floors of a, b, c: the triangle the walk is in
    let fa = Math.floor(a0);
    let fb = Math.floor(b0);
    let fc = Math.floor(c0);

    walkLastQ = NaN;
    walkLastR = NaN;
    // A triangle is half-open: a triangle that points up-left (sum of the floors -1) is bounded by the lines of the
    // floors themselves, so it can be left only along an axis whose value falls; one that points down-right (sum -2)
    // by the lines of the floors + 1, left along a rising axis. Where two of these lines cross (a corner of the
    // triangle), the third crosses as well: the point itself has the three values as floors (sum 0), a triangle of
    // its own for hexOfTriangle. Leaving a corner, each falling axis is one below it.
    visitTriangle(fa, fb, fc, visit);
    if (fa + fb + fc === 0) {
        if (da < 0) fa--;
        if (db < 0) fb--;
        if (dc < 0) fc--;
        visitTriangle(fa, fb, fc, visit);
    }

    for (;;) {
        const sum = fa + fb + fc;
        if (sum !== -1 && sum !== -2) break; // a segment of length 0, from a corner
        const up = sum === -1;

        // the parameter (0..1 along the segment) at which each axis leaves the triangle, if it can
        const ta = (up ? da < 0 : da > 0) ? ((up ? fa : fa + 1) - a0) / da : Infinity;
        const tb = (up ? db < 0 : db > 0) ? ((up ? fb : fb + 1) - b0) / db : Infinity;
        const tc = (up ? dc < 0 : dc > 0) ? ((up ? fc : fc + 1) - c0) / dc : Infinity;
        const t = Math.min(ta, tb, tc);
        // the end point is visited by hexAt below; until then the walk stays in the triangle
        if (!(t < 1)) break;

        // the axes whose lines the walk meets at t: also an axis that doesn't change along the segment, if the
        // segment runs along one of its lines (an edge of a triangle that points up-left)
        const hitA = ta === t || (up && da === 0 && a0 === fa);
        const hitB = tb === t || (up && db === 0 && b0 === fb);
        const hitC = tc === t || (up && dc === 0 && c0 === fc);

        const step = up ? -1 : 1;
        if ((hitA ? 1 : 0) + (hitB ? 1 : 0) + (hitC ? 1 : 0) > 1) {
            // through a corner: the two axes that meet there take their values there, and so does the third
            if (hitA && hitB) {
                if (!up) {
                    fa++;
                    fb++;
                } else {
                    fc++;
                }
            } else if (hitA) {
                if (!up) {
                    fa++;
                    fc++;
                } else {
                    fb++;
                }
            } else if (!up) {
                fb++;
                fc++;
            } else {
                fa++;
            }
            visitTriangle(fa, fb, fc, visit);
            if (da < 0) fa--;
            if (db < 0) fb--;
            if (dc < 0) fc--;
        } else if (hitA) {
            fa += step;
        } else if (hitB) {
            fb += step;
        } else {
            fc += step;
        }
        visitTriangle(fa, fb, fc, visit);
    }

    const end = hexAt(bx, by, size, walkHex);
    if (end.q !== walkLastQ || end.r !== walkLastR) visit(end.q, end.r);
}

/** Visits the hexagon of the triangle with the floors a, b, c, unless it was the last one visited. */
function visitTriangle(a: number, b: number, c: number, visit: (q: number, r: number) => void): void {
    const hex = hexOfTriangle(a, b, a + b + c > -2, walkHex);
    if (hex.q !== walkLastQ || hex.r !== walkLastR) {
        walkLastQ = hex.q;
        walkLastR = hex.r;
        visit(hex.q, hex.r);
    }
}
