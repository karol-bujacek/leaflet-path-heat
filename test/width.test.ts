import {describe, expect, it} from 'vitest';
import * as L from 'leaflet';
import {computeGrid, type GridPaths} from '../src/grid.js';
import {pixelsPerMeter, type DistanceCRS} from '../src/width.js';

type TestCRS = DistanceCRS & {latLngToPoint(latlng: L.LatLngExpression, zoom: number): L.Point};

// Leaflet 2.0 exports the CRSs, 1.9 has them in CRS
const crsList = L as unknown as Record<string, TestCRS | undefined>;
const crsNamespace = L.CRS as unknown as Record<string, TestCRS>;
const EPSG3857 = crsList.EPSG3857 ?? crsNamespace.EPSG3857;
const EPSG4326 = crsList.EPSG4326 ?? crsNamespace.EPSG4326;
const Simple = crsList.SimpleCRS ?? crsNamespace.Simple;

/** Leaflet's Earth radius, used by its distance. */
const R = 6371000;

function project(crs: TestCRS, paths: [number, number][][]): GridPaths {
    const coords: number[] = [];
    const offsets = [0];
    for (const path of paths) {
        for (const latlng of path) {
            const p = crs.latLngToPoint(new L.LatLng(latlng[0], latlng[1]), 0);
            coords.push(p.x, p.y);
        }
        offsets.push(coords.length / 2);
    }
    return {
        coords: new Float64Array(coords),
        offsets: new Uint32Array(offsets),
        weights: new Float32Array(paths.length).fill(1),
        pathCount: paths.length
    };
}

describe('pixelsPerMeter', () => {
    it('follows the Mercator scale on EPSG:3857', () => {
        const equator = 256 / (2 * Math.PI * R);
        const scales = pixelsPerMeter(EPSG3857, project(EPSG3857, [
            [[0, 10], [0, 10.001]], // east, at the equator
            [[60, 10], [60, 10.001]], // east, at 60°
            [[60, 10], [60.001, 10]] // north, at 60°: the same, Mercator is conformal
        ]));

        // measured in the middle of the segment
        expect(scales[0] / equator).toBeCloseTo(1, 5);
        expect(scales[2] / equator).toBeCloseTo(2, 5);
        expect(scales[4] / equator).toBeCloseTo(1 / Math.cos(60.0005 * Math.PI / 180), 5);
        // the last point of a path takes the segment before it
        expect(scales[1]).toBe(scales[0]);
        expect(scales[5]).toBe(scales[4]);
    });

    it('measures across the segment on EPSG:4326', () => {
        // a degree is 256 / 180 pixels at zoom 0 along both axes
        const meridian = 256 / (Math.PI * R);
        const scales = pixelsPerMeter(EPSG4326, project(EPSG4326, [
            [[0, 10], [0, 10.001]], // east: the width goes north, along a meridian
            [[60, 10], [60, 10.001]], // the same at 60°
            [[60, 10], [60.001, 10]] // north at 60°: the width goes east, where a degree is half as long
        ]));

        expect(scales[0] / meridian).toBeCloseTo(1, 5);
        expect(scales[2] / meridian).toBeCloseTo(1, 5);
        expect(scales[4] / meridian).toBeCloseTo(1 / Math.cos(60.0005 * Math.PI / 180), 5);
    });

    it('uses map units on CRS.Simple', () => {
        const scales = pixelsPerMeter(Simple, project(Simple, [[[0, 0], [30, 40]], [[100, 100], [100, 200]]]));
        expect(Array.from(scales, s => Math.round(s * 1e6) / 1e6)).toEqual([1, 1, 1, 1]);
    });

    it('measures a path of one point along the y axis', () => {
        const scales = pixelsPerMeter(EPSG4326, project(EPSG4326, [[[60, 10]]]));
        expect(scales[0] / (256 / (Math.PI * R))).toBeCloseTo(1, 5);
    });

    it('measures only the paths from fromPath, keeping the others', () => {
        const first = [[[0, 0], [10, 10]], [[20, 0], [30, 5], [40, 0]]] as [number, number][][];
        const added = [...first, [[50, 0], [60, 0]], [[70, 0]]] as [number, number][][];
        const all = pixelsPerMeter(EPSG3857, project(EPSG3857, added));

        // grown: the measured points are copied
        const out = pixelsPerMeter(EPSG3857, project(EPSG3857, first));
        const grown = pixelsPerMeter(EPSG3857, project(EPSG3857, added), out, 2);
        expect(Array.from(grown)).toEqual(Array.from(all));

        // long enough: filled in place
        const big = new Float32Array(20);
        big.set(out);
        expect(pixelsPerMeter(EPSG3857, project(EPSG3857, added), big, 2)).toBe(big);
        expect(Array.from(big.subarray(0, all.length))).toEqual(Array.from(all));
    });
});

describe('widths in meters in the grid', () => {
    for (const [name, crs, zoom] of [['EPSG:3857', EPSG3857, 18], ['EPSG:4326', EPSG4326, 17], ['CRS.Simple', Simple, 2]] as const) {
        it(`draws a width in meters as pixels at the zoom on ${name}`, () => {
            // an east-going path about 190 to 200 px long: the width is measured north, so a meter is this many pixels at the zoom
            const center: [number, number] = crs === Simple ? [10, 10] : [48.15, 17.1];
            const paths = project(crs, [[center, [center[0], center[1] + (crs === Simple ? 50 : 0.001)]]]);
            const widthScale = pixelsPerMeter(crs, paths);
            const scale = 2 ** zoom;
            const pixelsPerUnit = widthScale[0] * scale;

            const x = paths.coords[0] * scale;
            const y = paths.coords[1] * scale;
            const view = {origin: {x: x - 50, y: y - 50}, size: {x: 300, y: 100}, scale};
            const meters = computeGrid(paths, view, {cellSize: 1, width: 20 / pixelsPerUnit, widthScale});
            const pixels = computeGrid(paths, view, {cellSize: 1, width: 20});

            // the same cells as a width of 20 pixels, up to rounding at the edges
            let differ = 0, count = 0;
            for (let i = 0; i < pixels.data.length; i++) {
                if (meters.data[i] !== pixels.data[i]) differ++;
                if (pixels.data[i]) count++;
            }
            expect(count).toBeGreaterThan(20 * 50);
            expect(differ).toBeLessThan(count * 0.02);
        });
    }

    it('draws a path wider in pixels towards the poles on EPSG:3857', () => {
        const rowsOf = (lat: number): number => {
            const paths = project(EPSG3857, [[[lat, 10], [lat, 10.0001]]]);
            const scale = 2 ** 18;
            const y = paths.coords[1] * scale;
            const view = {origin: {x: paths.coords[0] * scale - 50, y: y - 50}, size: {x: 100, y: 100}, scale};
            const g = computeGrid(paths, view, {cellSize: 1, width: 10, widthScale: pixelsPerMeter(EPSG3857, paths)});
            let rows = 0;
            for (let row = 0; row < g.rows; row++) {
                if (g.data.subarray(row * g.cols, (row + 1) * g.cols).some(v => v > 0)) rows++;
            }
            return rows;
        };

        // 10 m at zoom 18: about 16.8 px at the equator, twice that at 60°
        expect(rowsOf(0)).toBeGreaterThanOrEqual(16);
        expect(rowsOf(0)).toBeLessThanOrEqual(18);
        expect(rowsOf(60) / rowsOf(0)).toBeCloseTo(2, 0);
    });
});
