import {readFile} from 'node:fs/promises';
import {build} from 'rolldown';
import configs from '../build/rolldown.config.js';

const read = path => readFile(new URL(`../node_modules/${path}`, import.meta.url), 'utf8');

// builds the global (IIFE) bundle in memory from the real config, so the test needs no `npm run build` first,
// and hands it to the tests together with the matching Leaflet global scripts
export default async function setup({provide}) {
    const config = configs.find(c => c.output.format === 'iife');
    const {output} = await build({...config, output: {...config.output, file: undefined}, write: false});

    provide('globalBuild', output[0].code);
    provide('leafletGlobal', {
        '1.9.': await read('leaflet-v1/dist/leaflet.js'),
        '2.': await read('leaflet/dist/leaflet-global.js')
    });
}
