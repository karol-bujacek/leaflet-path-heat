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
});
