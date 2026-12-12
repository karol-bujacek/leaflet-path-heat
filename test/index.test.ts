import {afterEach, beforeEach, describe, expect, inject, it} from 'vitest';
import * as L from 'leaflet';
import {PathHeatLayer} from '../src/index.js';
import 'leaflet/dist/leaflet.css';

// Leaflet 2.0 names the map class LeafletMap, 1.9 names it Map
const LeafletMap: typeof L.LeafletMap = (L as {LeafletMap?: typeof L.LeafletMap}).LeafletMap ??
    (L as unknown as {Map: typeof L.LeafletMap}).Map;

let container: HTMLDivElement;
let map: L.LeafletMap;

beforeEach(() => {
    container = document.createElement('div');
    container.style.cssText = 'width: 400px; height: 300px';
    document.body.append(container);
    map = new LeafletMap(container).setView([50, 30], 10);
});

afterEach(() => {
    map.remove();
    container.remove();
});

describe('PathHeatLayer', () => {
    it('runs on the Leaflet version of the test project', () => {
        expect(L.version.startsWith(inject('leafletVersion'))).toBe(true);
    });

    it('is a Leaflet layer that can be added to a map and removed', () => {
        const layer = new PathHeatLayer().addTo(map);
        expect(layer).toBeInstanceOf(L.Layer);
        expect(map.hasLayer(layer)).toBe(true);
        layer.remove();
        expect(map.hasLayer(layer)).toBe(false);
    });

    it('draws paths on a decorative canvas over the view, in both styles', async () => {
        const at = (x: number, y: number): [number, number] => {
            const {lat, lng} = map.containerPointToLatLng([x, y]);
            return [lat, lng];
        };
        const layer = new PathHeatLayer([[at(50, 150), at(350, 150)]]).addTo(map);
        const canvas = map.getPane('overlayPane')!.querySelector('canvas')!;
        expect(canvas.getAttribute('aria-hidden')).toBe('true');
        expect([canvas.width, canvas.height]).toEqual([400, 300]);

        const alpha = (x: number, y: number) => canvas.getContext('2d')!.getImageData(x, y, 1, 1).data[3];
        expect(alpha(200, 150)).toBeGreaterThan(0);
        expect(alpha(200, 50)).toBe(0);

        layer.setOptions({style: 'pixel', styleOptions: {cellSize: 10}}).addLatLngs([at(200, 20), at(200, 280)]);
        await new Promise(requestAnimationFrame);
        expect(alpha(200, 50)).toBeGreaterThan(0);
        expect(layer.getBounds().contains(at(200, 20))).toBe(true);
    });
});
