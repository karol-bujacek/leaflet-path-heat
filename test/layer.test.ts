import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as L from 'leaflet';
import {PathHeatLayer} from '../src/index.js';
import 'leaflet/dist/leaflet.css';

// Leaflet 2.0 names the map class LeafletMap, 1.9 names it Map
const LeafletMap: typeof L.LeafletMap = (L as {LeafletMap?: typeof L.LeafletMap}).LeafletMap ??
    (L as unknown as {Map: typeof L.LeafletMap}).Map;
// Leaflet 2.0 exports the CRSs, 1.9 has them in L.CRS
const EPSG4326 = (L as unknown as {EPSG4326?: typeof L.CRS}).EPSG4326 ??
    (L.CRS as unknown as {EPSG4326: typeof L.CRS}).EPSG4326;

type LatLngTuple = [number, number];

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
    vi.restoreAllMocks();
});

const frame = () => new Promise(requestAnimationFrame);
const once = (type: string) => new Promise((resolve) => {
    map.once(type, resolve);
});

// the location at a container point of the map's current view
function at(x: number, y: number): LatLngTuple {
    const {lat, lng} = map.containerPointToLatLng([x, y]);
    return [lat, lng];
}

// a horizontal path across the whole view at container row y
const row = (y: number): LatLngTuple[] => [at(-50, y), at(450, y)];

function getCanvas(): HTMLCanvasElement | null {
    return map.getPane('overlayPane')!.querySelector('canvas.leaflet-path-heat-layer');
}

// alpha of a canvas pixel; the canvas covers the view, so its pixels are container points after each moveend
function alpha(x: number, y: number): number {
    return getCanvas()!.getContext('2d')!.getImageData(x, y, 1, 1).data[3];
}

// alpha down the column x, from row y0 to y1 (both included)
function column(x: number, y0: number, y1: number): number[] {
    const data = getCanvas()!.getContext('2d')!.getImageData(x, y0, 1, y1 - y0 + 1).data;
    return Array.from({length: y1 - y0 + 1}, (_, i) => data[i * 4 + 3]);
}

// offset and scale of a transform set by DomUtil.setTransform / setPosition
function parseTransform(transform: string): {x: number; y: number; scale: number} {
    const match = /translate3d\((-?[\d.e]+)px,\s*(-?[\d.e]+)px,\s*0(?:px)?\)(?: scale\(([\d.e]+)\))?/
        .exec(transform);
    if (!match) throw new Error(`Unexpected transform: ${transform}`);
    return {x: Number(match[1]), y: Number(match[2]), scale: match[3] ? Number(match[3]) : 1};
}

describe('adding and removing', () => {
    it('adds one canvas to the overlay pane and removes it with the layer', () => {
        const layer = new PathHeatLayer([row(150)]).addTo(map);
        expect(map.getPane('overlayPane')!.querySelectorAll('canvas')).toHaveLength(1);
        expect(alpha(200, 150)).toBeGreaterThan(0);

        map.removeLayer(layer);
        expect(getCanvas()).toBeNull();
    });

    it('draws nothing without paths', () => {
        new PathHeatLayer().addTo(map);
        expect(column(200, 0, 299).every(a => a === 0)).toBe(true);
    });

    it('draws data changed while off the map when added again, on the same canvas', () => {
        const layer = new PathHeatLayer([row(100)]).addTo(map);
        const canvas = getCanvas();
        layer.remove();

        const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
        layer.setLatLngs([row(200)]).setOptions({width: 4});
        expect(requestFrame).not.toHaveBeenCalled();

        layer.addTo(map);
        expect(getCanvas()).toBe(canvas);
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 200)).toBeGreaterThan(0);
    });

    it('drops a pending redraw when removed', async () => {
        const layer = new PathHeatLayer([row(100)]).addTo(map);
        layer.setLatLngs([row(200)]);
        layer.remove();
        // the redraw would throw without a map
        await frame();
        await frame();

        layer.addTo(map);
        expect(alpha(200, 200)).toBeGreaterThan(0);
    });

    it('can be moved to another map, also one with a different CRS', () => {
        const otherContainer = document.createElement('div');
        otherContainer.style.cssText = 'width: 300px; height: 300px';
        document.body.append(otherContainer);
        const other = new LeafletMap(otherContainer, {crs: EPSG4326}).setView(map.getCenter(), 10);

        try {
            const path = row(50);
            const layer = new PathHeatLayer([path]).addTo(map);
            layer.remove();
            layer.addTo(other);
            expect(getCanvas()).toBeNull();

            const canvas = other.getPane('overlayPane')!.querySelector('canvas')!;
            expect([canvas.width, canvas.height]).toEqual([300, 300]);
            const y = Math.round(other.latLngToContainerPoint(path[0]).y);
            // the path is drawn where the other CRS puts it, not where the first map projected it
            expect(Math.abs(y - 50)).toBeGreaterThan(20);
            const column = canvas.getContext('2d')!.getImageData(150, 0, 1, 300).data;
            expect(column[y * 4 + 3]).toBeGreaterThan(0);
            expect(column[50 * 4 + 3]).toBe(0);
        } finally {
            other.remove();
            otherContainer.remove();
        }
    });
});

