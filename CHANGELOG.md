# Changelog

## 0.2.0 &mdash; Dec 13, 2026

### Added

- New style `'hexbin'`: a grid of pointy-top hexagons aligned to the map, sized by `styleOptions.hexSize` (from the
  center to a corner, default 8 px). Works with every `max` and `scale`.

### Changed

- `'smooth'` counts `max` in cells the size of `blur` instead of per pixel, so it shows the same paths in the same
  colors as `'pixel'` and `'hexbin'`. Before, places where paths run side by side (busy roads) were drawn far too hot,
  more so the further you zoomed in. A fixed `max: 20` now means "20 paths within about `blur` pixels", not "20 paths
  through one pixel"; with `'auto'` and `{from: ...}`, colors get cooler. `{from: 'data'}` is also faster to compute.
- `'smooth'` blurs the path counts and applies `scale` after the blur, not before. With `'sqrt'` and `'log'`, busy
  roads are no longer drawn far hotter than in the other styles, and `minOpacity` no longer adds up where quiet paths
  run close together. A custom `scale` function is now called with blurred counts, which can be fractions, and should
  rise with the count.

## 0.1.0 &mdash; Dec 13, 2026

First release.

- `PathHeatLayer`: a heatmap from paths (GPS tracks, routes), where a path counts once in each place it crosses,
  however many of its points lie there.
- Paths in any form a `Polyline` accepts, with an optional weight per path.
- Two styles: `'smooth'` (blurred lines that fade out at the edges) and `'pixel'` (a coarse grid of square cells,
  aligned to the map).
- Path width in screen pixels or in meters.
- `max` as a fixed count or a percentile of the counts in the view or in all data; `'linear'`, `'sqrt'`, `'log'` or a
  custom `scale`; custom `gradient` and `minOpacity`.
- Methods `setLatLngs`, `addLatLngs`, `setOptions`, `redraw` and `getBounds`.
- Works with Leaflet 1.9 and 2.0. ES module build and a plain script build that sets `L.PathHeatLayer`.
  TypeScript types included.
