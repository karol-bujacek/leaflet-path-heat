declare module 'vitest' {
    export interface ProvidedContext {
        // the first characters of L.version in the test project, e.g. '2.'
        leafletVersion: string;
        // the global (IIFE) build, made in memory by test/global-build.setup.js
        globalBuild: string;
        // Leaflet's own global scripts, by leafletVersion
        leafletGlobal: Record<string, string>;
    }
}

export {};
