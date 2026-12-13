# Changelog

## Unreleased

- New style `'hexbin'`: a grid of pointy-top hexagons aligned to the map, sized by `styleOptions.hexSize` (from the
  center to a corner, default 8 px). Works with every `max` and `scale`.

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
