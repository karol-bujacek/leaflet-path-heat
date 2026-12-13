// The layer lifecycle (one canvas over the view, reset on moveend, CSS transform during zooms, redraws batched in
// animation frames) is inherited from Leaflet.heat (https://github.com/Leaflet/Leaflet.heat),
// (c) Volodymyr Agafonkin, BSD-2-Clause.

import {DomUtil, Layer, Point, Util, version, type LatLngBounds, type LayerOptions, type MapListeners,
    type ZoomAnimEvent} from 'leaflet';
import {drawGrid, gradientTable, normalizeGrid, paintGrid} from './colorize.js';
import {DataCountsCache, resolveMax, sortedPercentile, viewMax, ViewMaxBuffers,
    type ResolvedMax} from './normalize.js';
import {defaultStyle, mergeStyle, sharedDefaults, styleDefaults, type PathHeatLayerOptions,
    type PathHeatOptionsUpdate, type PathHeatSharedOptions, type ResolvedStyle} from './options.js';
import {rendererFor, type HeatRenderer, type RenderInput} from './renderer.js';
import {PathStore, type HeatPath} from './store.js';
import {pixelsPerMeter} from './width.js';

/** The options of a layer, with the defaults filled in. */
export type PathHeatResolvedOptions = LayerOptions &
    Required<Omit<PathHeatSharedOptions, keyof LayerOptions>> & ResolvedStyle;

type SharedOptions = Omit<PathHeatSharedOptions, keyof LayerOptions>;

function checkShared(options: Required<SharedOptions>): void {
    const {width, widthUnit, scale} = options;
    if (!(width >= 0) || width === Infinity) throw new Error(`Invalid width: ${width}`);
    if (widthUnit !== 'px' && widthUnit !== 'm') throw new Error(`Invalid widthUnit: ${String(widthUnit)}`);
    if (typeof scale !== 'function' && scale !== 'linear' && scale !== 'sqrt' && scale !== 'log') {
        throw new Error(`Invalid scale: ${String(scale)}`);
    }
}

/**
 * A heatmap layer drawn from paths: the more paths pass through a place, the more visible it is. It is drawn on a
 * single canvas that covers the map view.
 */
export class PathHeatLayer extends Layer<PathHeatResolvedOptions> {
    private readonly _store: PathStore;
    private _renderer!: HeatRenderer;
    private _max!: ResolvedMax;
    // the gradient as a color table; built when the layer is drawn, again after the gradient changes
    private _table: Uint8ClampedArray | undefined;

    // created on the first onAdd
    private _canvas: HTMLCanvasElement | undefined;
    private _ctx!: CanvasRenderingContext2D;
    private _scratch!: HTMLCanvasElement;
    private _image: ImageData | undefined;

    // the canvas is drawn at _zoom with its corner at the _origin absolute pixel and covers _size CSS pixels, set on
    // each moveend and scaled from them during zooms; redraws before the next moveend draw the same way, to match the
    // transformed canvas
    private _zoom = 0;
    private _origin!: Point;
    private _size!: Point;
    private _frame: number | null = null;

    // pixels per meter of each point, for widthUnit 'm'; the first _measured paths are measured
    private _widthScale: Float32Array = new Float32Array(0);
    private _measured = 0;

    private readonly _viewMaxBuffers = new ViewMaxBuffers();
    private readonly _dataCounts = new DataCountsCache();

    /**
     * @param latlngs The paths. The array is kept, not copied, and `addLatLngs` pushes to it.
     * @param options
     */
    constructor(latlngs: HeatPath[] = [], options: PathHeatLayerOptions = {}) {
        super();
        this._store = new PathStore(latlngs);
        this._setOptions(options);
    }

    /** Replaces the paths and redraws. Throws on an invalid path weight. */
    setLatLngs(latlngs: HeatPath[]): this {
        this._store.setPaths(latlngs);
        return this._dataChanged();
    }

    /** Adds a path and redraws. Throws on an invalid path weight. */
    addLatLngs(path: HeatPath): this {
        this._store.add(path);
        return this._dataChanged();
    }

    /**
     * Updates options and redraws. `styleOptions` are merged into the current ones; a new `style` starts from that
     * style's defaults. Throws on an invalid option, and then changes nothing.
     */
    setOptions(options: PathHeatOptionsUpdate): this {
        this._setOptions(options);
        return this._requestRedraw();
    }

