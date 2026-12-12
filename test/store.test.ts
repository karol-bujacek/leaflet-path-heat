import {describe, expect, it, vi} from 'vitest';
import * as L from 'leaflet';
import {PathStore, type HeatPath, type PathLatLng} from '../src/store.js';

// Leaflet 2.0 exports EPSG3857, 1.9 has it in CRS
const EPSG3857: typeof L.CRS = (L as {EPSG3857?: typeof L.CRS}).EPSG3857 ??
    (L.CRS as unknown as {EPSG3857: typeof L.CRS}).EPSG3857;

function latLngOf(latlng: PathLatLng): [number, number] {
    return Array.isArray(latlng) ? [latlng[0], latlng[1]] : [latlng.lat, latlng.lng];
}

// a simple linear projection that is easy to check: x = 2 * lng, y = -3 * lat
const project = vi.fn((latlng: PathLatLng) => {
    const [lat, lng] = latLngOf(latlng);
    return {x: 2 * lng, y: -3 * lat};
});

function projected(store: PathStore) {
    const paths = [];
    for (let i = 0; i < store.pathCount; i++) {
        const points = [];
        for (let j = store.offsets[i]; j < store.offsets[i + 1]; j++) {
            points.push([store.coords[2 * j], store.coords[2 * j + 1]]);
        }
        paths.push({points, weight: store.weights[i]});
    }
    return paths;
}

