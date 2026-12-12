import {afterAll, beforeAll, describe, expect, inject, it} from 'vitest';
import type * as Leaflet from 'leaflet';
import type {PathHeatLayer} from '../src/index.js';

// what a page gets from Leaflet's global script plus the plugin's global build
type GlobalL = typeof Leaflet & {
    Map?: typeof Leaflet.LeafletMap;
    PathHeatLayer?: typeof PathHeatLayer;
    pathHeatLayer?: unknown;
};

const runScript = (code: string) => {
    const script = document.createElement('script');
    script.textContent = code;
    document.head.append(script);
    script.remove();
};

let L: GlobalL;
let container: HTMLDivElement;

beforeAll(() => {
    runScript(inject('leafletGlobal')[inject('leafletVersion')]);
    runScript(inject('globalBuild'));
    L = (window as unknown as {L: GlobalL}).L;
    container = document.createElement('div');
    container.style.cssText = 'width: 400px; height: 300px';
    document.body.append(container);
});

afterAll(() => {
    container.remove();
});

describe('global build', () => {
    it('runs with the global Leaflet script of the test project', () => {
        expect(L.version.startsWith(inject('leafletVersion'))).toBe(true);
    });

    it('sets L.PathHeatLayer and no factory function', () => {
        expect(typeof L.PathHeatLayer).toBe('function');
        expect(L.pathHeatLayer).toBeUndefined();
    });

    it('draws a path on a map made from the global L', () => {
        const LeafletMap = L.LeafletMap ?? L.Map!;
        const map = new LeafletMap(container).setView([50, 30], 10);
        const at = (x: number, y: number): [number, number] => {
            const {lat, lng} = map.containerPointToLatLng([x, y]);
            return [lat, lng];
        };
        const layer = new L.PathHeatLayer!([[at(50, 150), at(350, 150)]]).addTo(map);
        expect(layer).toBeInstanceOf(L.Layer);

        const canvas = map.getPane('overlayPane')!.querySelector('canvas')!;
        expect(canvas.getContext('2d')!.getImageData(200, 150, 1, 1).data[3]).toBeGreaterThan(0);
        map.remove();
    });
});