    /** Bounds of all paths; not valid if there are none. */
    getBounds(): LatLngBounds {
        return this._store.getBounds();
    }

    /**
     * Redraws on the next animation frame, once however many times it's called before that. Call it after changing
     * paths in place, since they're only read again then.
     */
    redraw(): this {
        this._store.invalidate();
        return this._dataChanged();
    }

    getEvents(): MapListeners {
        return {moveend: this._reset, zoom: this._onZoom, zoomanim: this._animateZoom};
    }

    onAdd(): this {
        if (!this._canvas) this._initCanvas();
        this.getPane().appendChild(this._canvas!);
        // the map may have a different CRS
        this._store.invalidate();
        this._dataCounts.clear();
        this._table ??= gradientTable(this.options.gradient);
        this._reset();
        return this;
    }

    onRemove(): this {
        this._canvas?.remove();
        this._cancelFrame();
        return this;
    }

    /**
     * Device pixels per CSS pixel. Every size on the canvas goes through it. Fixed to 1 for now; it is the place to
     * support HiDPI screens.
     */
    private _getPixelRatio(): number {
        return 1;
    }

    private _setOptions(update: PathHeatOptionsUpdate): void {
        const {style, styleOptions, ...rest} = update;
        const shared: SharedOptions & LayerOptions = {};
        for (const [key, value] of Object.entries(rest)) {
            if (value !== undefined) (shared as Record<string, unknown>)[key] = value;
        }

        // everything is checked before anything changes
        const current = this.options;
        const next = {...pickShared(current), ...shared};
        checkShared(next);
        const max = resolveMax(next.max);
        const resolved = mergeStyle({style: current.style, styleOptions: current.styleOptions} as ResolvedStyle,
            {style, styleOptions});
        const table = 'gradient' in shared && this._map ? gradientTable(next.gradient) : undefined;
        const renderer = rendererFor(resolved, this._renderer);

        const oldCells = this._cellKey();
        Util.setOptions(this, {...shared, ...resolved});
        this._renderer = renderer;
        this._max = max;
        if ('gradient' in shared) this._table = table;
        if (this._cellKey() !== oldCells) this._dataCounts.clear();
    }

    // changes when an option changes the cells of the 'data' max
    private _cellKey(): string | undefined {
        const {width, widthUnit} = this.options;
        return this._renderer && `${this._renderer.cellKey} ${width} ${widthUnit}`;
    }

    private _dataChanged(): this {
        this._dataCounts.clear();
        return this._requestRedraw();
    }

    private _requestRedraw(): this {
        if (this._canvas && this._map && !this._frame) {
            this._frame = requestAnimationFrame(() => this._redraw());
        }
        return this;
    }

    private _initCanvas(): void {
        const canvas = this._canvas = document.createElement('canvas');
        canvas.classList.add('leaflet-path-heat-layer', 'leaflet-layer', 'leaflet-zoom-animated');
        // decorative: the map is described elsewhere
        canvas.setAttribute('aria-hidden', 'true');

        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D is not supported');
        this._ctx = ctx;
        this._scratch = document.createElement('canvas');
    }

    private _reset(): void {
        const map = this._map;
        const canvas = this._canvas!;
        const topLeft = map.containerPointToLayerPoint([0, 0]);
        this._zoom = map.getZoom();
        this._origin = map.getPixelOrigin().add(topLeft);
        DomUtil.setPosition(canvas, topLeft);

        const size = this._size = map.getSize();
        const ratio = this._getPixelRatio();
        const width = Math.round(size.x * ratio);
        const height = Math.round(size.y * ratio);
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;

        this._redraw();
    }

    private _cancelFrame(): void {
        if (this._frame) {
            cancelAnimationFrame(this._frame);
            this._frame = null;
        }
    }

