import {includeIgnoreFile} from '@eslint/compat';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'eslint/config';
import config from 'eslint-config-mourner';
import baselineJs from 'eslint-plugin-baseline-js';
import tseslint from 'typescript-eslint';

export default defineConfig([
    ...config,
    includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
    {
        files: ['**/*.ts'],
        extends: [tseslint.configs.recommended]
    },
    {
        files: ['src/**/*.ts'],
        plugins: {'baseline-js': baselineJs},
        rules: {
            'baseline-js/use-baseline': ['error', {
                available: 2022, // same fixed floor as Leaflet (Safari 15.4+)
                includeWebApis: {preset: 'auto'},
                includeJsBuiltins: {preset: 'auto'}
            }]
        }
    }
]);
