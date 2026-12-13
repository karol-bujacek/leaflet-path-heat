# leaflet-path-heat

A [Leaflet](https://leafletjs.com) layer that draws a heatmap from paths (GPS tracks, routes): the more paths pass
through a place, the more visible it is. A path counts once in each place it crosses, however many of its points lie
there, so slow and fast tracks weigh the same. Works with Leaflet 1.9 and 2.0.

[![CI](https://github.com/karol-bujacek/leaflet-path-heat/actions/workflows/ci.yml/badge.svg)](https://github.com/karol-bujacek/leaflet-path-heat/actions)

## Demo

- [Generated tracks, every option, on Leaflet 1.9 &rarr;](https://karol-bujacek.github.io/leaflet-path-heat/demo/)
- [The same on Leaflet 2.0 &rarr;](https://karol-bujacek.github.io/leaflet-path-heat/demo/?leaflet=2)

The demo shows the code for the settings you pick.

## Requirements

- Leaflet 1.9 or 2.0 (`^1.9.0 || ^2.0.0-beta.1`). No other dependencies.
- A browser with the [Baseline 2022](https://web.dev/baseline) features, the same floor as Leaflet 2.0: Safari 15.4 or
  later, and Chrome, Edge and Firefox from 2022 on, on desktop and mobile. The heatmap is drawn on a 2D canvas.
- TypeScript types are included, for Leaflet 2.0.

## Install

```sh
npm install leaflet-path-heat
```

```js
import {PathHeatLayer} from 'leaflet-path-heat';
```

### From a CDN

With Leaflet 2.0, map `leaflet` in an import map and import the plugin's ES module build:

```html
<script type="importmap">
    {"imports": {"leaflet": "https://cdn.jsdelivr.net/npm/leaflet@2.0.0-beta.6/dist/leaflet.js"}}
</script>
<script type="module">
    import {LeafletMap, TileLayer} from 'leaflet';
    import {PathHeatLayer} from 'https://cdn.jsdelivr.net/npm/leaflet-path-heat@0.2.0/dist/leaflet-path-heat.js';
</script>
```

Leaflet 1.9 has no ES module package entry, so map `leaflet` to its ESM build explicitly:

```json
{"imports": {"leaflet": "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet-src.esm.js"}}
```

### As a plain script

`leaflet-path-heat-global.js` reads Leaflet from the global `L` and adds `L.PathHeatLayer` to it. Load it after
Leaflet 1.9's `leaflet.js` or Leaflet 2.0's `leaflet-global.js`:

```html
<script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"></script>
<script src="https://cdn.jsdelivr.net/npm/leaflet-path-heat@0.2.0/dist/leaflet-path-heat-global.js"></script>
<script>
    const heat = new L.PathHeatLayer(tracks).addTo(map);
</script>
```

There is no lowercase factory (`L.pathHeatLayer`): create the layer with `new`, on both versions.

Don't mix the two kinds in one page: the ES module next to a global Leaflet script loads a second copy of Leaflet.

## Usage

```js
import {LeafletMap, TileLayer} from 'leaflet';
import {PathHeatLayer} from 'leaflet-path-heat';

const map = new LeafletMap('map').setView([48.15, 17.11], 13);
new TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const heat = new PathHeatLayer([
    [[48.140, 17.100], [48.145, 17.110], [48.150, 17.120]], // a path: its points
    [[48.150, 17.100], [48.145, 17.110], [48.140, 17.120]],
    {latlngs: [[48.140, 17.110], [48.150, 17.110]], weight: 3} // a path that counts three times
], {width: 3}).addTo(map);

map.fitBounds(heat.getBounds());
```

A coarse grid of square cells instead of blurred lines, with wider paths in meters and a scale that brings out the
quieter places:

```js
heat.setOptions({style: 'pixel', styleOptions: {cellSize: 12}, width: 10, widthUnit: 'm', scale: 'sqrt'});
```

## API reference

### new PathHeatLayer(latlngs?, options?)

Creates the layer. It extends Leaflet's `Layer` and draws on a single canvas that covers the map view.

`latlngs` is an array of paths, `[]` by default. A path is either

- an array of points, each in any form a `Polyline` accepts: a `LatLng`, `[lat, lng]` or `{lat, lng}`, or
- an object `{latlngs, weight}`, where `weight` (a finite number ≥ 0, `1` by default) is how many times the path
  counts.

The weight is never read from a point's altitude, since in GPS tracks that's the elevation.

The array is kept, not copied: `addLatLngs` pushes to it, and after changing paths in place, call `redraw`.

Throws on an invalid option or path weight.

### Options

How the heatmap is drawn: each path is drawn `width` wide on a grid of cells, and each cell counts the weights of the
paths that cross it. The counts are mapped to 0..1 by `max` and `scale`, start at `minOpacity`, and are colored by
`gradient`.

| Option | Type | Default | Description |
|---|---|---|---|
| `style` | `'smooth' \| 'pixel' \| 'hexbin'` | `'smooth'` | `'smooth'`: blurred lines on a 1 px grid. `'pixel'`: a coarse grid of square cells, no blur. `'hexbin'`: a grid of hexagons (pointy-top), no blur. The cells and hexagons are aligned to the map, so they don't shift while panning. |
| `styleOptions` | object | see below | The options of the chosen style. |
| `width` | `number` | `2` | Width of a path, in `widthUnit`. `0` or more. |
| `widthUnit` | `'px' \| 'm'` | `'px'` | Unit of `width`: screen pixels, or meters on the ground (paths grow wider as you zoom in). |
| `gradient` | `{[stop: number]: string}` | `{0.4: 'blue', 0.6: 'cyan', 0.7: 'lime', 0.8: 'yellow', 1: 'red'}` | Color stops in the 0..1 range, any CSS colors. |
| `minOpacity` | `number` | `0.05` | Opacity the heatmap starts at: the value of the quietest place that any path touches. The `smooth` style starts the center of a lone path at it, and its edges fade out below it. |
| `max` | `number \| 'auto' \| {from: 'view' \| 'data', percentile?: number}` | `'auto'` | The count that maps to the end of the gradient; see [max](#max). |
| `scale` | `'linear' \| 'sqrt' \| 'log' \| (count, max) => number` | `'linear'` | How a count is mapped to 0..1; see [scale](#scale). |
| `pane` | `string` | `'overlayPane'` | Map pane the canvas is added to (from Leaflet's `Layer`). |
| `attribution` | `string` | `null` | Attribution shown in the attribution control (from Leaflet's `Layer`). |

`styleOptions` of each style:

| Style | Option | Type | Default | Description |
|---|---|---|---|---|
| `'smooth'` | `blur` | `number` | `8` | How far a line spreads, in pixels: the reach of the whole blur. Also the size of the cells `max` is counted in (see [max](#max)). |
| `'pixel'` | `cellSize` | `number` | `8` | Cell size in pixels, above `0`. |
| `'hexbin'` | `hexSize` | `number` | `8` | Hexagon size in pixels, above `0`: from its center to each corner. A hexagon is `√3 × hexSize` wide and `2 × hexSize` tall. |

Style options left out come from that style's defaults: `{style: 'pixel'}` alone draws 8 px cells.

#### max

- A number above `0`: a fixed count. Cells with more are drawn in the last color.
- `{from: 'view', percentile}`: the percentile (0..1, `0.99` by default) of the counts of the cells in the view that
  paths touch. Exact and cheap, but colors change while panning.
- `{from: 'data', percentile}`: the same over all paths at the current zoom, so colors stay stable while panning. It
  is computed once per zoom level (again after the paths, the style or `width` change), which takes longer the more cells the
  paths touch at that zoom.
- `'auto'`: `{from: 'view', percentile: 0.99}`.

The `smooth` style shows the paths within about `blur` pixels of each place, so for it `max` is counted in cells of
`blur` pixels, aligned to the map like the `pixel` style's cells (plain counts, not blurred): a fixed `max: 20` means
"20 paths within about `blur` pixels", and the same paths look alike in all styles. With `blur: 0`, it is counted per
pixel.

`'view'` and `'data'` count the same cells, so they agree when the view shows all the data. A percentile below 1 keeps
a few very busy cells from making everything else faint.

#### scale

- `'linear'`: `count / max`.
- `'sqrt'`: `√(count / max)`, brings out the places with few paths.
- `'log'`: `log(1 + count) / log(1 + max)`, more so.
- A function `(count, max) => number`, called for every cell with a count above 0. The result is clamped to 0..1.
  It should rise with the count.

The `smooth` style applies `scale` after the blur, to the blurred counts (which can be fractions of a path), so that
the blur adds up paths and `'sqrt'` or `'log'` look like they do in the other styles. Before the blur, it raises the
counts to the one where `scale` reaches `minOpacity` (found by bisection for a function, which is where it needs to
rise) and lowers them to `max`.

### Methods

All of them return the layer, except `getBounds`.

| Method | Description |
|---|---|
| `setLatLngs(latlngs)` | Replaces the paths and redraws. Throws on an invalid path weight. |
| `addLatLngs(path)` | Adds a path (pushes it to the array given to the constructor) and redraws. Throws on an invalid path weight. |
| `setOptions(options)` | Updates options and redraws. `styleOptions` are merged into the current ones; a new `style` starts from that style's defaults. Throws on an invalid option, and then changes nothing. |
| `redraw()` | Redraws on the next animation frame, once however many times it's called before that. Call it after changing paths in place. |
| `getBounds()` | Returns the `LatLngBounds` of all paths; not valid (`isValid()` is false) if there are none. |

The methods of Leaflet's `Layer` (`addTo`, `remove`, …) work as usual. The layer fires no events of its own.

### Types

The package exports the types of its options and data, for TypeScript: `PathHeatLayerOptions` (constructor),
`PathHeatOptionsUpdate` (`setOptions`), `PathHeatResolvedOptions` (`layer.options`, with the defaults filled in),
`HeatPath`, `PathLatLng`, `HeatStyle`, `SmoothStyleOptions`, `PixelStyleOptions`, `HexbinStyleOptions`,
`HeatGradient`, `HeatMax`, `HeatScale`, `HeatScaleFunction`. The type of `styleOptions` follows `style`, so `{style: 'pixel', styleOptions:
{blur: 4}}` is a type error.

### Styling and accessibility

The canvas has the class `leaflet-path-heat-layer`, e.g. to set its CSS `opacity`. It is hidden from screen readers
(`aria-hidden`), since it is a picture of data: describe what it shows elsewhere in the page if that matters.

The canvas is drawn at one canvas pixel per CSS pixel, so on high-DPI screens the heatmap is a bit soft.

## Development

```sh
npm install
npx playwright install chromium  # once, for the browser tests
npm test        # lint, typecheck, then the tests in a real browser, on Leaflet 2.0 and 1.9
npm run build
```

To see the demo locally, run `npm run build`, serve the repository root (e.g. `python3 -m http.server`) and open
`/demo/`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Credits

Based on [Leaflet.heat](https://github.com/Leaflet/Leaflet.heat) by Volodymyr Agafonkin (BSD-2-Clause), whose
tooling and parts of whose code this plugin reuses. The copyright of that code is inherited from Leaflet.heat and kept
in [LICENSE](LICENSE).

## License

[BSD-2-Clause](LICENSE)
