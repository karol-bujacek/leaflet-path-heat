import {defineConfig} from 'rolldown';
import pkg from '../package.json' with {type: 'json'};

const banner = `/* @preserve
 * leaflet-path-heat ${pkg.version}, a Leaflet heatmap of paths. https://github.com/karol-bujacek/leaflet-path-heat
 * (c) 2026 pieni koira, s.r.o. (https://www.koira.sk)
 * (c) 2026 Volodymyr Agafonkin (inherited from Leaflet.heat, https://github.com/Leaflet/Leaflet.heat)
 */`;

/** @type {import('rolldown').OutputOptions} */
const commonOptions = {
    postBanner: banner,
    minify: true,
    comments: false,
    sourcemap: true
};

// keep the minifier from emitting syntax newer than what the sources may use
const transform = {target: 'es2022'};

export default defineConfig([
    {
        input: './src/index.ts',
        external: ['leaflet'],
        transform,
        output: {
            ...commonOptions,
            file: './dist/leaflet-path-heat.js'
        }
    },
    {
        input: './build/global.js',
        external: ['leaflet'],
        transform,
        output: {
            ...commonOptions,
            file: './dist/leaflet-path-heat-global.js',
            format: 'iife',
            globals: {leaflet: 'L'}
        }
    }
]);
