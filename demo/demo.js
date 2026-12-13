import {generateTracks} from './tracks.js';

// Leaflet 1.9 or 2.0, loaded by index.html; constructors only, since 2.0 has no factories like L.map
const L = window.L;

const gradients = {
    'default': {0.4: 'blue', 0.6: 'cyan', 0.7: 'lime', 0.8: 'yellow', 1: 'red'},
    'fire': {0.2: '#3b0000', 0.5: '#d7301f', 0.8: '#fdae61', 1: '#ffffe0'},
    'ice': {0.2: '#08306b', 0.6: '#4292c6', 1: '#f7fbff'},
    'violet': {0.2: '#3f007d', 0.6: '#c51b8a', 1: '#fde0dd'},
    'one color': {0: '#ff5500', 1: '#ff5500'}
};

const form = document.getElementById('panel');
const input = id => document.getElementById(id);

const gradientSelect = input('gradient');
for (const name of Object.keys(gradients)) gradientSelect.add(new Option(name, name));

const map = new L.Map('map').setView([48.1486, 17.1077], 14);
new L.TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

let tracks = [];
let added = 0;
let raw = null;

const layer = new L.PathHeatLayer([], readOptions()).addTo(map);
setData();
fitTracks();
showForm();

form.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'count' || id === 'seed') {
        added = 0;
        setData();
    } else if (id === 'weights') {
        setData(false);
    } else if (id === 'raw') {
        showRaw();
    } else if (id === 'dim') {
        input('map').classList.toggle('dim', e.target.checked);
    } else if (id === 'visible') {
        if (e.target.checked) layer.addTo(map); else layer.remove();
    } else {
        const options = readOptions();
        if (options) layer.setOptions(options);
    }
    showForm();
});
form.addEventListener('submit', e => e.preventDefault());

input('add').addEventListener('click', () => {
    const [track] = generateTracks({count: 1, seed: seed() * 100000 + ++added});
    tracks.push(track);
    // the layer keeps the array it was given and addLatLngs pushes to it
    layer.addLatLngs(withWeight(track, tracks.length - 1));
    showRaw();
});

input('fit').addEventListener('click', fitTracks);

/** Zooms to the tracks, keeping them clear of the panel: beside the map on wide screens, below it on narrow ones. */
function fitTracks() {
    const panel = form.getBoundingClientRect();
    const below = matchMedia('(max-width: 600px)').matches;
    const right = below ? 10 : panel.width + 20;
    const bottom = below ? panel.height + 20 : 10;
    map.fitBounds(layer.getBounds(), {paddingTopLeft: [10, 10], paddingBottomRight: [right, bottom]});
}

input('collapse').addEventListener('click', (e) => {
    const collapsed = form.classList.toggle('collapsed');
    e.target.textContent = collapsed ? 'Show' : 'Hide';
    e.target.setAttribute('aria-expanded', String(!collapsed));
});

function seed() {
    return Math.max(1, Math.round(Number(input('seed').value)) || 1);
}

/** Sets the layer's paths; with `generate`, makes new tracks first. */
function setData(generate = true) {
    if (generate) tracks = generateTracks({count: Number(input('count').value), seed: seed()});
    layer.setLatLngs(tracks.map(withWeight));
    showRaw();
}

/** The track as the layer gets it: with a weight of 1–3 when weights are on. */
function withWeight(track, index) {
    if (!input('weights').checked) return track;
    // the same track keeps its weight when weights are turned off and on again
    return {latlngs: track, weight: 1 + (index * 7919 % 3)};
}

function showRaw() {
    raw?.remove();
    raw = input('raw').checked ?
        new L.Polyline(tracks, {color: '#fff', weight: 1, opacity: 0.5, interactive: false, renderer: new L.Canvas()})
            .addTo(map) :
        null;
}

/** The layer options the form describes, or undefined if a number field is not valid. */
function readOptions() {
    const number = id => Number(input(id).value);
    const style = input('style').value;
    const width = number('width');
    const maxValue = number('maxValue');
    if (!(width >= 0) || !(maxValue > 0)) return undefined;

    const maxMode = input('max').value;
    const max = maxMode === 'auto' ? 'auto' : maxMode === 'fixed' ? maxValue :
        {from: maxMode, percentile: number('percentile')};
    const exponent = number('exponent');
    return {
        style,
        styleOptions: {
            smooth: {blur: number('blur')},
            pixel: {cellSize: number('cellSize')},
            hexbin: {hexSize: number('hexSize')}
        }[style],
        width,
        widthUnit: input('widthUnit').value,
        gradient: gradients[gradientSelect.value],
        minOpacity: number('minOpacity'),
        max,
        scale: input('scale').value === 'power' ? (count, max) => (count / max) ** exponent : input('scale').value
    };
}

/** Shows the rows that apply, the slider values and the code. */
function showForm() {
    const style = input('style').value;
    const maxMode = input('max').value;
    const scale = input('scale').value;
    for (const row of form.querySelectorAll('[data-style]')) row.classList.toggle('hidden', row.dataset.style !== style);
    for (const row of form.querySelectorAll('[data-max]')) {
        row.classList.toggle('hidden', !row.dataset.max.split(' ').includes(maxMode));
    }
    for (const row of form.querySelectorAll('[data-scale]')) row.classList.toggle('hidden', row.dataset.scale !== scale);
    for (const output of form.querySelectorAll('output')) output.value = input(output.htmlFor.value).value;

    input('code').textContent = code();
}

/** The code that makes the layer shown. */
function code() {
    const options = readOptions();
    if (!options) return '// fix the invalid number';
    const exponent = input('exponent').value;
    const lines = Object.entries(options).map(([key, value]) => `    ${key}: ${
        typeof value === 'function' ? `(count, max) => (count / max) ** ${exponent}` : literal(value)
    }`);
    return `new L.PathHeatLayer(tracks, {\n${lines.join(',\n')}\n}).addTo(map);`;
}

function literal(value) {
    if (typeof value === 'string') return `'${value}'`;
    if (typeof value !== 'object') return String(value);
    // integer keys come first in an object, so sort the gradient stops
    const entries = Object.entries(value).sort(([a], [b]) => a - b).map(([key, v]) => `${key}: ${literal(v)}`);
    return `{${entries.join(', ')}}`;
}