describe('changing the paths', () => {
    it('setLatLngs replaces the paths on the next frame', async () => {
        const layer = new PathHeatLayer([row(100)]).addTo(map);
        expect(layer.setLatLngs([row(200)])).toBe(layer);
        expect(alpha(200, 100)).toBeGreaterThan(0);

        await frame();
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 200)).toBeGreaterThan(0);
        expect(layer.getBounds().contains(at(200, 200))).toBe(true);
        expect(layer.getBounds().contains(at(200, 100))).toBe(false);
    });

    it('addLatLngs adds a path to the array the layer was given', async () => {
        const paths = [row(100)];
        const layer = new PathHeatLayer(paths).addTo(map);
        const path = row(200);
        expect(layer.addLatLngs(path)).toBe(layer);
        expect(paths).toHaveLength(2);
        expect(paths[1]).toBe(path);

        await frame();
        expect(alpha(200, 100)).toBeGreaterThan(0);
        expect(alpha(200, 200)).toBeGreaterThan(0);
    });

    it('a path added twice counts twice', async () => {
        const layer = new PathHeatLayer([row(100), row(200)], {max: 2}).addTo(map);
        const before = alpha(200, 100);
        expect(alpha(200, 200)).toBe(before);

        layer.addLatLngs(row(100));
        await frame();
        expect(alpha(200, 100)).toBeGreaterThan(before);
        expect(alpha(200, 200)).toBe(before);
    });

    it('batches changes before a frame into one redraw', async () => {
        const layer = new PathHeatLayer().addTo(map);
        const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
        layer.setLatLngs([row(100)]).addLatLngs(row(150)).setOptions({width: 3}).addLatLngs(row(200)).redraw();
        expect(requestFrame).toHaveBeenCalledTimes(1);

        await frame();
        for (const y of [100, 150, 200]) expect(alpha(200, y)).toBeGreaterThan(0);
    });

    it('redraw picks up paths changed in place', async () => {
        const path = row(100);
        const layer = new PathHeatLayer([path]).addTo(map);
        path.splice(0, path.length, ...row(200));
        layer.redraw();

        await frame();
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 200)).toBeGreaterThan(0);
    });
});

