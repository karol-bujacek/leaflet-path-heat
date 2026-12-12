import {defineConfig} from 'rolldown';
import pkg from '../package.json' with {type: 'json'};

const banner = `/* @preserve
 * leaflet-path-heat ${pkg.version}, a Leaflet heatmap of paths. https://github.com/karol-bujacek/leaflet-path-heat
 * (c) 2026 pieni koira, s.r.o. (https://www.koira.sk)
 * (c) 2026 Volodymyr Agafonkin (inherited from Leaflet.heat, https://github.com/Leaflet/Leaflet.heat)
 */`;

export default defineConfig({
    input: './src/index.ts',
    external: ['leaflet'],
    // keep the minifier from emitting syntax newer than what the sources may use
    transform: {target: 'es2022'},
    output: {
        file: './dist/leaflet-path-heat.js',
        postBanner: banner,
        minify: true,
        comments: false,
        sourcemap: true
    }
});
