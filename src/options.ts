import type {LayerOptions} from 'leaflet';

/** Options of the `smooth` style: blurred lines on a 1 px grid. */
export interface SmoothStyleOptions {
    /** How far a line spreads, in pixels: the reach of the whole blur. Also the size of the cells `max` is counted in. */
    blur: number;
}

/** Options of the `pixel` style: a coarse grid of square cells, no blur. */
export interface PixelStyleOptions {
    /** Cell size in pixels. */
    cellSize: number;
}

/** Options of the `hexbin` style: a grid of pointy-top hexagons, no blur. */
export interface HexbinStyleOptions {
    /** Hexagon size in pixels: the distance from its center to each corner. */
    hexSize: number;
}

/**
 * The options of each style, by style name. A new style is a new key here: the `style` union and the
 * `styleOptions` that go with it follow from this map.
 */
export interface StyleOptionsMap {
    smooth: SmoothStyleOptions;
    pixel: PixelStyleOptions;
    hexbin: HexbinStyleOptions;
}

/** The name of a style: `'smooth'`, `'pixel'` or `'hexbin'`. */
export type HeatStyle = keyof StyleOptionsMap;

/** Color stops in the 0..1 range, e.g. `{0.4: 'blue', 0.65: 'lime', 1: 'red'}`. */
export type HeatGradient = Record<number, string>;

/**
 * The count that maps to the end of the gradient: a fixed number, or computed from the counts in the view (`'view'`)
 * or in all data at the current zoom (`'data'`), at a percentile in the 0..1 range (default 0.99) of the cells that
 * paths touch. `'auto'` is `{from: 'view', percentile: 0.99}`.
 *
 * - `'view'` is exact and cheap, but colors change while panning.
 * - `'data'` keeps colors stable while panning. It is computed once per zoom level (again after the data changes),
 *   which takes longer the more cells the paths touch at that zoom.
 *
 * The `smooth` style shows the paths within about `blur` pixels of each place, so for it `max` is counted in cells
 * of `blur` pixels (aligned to the map, plain counts, not blurred): a fixed `max: 20` means 20 paths within about
 * `blur` pixels. Without blur, it is counted per pixel.
 *
 * `'view'` and `'data'` count the same cells, so they agree when the view shows all the data.
 */
export type HeatMax = number | 'auto' | {from: 'view' | 'data'; percentile?: number};

/**
 * Maps a cell count (above 0) to the 0..1 range; the result is clamped to 0..1. It should rise with the count. The
 * `smooth` style calls it with the blurred counts, which can be fractions of a path, and finds the count where a
 * place starts at `minOpacity` by bisection, which assumes that the function rises.
 */
export type HeatScaleFunction = (count: number, max: number) => number;

/**
 * How a cell count is mapped to the gradient: a built-in curve or a function. `'linear'` is count / max, `'sqrt'`
 * its square root, `'log'` is log(1 + count) / log(1 + max).
 */
export type HeatScale = 'linear' | 'sqrt' | 'log' | HeatScaleFunction;

/** The options shared by all styles. */
export interface PathHeatSharedOptions extends LayerOptions {
    /** Width of a path, in `widthUnit`. */
    width?: number;
    /** Unit of `width`: screen pixels or meters on the ground. */
    widthUnit?: 'px' | 'm';
    /** Color stops of the heatmap. */
    gradient?: HeatGradient;
    /**
     * Opacity the heatmap starts at: the smallest value of a place that any path touches. The `smooth` style starts
     * the center of a lone path at it, and its edges fade out below it.
     */
    minOpacity?: number;
    /** The count that maps to the end of the gradient. */
    max?: HeatMax;
    /** How a cell count is mapped to the gradient. */
    scale?: HeatScale;
}

/** A style with some of its options; the ones left out come from the style's defaults. */
export type StyleChoice = {
    [S in HeatStyle]: {style: S; styleOptions?: Partial<StyleOptionsMap[S]>};
}[HeatStyle];

/** A style with all of its options. */
export type ResolvedStyle = {
    [S in HeatStyle]: {style: S; styleOptions: StyleOptionsMap[S]};
}[HeatStyle];

/** The default style, used when the options name none. */
export const defaultStyle = 'smooth' satisfies HeatStyle;

/** Options of a new layer. `style` decides which `styleOptions` are allowed; it is `'smooth'` if left out. */
export type PathHeatLayerOptions = PathHeatSharedOptions & (
    StyleChoice | {style?: undefined; styleOptions?: Partial<StyleOptionsMap[typeof defaultStyle]>}
);

/**
 * Options given to `setOptions`. With `style`, the `styleOptions` are those of that style. Without it, they are
 * merged into the options of the current style, which the type can't know, so any style's options are accepted.
 */
export type PathHeatOptionsUpdate = PathHeatSharedOptions & (
    StyleChoice | {style?: undefined; styleOptions?: Partial<StyleOptionsMap[HeatStyle]>}
);

/** Default options of each style. */
export const styleDefaults: {readonly [S in HeatStyle]: Readonly<StyleOptionsMap[S]>} = {
    smooth: {blur: 8},
    pixel: {cellSize: 8},
    hexbin: {hexSize: 8}
};

/** Default values of the shared options. */
export const sharedDefaults = {
    width: 2,
    widthUnit: 'px',
    gradient: {0.4: 'blue', 0.6: 'cyan', 0.7: 'lime', 0.8: 'yellow', 1: 'red'},
    minOpacity: 0.05,
    max: 'auto',
    scale: 'linear'
} satisfies Required<Omit<PathHeatSharedOptions, keyof LayerOptions>>;

function isHeatStyle(style: unknown): style is HeatStyle {
    return typeof style === 'string' && Object.hasOwn(styleDefaults, style);
}

/**
 * Works out the style and its full options after a change.
 *
 * - A new style (or the first one, when `current` is not given) starts from that style's defaults.
 * - The same style as the current one, or no style, keeps the current options.
 * - `styleOptions` are merged on top. Keys the style doesn't have and `undefined` values are ignored.
 *
 * Leaflet merges options only one level deep, so the nested `styleOptions` are merged here.
 */
export function mergeStyle(
    current: ResolvedStyle | undefined,
    update: {style?: HeatStyle; styleOptions?: Partial<StyleOptionsMap[HeatStyle]>}
): ResolvedStyle {
    const style = update.style ?? current?.style ?? defaultStyle;
    if (!isHeatStyle(style)) {
        throw new Error(`Unknown style: ${String(style)}`);
    }

    const defaults: Record<string, unknown> = styleDefaults[style];
    const base = style === current?.style ? current.styleOptions : defaults;
    const merged: Record<string, unknown> = {...base};

    for (const [key, value] of Object.entries(update.styleOptions ?? {})) {
        if (value !== undefined && Object.hasOwn(defaults, key)) {
            merged[key] = value;
        }
    }

    // merged has exactly the keys of the style's defaults
    return {style, styleOptions: merged} as unknown as ResolvedStyle;
}