describe('PathStore', () => {
    it('projects points in all forms a Polyline accepts', () => {
        const store = new PathStore([[[1, 10], {lat: 2, lng: 20}, new L.LatLng(3, 30), [4, 40, 500]]]);
        store.update(project);

        expect(store.coords).toBeInstanceOf(Float64Array);
        expect(store.pathCount).toBe(1);
        expect(store.pointCount).toBe(4);
        expect(projected(store)).toEqual([{points: [[20, -3], [40, -6], [60, -9], [80, -12]], weight: 1}]);
    });

    it('keeps where each path starts', () => {
        const store = new PathStore([[[0, 0], [0, 1]], [], [[1, 0]], [[2, 0], [2, 1], [2, 2]]]);
        store.update(project);

        expect(store.offsets).toBeInstanceOf(Uint32Array);
        expect(Array.from(store.offsets.subarray(0, store.pathCount + 1))).toEqual([0, 2, 2, 3, 6]);
        expect(store.pointCount).toBe(6);
    });

    it('reads the weight of a path, 1 by default', () => {
        const store = new PathStore([
            [[0, 0]],
            {latlngs: [[1, 1]]},
            {latlngs: [[2, 2]], weight: 2.5},
            {latlngs: [[3, 3]], weight: 0},
            [[4, 4, 7]] // alt is not a weight
        ]);
        store.update(project);

        expect(store.weights).toBeInstanceOf(Float32Array);
        expect(Array.from(store.weights.subarray(0, store.pathCount))).toEqual([1, 1, 2.5, 0, 1]);
        expect(projected(store)[2]).toEqual({points: [[4, -6]], weight: 2.5});
    });

    describe('invalid weights', () => {
        const invalid = [NaN, -1, Infinity, -Infinity, '2'];

        it('are rejected when the paths are given', () => {
            for (const weight of invalid) {
                const path = {latlngs: [[0, 0]], weight} as HeatPath;
                const message = `Invalid path weight: ${String(weight)}`;
                expect(() => new PathStore([[[1, 1]], path])).toThrow(message);
                expect(() => new PathStore().setPaths([path])).toThrow(message);
                expect(() => new PathStore().add(path)).toThrow(message);
            }
        });

        it('leave the store unchanged when rejected', () => {
            const store = new PathStore([[[1, 1]]]);
            expect(() => store.add({latlngs: [[2, 2]], weight: NaN})).toThrow();
            expect(() => store.setPaths([{latlngs: [[2, 2]], weight: -1}])).toThrow();
            expect(store.paths).toEqual([[[1, 1]]]);
        });

        it('are rejected on projection when changed in place', () => {
            const path = {latlngs: [[1, 1]] as PathLatLng[], weight: 2};
            const store = new PathStore([path]);
            path.weight = NaN;
            expect(() => store.update(project)).toThrow('Invalid path weight: NaN');
        });
    });

    it('is empty without paths', () => {
        const store = new PathStore();
        store.update(project);

        expect(store.pathCount).toBe(0);
        expect(store.pointCount).toBe(0);
        expect(store.getBounds().isValid()).toBe(false);
    });

    describe('adding', () => {
        it('projects only the added paths', () => {
            const store = new PathStore([[[1, 1], [2, 2]]]);
            store.update(project);
            project.mockClear();

            store.add({latlngs: [[3, 3], [4, 4], [5, 5]], weight: 2});
            store.add([[6, 6]]);
            store.update(project);

            expect(project).toHaveBeenCalledTimes(4);
            expect(projected(store)).toEqual([
                {points: [[2, -3], [4, -6]], weight: 1},
                {points: [[6, -9], [8, -12], [10, -15]], weight: 2},
                {points: [[12, -18]], weight: 1}
            ]);
        });

        it('does nothing when no path was added', () => {
            const store = new PathStore([[[1, 1]]]);
            store.update(project);
            project.mockClear();

            store.update(project);
            expect(project).not.toHaveBeenCalled();
        });

        it('pushes to the given paths array', () => {
            const paths: HeatPath[] = [];
            const store = new PathStore(paths);
            store.add([[1, 1]]);
            expect(paths).toEqual([[[1, 1]]]);
        });

        it('grows the arrays by half, so that adding one by one does not copy all each time', () => {
            const store = new PathStore();
            const coordArrays = new Set<Float64Array>();
            const n = 1000;

            for (let i = 0; i < n; i++) {
                store.add([[i, i], [i, i + 1]]);
                store.update(project);
                coordArrays.add(store.coords);
            }

            expect(coordArrays.size).toBeLessThan(25);
            expect(store.pathCount).toBe(n);
            expect(store.pointCount).toBe(2 * n);
            expect(projected(store)[n - 1]).toEqual({points: [[2 * (n - 1), -3 * (n - 1)], [2 * n, -3 * (n - 1)]], weight: 1});
            expect(Array.from(store.offsets.subarray(0, 4))).toEqual([0, 2, 4, 6]);
        });
    });

    describe('re-projection', () => {
        it('projects all paths again after invalidate', () => {
            const store = new PathStore([[[1, 1]], [[2, 2]]]);
            store.update(project);

            store.invalidate();
            store.update(latlng => ({x: latLngOf(latlng)[1], y: latLngOf(latlng)[0]})); // e.g. another CRS
            expect(projected(store)).toEqual([{points: [[1, 1]], weight: 1}, {points: [[2, 2]], weight: 1}]);
        });

        it('reads points changed in place after invalidate', () => {
            const path: PathLatLng[] = [[1, 1]];
            const store = new PathStore([path]);
            store.update(project);

            path.push([2, 2]);
            store.invalidate();
            store.update(project);
            expect(projected(store)).toEqual([{points: [[2, -3], [4, -6]], weight: 1}]);
        });

        it('projects all paths after setPaths', () => {
            const store = new PathStore([[[1, 1], [2, 2], [3, 3]], [[4, 4]]]);
            store.update(project);

            store.setPaths([{latlngs: [[5, 5]], weight: 3}]);
            store.update(project);
            expect(projected(store)).toEqual([{points: [[10, -15]], weight: 3}]);
            expect(store.pointCount).toBe(1);

            store.setPaths([]);
            store.update(project);
            expect(store.pathCount).toBe(0);
            expect(store.pointCount).toBe(0);
        });

        it('projects all paths when some were removed from the array', () => {
            const paths: HeatPath[] = [[[1, 1]], [[2, 2]], [[3, 3]]];
            const store = new PathStore(paths);
            store.update(project);

            paths.splice(0, 2);
            store.update(project);
            expect(projected(store)).toEqual([{points: [[6, -9]], weight: 1}]);
        });

        it('sizes the arrays exactly, shrinking them when less than half is used', () => {
            const big = Array.from({length: 100}, (_, i): HeatPath => [[i, i]]);
            const store = new PathStore(big);
            store.update(project);
            expect(store.coords.length).toBe(200);

            store.setPaths(big.slice(0, 10));
            store.update(project);
            expect(store.coords.length).toBe(20);
            expect(store.offsets.length).toBe(11);
            expect(store.weights.length).toBe(10);
        });

        it('projects with a map CRS', () => {
            const store = new PathStore([[[0, 0], [0, 180]]]);
            store.update(latlng => EPSG3857.latLngToPoint(new L.LatLng(...latLngOf(latlng)), 0));
            expect(projected(store)[0].points).toEqual([[128, 128], [256, 128]]);
        });
    });

    describe('getBounds', () => {
        it('covers all points of all paths, also the ones not projected yet', () => {
            const store = new PathStore([[[1, 10], {lat: -2, lng: 20}], {latlngs: [new L.LatLng(5, -30)], weight: 2}]);
            store.update(project);
            store.add([[0, 40, 1000]]);

            const bounds = store.getBounds();
            expect(bounds).toBeInstanceOf(L.LatLngBounds);
            expect(bounds.getSouthWest()).toEqual(new L.LatLng(-2, -30));
            expect(bounds.getNorthEast()).toEqual(new L.LatLng(5, 40));
        });

        it('is not valid when the paths have no points', () => {
            expect(new PathStore([[], {latlngs: []}]).getBounds().isValid()).toBe(false);
        });
    });
});