describe('setOptions', () => {
    // rows touched around a path at row 150, and their distinct alpha values
    function profile() {
        const touched = column(200, 100, 200).filter(a => a > 0);
        return {rows: touched.length, levels: new Set(touched).size};
    }

    it('switches between the smooth and pixel styles', async () => {
        const layer = new PathHeatLayer([row(150)]).addTo(map);
        const smooth = profile();
        // the blur fades the line out over several rows
        expect(smooth.levels).toBeGreaterThan(2);

        expect(layer.setOptions({style: 'pixel', styleOptions: {cellSize: 10}})).toBe(layer);
        expect(layer.options).toMatchObject({style: 'pixel', styleOptions: {cellSize: 10}});
        await frame();
        // whole cells of a single color
        const pixel = profile();
        expect(pixel.levels).toBe(1);
        expect(pixel.rows % 10).toBe(0);

        layer.setOptions({style: 'smooth'});
        // a new style starts from its defaults
        expect(layer.options.styleOptions).toEqual({blur: 8});
        await frame();
        expect(profile()).toEqual(smooth);
    });

    it('merges styleOptions into the current style', async () => {
        const layer = new PathHeatLayer([row(150)], {style: 'smooth', styleOptions: {blur: 8}}).addTo(map);
        const wide = profile().rows;

        layer.setOptions({styleOptions: {blur: 2}});
        expect(layer.options).toMatchObject({style: 'smooth', styleOptions: {blur: 2}});
        await frame();
        expect(profile().rows).toBeLessThan(wide);
    });

    it('changes the colors with the gradient', async () => {
        const layer = new PathHeatLayer([row(150)], {style: 'pixel', minOpacity: 1}).addTo(map);
        const pixel = () => [...getCanvas()!.getContext('2d')!.getImageData(200, 150, 1, 1).data];

        layer.setOptions({gradient: {0: 'rgb(255, 0, 0)', 1: 'rgb(255, 0, 0)'}});
        await frame();
        expect(pixel()).toEqual([255, 0, 0, 255]);

        layer.setOptions({gradient: {0: 'rgb(0, 0, 255)', 1: 'rgb(0, 0, 255)'}});
        await frame();
        expect(pixel()).toEqual([0, 0, 255, 255]);
    });

    it('throws on an invalid option and keeps drawing as before', async () => {
        const layer = new PathHeatLayer([row(150)], {style: 'pixel'}).addTo(map);
        const before = column(200, 100, 200);
        const options = {...layer.options};

        expect(() => layer.setOptions({width: 4, style: 'smooth', styleOptions: {blur: -1}})).toThrow();
        expect(layer.options).toEqual(options);
        layer.redraw();
        await frame();
        expect(column(200, 100, 200)).toEqual(before);
    });
});

describe('smooth style', () => {
    it('keeps the center of a single path and fades its edge out to 0', () => {
        new PathHeatLayer([row(150)], {minOpacity: 0.2}).addTo(map);
        const down = column(200, 150, 175);
        // the only path is the max: the end of the gradient, fully opaque at its center
        expect(Math.max(...column(200, 145, 155))).toBe(255);
        // from the center outwards: never rising, down to 0 within the blur's reach (8 px), and the last cell that
        // is drawn is far fainter than minOpacity: no hard edge
        for (let i = 1; i < down.length; i++) expect(down[i]).toBeLessThanOrEqual(down[i - 1]);
        let last = down.length - 1;
        while (last > 0 && down[last] === 0) last--;
        expect(last).toBeGreaterThan(4);
        expect(last).toBeLessThan(12);
        expect(down[last]).toBeLessThan(0.2 * 255 / 4);
    });

    it('draws the same with the max from the view and from the data when the view shows all data', async () => {
        const inside = (y: number): LatLngTuple[] => [at(50, y), at(350, y)];
        const layer = new PathHeatLayer([inside(100), inside(100), inside(100), inside(200)]).addTo(map);
        const view = column(200, 80, 220);
        expect(Math.max(...view)).toBe(255);

        layer.setOptions({max: {from: 'data'}});
        await frame();
        expect(column(200, 80, 220)).toEqual(view);
    });

    it.each(['linear', 'sqrt'] as const)(
        'draws a band of parallel paths about as strong as the pixel style, not saturated (%s)', async (scale) => {
            // 12 paths 1 px apart, and elsewhere the same band twice, which sets the max: counted per pixel, it would
            // be 4 and both bands would saturate; with sqrt applied before the blur, they would as well
            const band = Array.from({length: 12}, (_, i) => row(150 + i));
            const busy = [...band, ...band].map((_, i) => row(50 + i % 12));
            const layer = new PathHeatLayer([...band, ...busy],
                {minOpacity: 0, max: {from: 'view', percentile: 1}, scale}).addTo(map);
            const smooth = Math.max(...column(200, 140, 175));
            expect(Math.max(...column(200, 45, 70))).toBe(255);

            layer.setOptions({style: 'pixel'});
            await frame();
            const pixel = Math.max(...column(200, 140, 175));
            expect(pixel).toBeGreaterThan(0);
            expect(smooth).toBeLessThan(255);
            expect(smooth / pixel).toBeGreaterThan(0.8);
            expect(smooth / pixel).toBeLessThan(1.3);
        });

    const scales = {
        linear: 'linear',
        sqrt: 'sqrt',
        log: 'log',
        custom: (count: number, max: number) => (count / max) ** 2
    } as const;
    it.each(Object.entries(scales))(
        'starts a single path at minOpacity and fades its edge out to 0 (%s scale)', (_name, scale) => {
            // one path of a max of 100: below minOpacity on every scale
            new PathHeatLayer([row(150)], {minOpacity: 0.3, max: 100, scale}).addTo(map);
            const down = column(200, 150, 175);
            expect(Math.abs(Math.max(...column(200, 145, 155)) - 0.3 * 255)).toBeLessThanOrEqual(3);
            for (let i = 1; i < down.length; i++) expect(down[i]).toBeLessThanOrEqual(down[i - 1]);
            let last = down.length - 1;
            while (last > 0 && down[last] === 0) last--;
            expect(last).toBeGreaterThan(3);
            expect(last).toBeLessThan(12);
            expect(down[last]).toBeLessThan(0.3 * 255 / 2);
        });

    it('keeps the center of a path with a width in meters', async () => {
        const layer = new PathHeatLayer([row(150)], {width: 6}).addTo(map);
        const pixels = column(200, 140, 160);
        const metersPerPixel = map.distance(at(200, 150), at(200, 151));

        layer.setOptions({width: 6 * metersPerPixel, widthUnit: 'm'});
        await frame();
        const meters = column(200, 140, 160);
        for (let i = 0; i < pixels.length; i++) expect(Math.abs(meters[i] - pixels[i])).toBeLessThanOrEqual(2);
    });
});

