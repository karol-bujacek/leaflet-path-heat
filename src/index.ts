import {Layer} from 'leaflet';

export type {
    HeatGradient,
    HeatMax,
    HeatScale,
    HeatScaleFunction,
    HeatStyle,
    PathHeatLayerOptions,
    PathHeatOptionsUpdate,
    PathHeatSharedOptions,
    PixelStyleOptions,
    SmoothStyleOptions,
    StyleOptionsMap
} from './options.js';
export type {HeatPath, PathLatLng} from './store.js';

/** A heatmap layer drawn from paths. Placeholder: the implementation comes later. */
export class PathHeatLayer extends Layer {
    onAdd(): this {
        return this;
    }

    onRemove(): this {
        return this;
    }
}
