import {PathHeatLayer} from '../src/index.js';

// leaflet is external here and resolves to window.L, from 1.x's leaflet.js or 2.0's leaflet-global.js
window.L.PathHeatLayer = PathHeatLayer;