describe('hexbin style', () => {
    // alpha of the whole canvas
    function alphas(): Uint8ClampedArray {
        const data = getCanvas()!.getContext('2d')!.getImageData(0, 0, 400, 300).data;
        return data.filter((_, i) => i % 4 === 3);
    }

    it('draws the hexagons a path touches, in one color', () => {
        new PathHeatLayer([row(150)], {style: 'hexbin', styleOptions: {hexSize: 10}, minOpacity: 1}).addTo(map);
        const down = column(200, 100, 200);
        const touched = down.filter(a => a > 0);
        // hexagons 20 px tall, the path through one or two rows of them
        expect(touched.length).toBeGreaterThanOrEqual(12);
        expect(touched.length).toBeLessThanOrEqual(40);
        // inside the hexagons fully opaque; only the antialiased outer edges (two pixels each) are not
        expect(touched.filter(a => a === 255).length).toBeGreaterThanOrEqual(touched.length - 4);
        // away from the path, nothing
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 200)).toBe(0);
    });

    it('keeps the hexagons in place while panning', async () => {
        new PathHeatLayer([row(150), [at(100, 0), at(300, 300)]], {style: 'hexbin', minOpacity: 1}).addTo(map);
        const before = alphas();
        const done = once('moveend');
        map.panBy([7, 5], {animate: false});
        await done;
        const after = alphas();
        // pixel x, y of the view before is pixel x - 7, y - 5 after, up to the antialiasing of the edges, which
        // differs a bit with the position of the hexagons in the pixels (single pixels where corners meet)
        let drawn = 0;
        let off = 0;
        for (let y = 5; y < 300; y++) {
            for (let x = 7; x < 400; x++) {
                const a = before[y * 400 + x];
                if (a) drawn++;
                if (Math.abs(after[(y - 5) * 400 + x - 7] - a) > 16) off++;
            }
        }
        expect(drawn).toBeGreaterThan(5000);
        expect(off).toBeLessThan(drawn / 500);
    });

    it('switches from and to the other styles', async () => {
        const layer = new PathHeatLayer([row(150)], {style: 'pixel'}).addTo(map);
        const pixel = alphas();

        layer.setOptions({style: 'hexbin'});
        expect(layer.options).toMatchObject({style: 'hexbin', styleOptions: {hexSize: 8}});
        await frame();
        const hexbin = alphas();
        expect(hexbin).not.toEqual(pixel);

        layer.setOptions({styleOptions: {hexSize: 16}});
        await frame();
        // bigger hexagons cover more
        expect(alphas().filter(a => a > 0).length).toBeGreaterThan(hexbin.filter(a => a > 0).length);

        layer.setOptions({style: 'pixel'});
        await frame();
        expect(alphas()).toEqual(pixel);
    });

    it('throws on an invalid hexSize and keeps drawing as before', async () => {
        const layer = new PathHeatLayer([row(150)], {style: 'hexbin'}).addTo(map);
        const before = alphas();
        expect(() => layer.setOptions({styleOptions: {hexSize: 0}})).toThrow('hexSize');
        expect(layer.options.styleOptions).toEqual({hexSize: 8});
        layer.redraw();
        await frame();
        expect(alphas()).toEqual(before);
    });

    it('draws the same with the max from the view and from the data when the view shows all data', async () => {
        const inside = (y: number): LatLngTuple[] => [at(50, y), at(350, y)];
        const layer = new PathHeatLayer([inside(100), inside(100), inside(100), inside(200)],
            {style: 'hexbin', minOpacity: 0}).addTo(map);
        const view = alphas();
        expect(Math.max(...view)).toBe(255);
        // the path counted once has a third of the max
        expect(alpha(200, 200)).toBeGreaterThan(70);
        expect(alpha(200, 200)).toBeLessThan(100);

        layer.setOptions({max: {from: 'data'}});
        await frame();
        expect(alphas()).toEqual(view);

        // the data max of other hexagons, not the cached one
        layer.setOptions({styleOptions: {hexSize: 20}});
        await frame();
        const data = alphas();
        layer.setOptions({max: 'auto'});
        await frame();
        expect(alphas()).toEqual(data);
    });
});

