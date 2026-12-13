// Type tests: checked by `npm run typecheck`, never run.
import type {PathHeatLayerOptions, PathHeatOptionsUpdate} from '../../src/index.js';

declare function create(options: PathHeatLayerOptions): void;
declare function update(options: PathHeatOptionsUpdate): void;

// shared options, flat
create({});
create({width: 3, widthUnit: 'm', gradient: {0.4: 'blue', 1: 'red'}, minOpacity: 0.1, pane: 'overlayPane'});
create({max: 10});
create({max: 'auto'});
create({max: {from: 'view'}});
create({max: {from: 'data', percentile: 0.95}});
create({scale: 'linear'});
create({scale: 'sqrt'});
create({scale: 'log'});
create({scale: (count, max) => count / max});

// style-specific options, nested
create({style: 'smooth'});
create({style: 'smooth', styleOptions: {blur: 4}});
create({style: 'pixel'});
create({style: 'pixel', styleOptions: {cellSize: 16}});
create({style: 'pixel', styleOptions: {}});
create({style: 'hexbin'});
create({style: 'hexbin', styleOptions: {hexSize: 10}});
create({styleOptions: {blur: 4}}); // no style: smooth

// options of another style
// @ts-expect-error blur is a smooth option
create({style: 'pixel', styleOptions: {blur: 4}});
// @ts-expect-error cellSize is a pixel option
create({style: 'smooth', styleOptions: {cellSize: 4}});
// @ts-expect-error no style means smooth, and cellSize is a pixel option
create({styleOptions: {cellSize: 4}});
// @ts-expect-error cellSize is a pixel option
create({style: 'hexbin', styleOptions: {cellSize: 4}});
// @ts-expect-error hexSize is a hexbin option
create({style: 'pixel', styleOptions: {hexSize: 4}});
// @ts-expect-error unknown style
create({style: 'hexagons'});
// @ts-expect-error wrong type of a style option
create({style: 'pixel', styleOptions: {cellSize: '8'}});

// wrong shared options
// @ts-expect-error unknown width unit
create({widthUnit: 'km'});
// @ts-expect-error unknown scale
create({scale: 'exp'});
// @ts-expect-error unknown max mode
create({max: {from: 'tiles'}});
// @ts-expect-error max must be 'auto', not any string
create({max: 'view'});
// @ts-expect-error a scale function returns a number
create({scale: () => 'high'});
// @ts-expect-error style options are nested, not flat
create({style: 'pixel', cellSize: 8});

// setOptions
update({width: 4});
update({style: 'pixel'});
update({style: 'pixel', styleOptions: {cellSize: 4}});
update({styleOptions: {cellSize: 4}}); // merged into the current style, unknown here
update({styleOptions: {blur: 2}});
update({style: 'hexbin', styleOptions: {hexSize: 6}});
update({styleOptions: {hexSize: 6}});
// @ts-expect-error blur is a smooth option
update({style: 'pixel', styleOptions: {blur: 4}});
// @ts-expect-error unknown style option
update({styleOptions: {radius: 4}});
