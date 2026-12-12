// The projection with its growth strategy is inherited from Leaflet.heat (https://github.com/Leaflet/Leaflet.heat),
// (c) Volodymyr Agafonkin, BSD-2-Clause.

import {LatLngBounds, type LatLng, type LatLngLiteral, type LatLngTuple} from 'leaflet';

/** A point of a path, in any form a `Polyline` accepts. */
export type PathLatLng = LatLng | LatLngLiteral | LatLngTuple;

/**
 * A path: its points, or an object with the points and a weight. A path counts as `weight` (1 if not set) in each
 * cell it crosses. The weight must be a finite number >= 0.
 *
 * The weight is not read from the points' `alt`, since that is usually the elevation (e.g. in GPX tracks).
 */
export type HeatPath = PathLatLng[] | {latlngs: PathLatLng[]; weight?: number};

/** Projects a point to pixels at zoom 0, e.g. `(latlng) => map.project(latlng, 0)`. */
export type ProjectFunction = (latlng: PathLatLng) => {x: number; y: number};

/** The points of a path. */
export function pathLatLngs(path: HeatPath): PathLatLng[] {
    return Array.isArray(path) ? path : path.latlngs;
}

/** The weight of a path, 1 if not set. Throws if it is not a finite number >= 0. */
export function pathWeight(path: HeatPath): number {
    const weight: unknown = Array.isArray(path) ? 1 : path.weight ?? 1;
    if (typeof weight !== 'number' || !(weight >= 0) || weight === Infinity) {
        throw new Error(`Invalid path weight: ${String(weight)}`);
    }
    return weight;
}

function checkWeights(paths: HeatPath[]): void {
    for (const path of paths) pathWeight(path);
}

interface NumberArray {
    readonly length: number;
    set(array: ArrayLike<number>): void;
    subarray(begin: number, end: number): ArrayLike<number>;
}

/**
 * Returns an array of at least `needed` items, with the first `kept` items of `array`. When adding, it grows by half,
 * so that adding paths one by one doesn't copy all of them each time; otherwise it is sized exactly, and shrunk when
 * it is less than half used.
 */
function fit<T extends NumberArray>(
    array: T, needed: number, kept: number, adding: boolean, ArrayType: new (length: number) => T
): T {
    if (needed <= array.length && (adding || needed >= array.length / 2)) return array;

    const result = new ArrayType(adding ? Math.max(needed, Math.ceil(array.length * 1.5)) : needed);
    result.set(array.subarray(0, kept));
    return result;
}

/**
 * The paths, projected once at zoom 0 into flat typed arrays, so that redraws only scale them (CRS transformations
 * are linear in scale). Has no DOM and no map: the projection is passed to `update`.
 *
 * The paths array is kept, not copied, and `add` pushes to it, like `Polyline` does. Paths past `pathCount` are
 * projected on the next `update`, and all of them after `invalidate()` (call it when points were changed in place or
 * the CRS changed).
 */
export class PathStore {
    paths: HeatPath[];

    /** Projected points as x, y pairs; the first `2 * pointCount` items are valid. */
    coords = new Float64Array(0);
    /**
     * Where each path starts in the points: path `i` is the points `offsets[i]` to `offsets[i + 1]` (exclusive);
     * the first `pathCount + 1` items are valid.
     */
    offsets = new Uint32Array(1);
    /** The weight of each path; the first `pathCount` items are valid. */
    weights = new Float32Array(0);
    /** The number of projected paths. */
    pathCount = 0;

    constructor(paths: HeatPath[] = []) {
        checkWeights(paths);
        this.paths = paths;
    }

    /** The number of projected points. */
    get pointCount(): number {
        return this.offsets[this.pathCount];
    }

    /** Replaces the paths; all of them are projected on the next `update`. Throws on an invalid weight. */
    setPaths(paths: HeatPath[]): void {
        checkWeights(paths);
        this.paths = paths;
        this.pathCount = 0;
    }

    /** Adds a path; it is projected on the next `update`. Throws on an invalid weight. */
    add(path: HeatPath): void {
        pathWeight(path);
        this.paths.push(path);
    }

    /** Makes the next `update` project all paths again. */
    invalidate(): void {
        this.pathCount = 0;
    }

    /** Projects the paths that are not projected yet. Throws on an invalid weight (e.g. one changed in place). */
    update(project: ProjectFunction): void {
        const paths = this.paths;
        const n = paths.length;

        if (n < this.pathCount) this.pathCount = 0;
        const start = this.pathCount;
        if (n === start) return;

        const firstPoint = this.offsets[start];
        let pointCount = firstPoint;
        for (let i = start; i < n; i++) pointCount += pathLatLngs(paths[i]).length;

        const adding = start > 0;
        const coords = this.coords = fit(this.coords, 2 * pointCount, 2 * firstPoint, adding, Float64Array);
        const offsets = this.offsets = fit(this.offsets, n + 1, start + 1, adding, Uint32Array);
        const weights = this.weights = fit(this.weights, n, start, adding, Float32Array);

        let k = 2 * firstPoint;
        for (let i = start; i < n; i++) {
            const path = paths[i];
            for (const latlng of pathLatLngs(path)) {
                const p = project(latlng);
                coords[k++] = p.x;
                coords[k++] = p.y;
            }
            offsets[i + 1] = k / 2;
            weights[i] = pathWeight(path);
        }
        this.pathCount = n;
    }

    /** Bounds of all points of all paths (also the ones not projected yet); not valid if there are none. */
    getBounds(): LatLngBounds {
        let south = Infinity, west = Infinity, north = -Infinity, east = -Infinity;

        for (const path of this.paths) {
            for (const latlng of pathLatLngs(path)) {
                const lat = Array.isArray(latlng) ? latlng[0] : latlng.lat;
                const lng = Array.isArray(latlng) ? latlng[1] : latlng.lng;
                if (lat < south) south = lat;
                if (lat > north) north = lat;
                if (lng < west) west = lng;
                if (lng > east) east = lng;
            }
        }

        return south <= north ? new LatLngBounds([south, west], [north, east]) : new LatLngBounds();
    }
}
