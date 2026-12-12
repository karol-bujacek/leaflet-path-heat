// Generated sample tracks for the demo. They come from a seeded random generator, not from real recordings, so
// they are part of this repository and under its license (BSD-2-Clause).
//
// A jittered grid of streets with a few faster main roads is laid over the area; each track is the cheapest route
// between two crossings (some of them round trips), with the street costs varied per track and a few meters of GPS
// noise. Busy streets get many tracks, side streets few.

/** A small seeded random generator (mulberry32), so that the same seed gives the same tracks. */
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A normally distributed number (Box-Muller). */
function gaussian(rand) {
    return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

const METERS_PER_DEGREE = 111320;

/**
 * Generates tracks around `center`.
 *
 * @param {object} options
 * @param {number} options.count Number of tracks.
 * @param {number} [options.seed] Seed of the generator.
 * @param {[number, number]} [options.center] Center of the area, [lat, lng].
 * @returns {Array<Array<[number, number]>>} The tracks, each an array of [lat, lng].
 */
export function generateTracks({count, seed = 1, center = [48.1486, 17.1077]}) {
    const rand = random(seed);
    const cols = 16;
    const rows = 12;
    const spacing = 350; // meters between crossings
    const lngScale = METERS_PER_DEGREE * Math.cos(center[0] * Math.PI / 180);

    // crossings, in meters from the center
    const nodes = [];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            nodes.push({
                x: (c - (cols - 1) / 2) * spacing + (rand() - 0.5) * spacing * 0.5,
                y: (r - (rows - 1) / 2) * spacing + (rand() - 0.5) * spacing * 0.5
            });
        }
    }

    // streets: neighbours on the grid, some missing, some diagonal; a few rows and columns are main roads
    const mainRows = new Set([2, 6, 9]);
    const mainCols = new Set([3, 8, 12]);
    const edges = nodes.map(() => []);
    const link = (a, b, main) => {
        const length = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
        const cost = length * (main ? 0.6 : 1 + rand() * 0.4);
        edges[a].push({to: b, cost});
        edges[b].push({to: a, cost});
    };
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const i = r * cols + c;
            if (c + 1 < cols && (mainRows.has(r) || rand() > 0.12)) link(i, i + 1, mainRows.has(r));
            if (r + 1 < rows && (mainCols.has(c) || rand() > 0.12)) link(i, i + cols, mainCols.has(c));
            if (c + 1 < cols && r + 1 < rows && rand() < 0.08) link(i, i + cols + 1, false);
        }
    }

    // places many tracks start or end at
    const hubs = Array.from({length: 5}, () => Math.floor(rand() * nodes.length));
    const pickNode = () => rand() < 0.4 ? hubs[Math.floor(rand() * hubs.length)] : Math.floor(rand() * nodes.length);

    const tracks = [];
    while (tracks.length < count) {
        const from = pickNode();
        const to = pickNode();
        if (from === to) continue;

        const noise = new Float64Array(nodes.length).map(() => 0.7 + rand() * 0.6);
        const route = cheapestRoute(edges, from, to, noise);
        if (!route) continue;
        if (rand() < 0.25) route.push(...cheapestRoute(edges, to, from, noise).slice(1));

        tracks.push(toTrack(route.map(i => nodes[i]), rand, center, lngScale));
    }
    return tracks;
}

/** Dijkstra over the streets, with each crossing's outgoing costs scaled by `noise`. */
function cheapestRoute(edges, from, to, noise) {
    const cost = new Float64Array(edges.length).fill(Infinity);
    const previous = new Int32Array(edges.length).fill(-1);
    const done = new Uint8Array(edges.length);
    cost[from] = 0;

    for (;;) {
        let node = -1;
        for (let i = 0; i < edges.length; i++) {
            if (!done[i] && cost[i] < Infinity && (node < 0 || cost[i] < cost[node])) node = i;
        }
        if (node < 0) return null;
        if (node === to) break;
        done[node] = 1;
        for (const edge of edges[node]) {
            const next = cost[node] + edge.cost * noise[node];
            if (next < cost[edge.to]) {
                cost[edge.to] = next;
                previous[edge.to] = node;
            }
        }
    }

    const route = [to];
    while (route[0] !== from) route.unshift(previous[route[0]]);
    return route;
}

/** Points every ~20 m along the route, shifted a little to one side and with GPS noise. */
function toTrack(points, rand, center, lngScale) {
    const offset = gaussian(rand) * 3;
    const track = [];
    for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i];
        const b = points[i + 1];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const nx = -(b.y - a.y) / length;
        const ny = (b.x - a.x) / length;
        const steps = Math.max(1, Math.round(length / 20));
        for (let s = 0; s < steps; s++) {
            const t = s / steps;
            const x = a.x + (b.x - a.x) * t + nx * offset + gaussian(rand) * 3;
            const y = a.y + (b.y - a.y) * t + ny * offset + gaussian(rand) * 3;
            track.push(toLatLng(x, y, center, lngScale));
        }
    }
    const last = points[points.length - 1];
    track.push(toLatLng(last.x, last.y, center, lngScale));
    return track;
}

function toLatLng(x, y, center, lngScale) {
    return [
        Math.round((center[0] + y / METERS_PER_DEGREE) * 1e6) / 1e6,
        Math.round((center[1] + x / lngScale) * 1e6) / 1e6
    ];
}