    private _redraw(): void {
        this._cancelFrame();

        const map = this._map;
        const options = this.options;
        const store = this._store;
        const projected = store.pathCount;
        store.update(latlng => map.project(latlng, 0));

        const ratio = this._getPixelRatio();
        const input: RenderInput = {
            paths: store,
            width: options.width,
            widthScale: this._measureWidths(projected),
            pixelRatio: ratio
        };

        // projected points times scale are absolute pixels at _zoom
        const scale = map.getZoomScale(this._zoom, 0);
        const grid = this._renderer.grid(input, {origin: this._origin, size: this._size, scale});

        const m = this._max;
        const max = typeof m === 'number' ? m :
            m.from === 'view' ? viewMax(grid, m.percentile, this._viewMaxBuffers) :
            sortedPercentile(this._dataCounts.get(this._zoom, () => this._renderer.dataCounts(input, scale)),
                m.percentile);

        // normalized before the blur, so that the blur fades the edges out to 0
        normalizeGrid(grid, {max, scale: options.scale, minOpacity: options.minOpacity});
        const gain = this._renderer.blurValues(grid, this._lineWidth());
        this._table ??= gradientTable(options.gradient);
        this._image = paintGrid(grid, this._table, this._image, gain);

        const ctx = this._ctx;
        const canvas = this._canvas!;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        drawGrid(ctx, grid, this._image, this._scratch);
    }

    /** The width of a path in CSS pixels; for a width in meters, at the center of the view the canvas is drawn for. */
    private _lineWidth(): number {
        const {width, widthUnit} = this.options;
        if (widthUnit === 'px') return width;
        const map = this._map;
        const center = this._origin.add(this._size.divideBy(2));
        const metersPerPixel = map.distance(map.unproject(center, this._zoom),
            map.unproject(new Point(center.x, center.y + 1), this._zoom));
        return metersPerPixel > 0 ? width / metersPerPixel : width;
    }

    /**
     * Measures the pixels per meter of the paths not measured yet (all after the store projected them again), when
     * the width is in meters. `projected` is the store's path count before its update.
     */
    private _measureWidths(projected: number): Float32Array | undefined {
        if (this.options.widthUnit !== 'm') {
            this._measured = 0;
            return undefined;
        }

        const store = this._store;
        // the store projects all paths again when they got fewer, or after invalidate (projected = 0)
        const from = store.pathCount < projected ? 0 : Math.min(projected, this._measured);
        if (from === store.pathCount) return this._widthScale;

        // grows with the store's capacity, so that adding paths one by one doesn't copy all of them each time
        if (this._widthScale.length < store.pointCount) {
            const grown = new Float32Array(store.coords.length / 2);
            grown.set(this._widthScale.subarray(0, store.offsets[from]));
            this._widthScale = grown;
        }
        this._widthScale = pixelsPerMeter(this._map.options.crs, store, this._widthScale, from);
        this._measured = store.pathCount;
        return this._widthScale;
    }

    // live zooms fire zoom on every frame; CSS zoom animations (Leaflet 1.x and 2.0 betas) fire zoomanim once at
    // the start with the target view, then zoom once at the end, which gives the same transform
    private _onZoom(): void {
        this._updateTransform(this._map.getZoom(), this._map.getPixelOrigin());
    }

    private _animateZoom(e: ZoomAnimEvent): void {
        // the pixel origin the map will have at the end, rounded as Leaflet does for CSS zoom animations
        const map = this._map;
        const viewHalf = map.getSize().divideBy(2);
        const origin = map.project(e.center, e.zoom).subtract(viewHalf)
            .subtract(map.containerPointToLayerPoint([0, 0]));
        this._updateTransform(e.zoom, origin.round());
    }

    /**
     * Scales the canvas from the zoom it was drawn at (transform-origin 0 0 from leaflet.css) and moves its corner to
     * where it is at the given zoom and pixel origin.
     */
    private _updateTransform(zoom: number, pixelOrigin: Point): void {
        if (!this._origin) return;
        const scale = this._map.getZoomScale(zoom, this._zoom);
        DomUtil.setTransform(this._canvas!, this._origin.multiplyBy(scale).subtract(pixelOrigin), scale);
    }
}

function pickShared(options: PathHeatResolvedOptions): Required<SharedOptions> {
    const {width, widthUnit, gradient, minOpacity, max, scale} = options;
    return {width, widthUnit, gradient, minOpacity, max, scale};
}

// 1.x keeps defaults on the prototype, and without a copy of its own, mergeOptions would change every Layer
if (version.startsWith('1.')) {
    (PathHeatLayer.prototype as {options: object}).options =
        Object.create((Layer.prototype as unknown as {options: object}).options) as object;
}
PathHeatLayer.mergeOptions({
    ...sharedDefaults,
    style: defaultStyle,
    styleOptions: styleDefaults[defaultStyle]
});
