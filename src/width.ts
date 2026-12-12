import {Point, type LatLng} from 'leaflet';
import type {GridPaths} from './grid.js';

/** The part of a CRS used to measure widths; any Leaflet CRS has it. */
export interface DistanceCRS {
    pointToLatLng(point: Point, zoom: number): LatLng;
    distance(latlng1: LatLng, latlng2: LatLng): number;
}

/** The length (in zoom-0 pixels) of the step across a segment that is measured. Short, so that it is local. */
const STEP = 1e-3;

/**
 * For each point, the zoom-0 pixels per meter across the segment that starts there (to the next point of its path),
 * measured through the CRS, so that it follows the projection's scale (e.g. Mercator's 1 / cos(latitude)) without
 * a formula for one projection. For the last point of a path, the segment before it is used; for a path of one point
 * (not drawn, but measured so that the array has no gaps), the scale along the y axis. The result is the `widthScale`
 * of `computeGrid`, for a width in meters (in map units for `CRS.Simple`, whose distance is in those).
 *
 * Only the points of paths from `fromPath` on are measured, into `out` if it is long enough, so that added paths can
 * be measured alone.
 */
export function pixelsPerMeter(
    crs: DistanceCRS, paths: GridPaths, out?: Float32Array, fromPath = 0
): Float32Array {
    const {coords, offsets} = paths;
    const pointCount = offsets[paths.pathCount];

    let result = out ?? new Float32Array(pointCount);
    if (result.length < pointCount) {
        result = new Float32Array(pointCount);
        if (out) result.set(out.subarray(0, offsets[fromPath]));
    }

    for (let i = fromPath; i < paths.pathCount; i++) {
        const start = offsets[i];
        const end = offsets[i + 1];

        for (let j = start; j < end; j++) {
            // the segment from a to b; its middle and the unit normal n
            const a = j + 1 < end ? j : Math.max(start, j - 1);
            const b = Math.min(a + 1, end - 1);
            const ax = coords[2 * a], ay = coords[2 * a + 1];
            const dx = coords[2 * b] - ax, dy = coords[2 * b + 1] - ay;
            const length = Math.hypot(dx, dy);
            const nx = length ? -dy / length : 0;
            const ny = length ? dx / length : 1;
            const mx = ax + dx / 2, my = ay + dy / 2;

            const p = crs.pointToLatLng(new Point(mx - nx * STEP / 2, my - ny * STEP / 2), 0);
            const q = crs.pointToLatLng(new Point(mx + nx * STEP / 2, my + ny * STEP / 2), 0);
            result[j] = STEP / crs.distance(p, q);
        }
    }
    return result;
}