describe('moving the map', () => {
    it('redraws after a pan, also the paths that come into view', async () => {
        new PathHeatLayer([row(100), row(350)]).addTo(map);
        expect(alpha(200, 100)).toBeGreaterThan(0);

        const done = once('moveend');
        map.panBy([0, 100], {animate: false});
        await done;
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 0)).toBeGreaterThan(0);
        // the path below the view moved in
        expect(alpha(200, 250)).toBeGreaterThan(0);
    });

    it('redraws after a zoom without animation', async () => {
        new PathHeatLayer([row(100)]).addTo(map);
        const done = once('moveend');
        map.setZoom(11, {animate: false});
        await done;
        // zoomed in around row 150
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 50)).toBeGreaterThan(0);
    });

    it('keeps meter widths in meters when zooming', async () => {
        new PathHeatLayer([row(150)], {width: 200, widthUnit: 'm', style: 'pixel', styleOptions: {cellSize: 1}})
            .addTo(map);
        const rows = () => column(200, 0, 299).filter(a => a > 0).length;
        const before = rows();

        const done = once('moveend');
        map.setZoom(11, {animate: false});
        await done;
        expect(Math.abs(rows() - 2 * before)).toBeLessThanOrEqual(2);
    });

    it('scales the canvas during a zoom animation to where the paths will be', async () => {
        new PathHeatLayer([row(100)]).addTo(map);
        const canvas = getCanvas()!;
        const target = at(200, 100);

        let during: ReturnType<typeof parseTransform> | undefined;
        map.once('zoomanim', () => {
            during = parseTransform(canvas.style.transform);
        });
        const done = once('moveend');
        map.setZoom(11);
        await done;

        // the animation ran, and moved the drawn point (200, 100) to where the path is at the new zoom
        expect(during).toBeDefined();
        expect(during!.scale).toBe(2);
        const end = map.latLngToLayerPoint(target);
        expect(during!.x + 200 * during!.scale).toBeCloseTo(end.x, 0);
        expect(during!.y + 100 * during!.scale).toBeCloseTo(end.y, 0);

        // and the canvas is drawn again at the new zoom, unscaled
        const after = parseTransform(canvas.style.transform);
        expect(after.scale).toBe(1);
        const corner = map.containerPointToLayerPoint([0, 0]);
        expect([after.x, after.y]).toEqual([corner.x, corner.y]);
        expect(alpha(200, 100)).toBe(0);
        expect(alpha(200, 50)).toBeGreaterThan(0);
    });
});
