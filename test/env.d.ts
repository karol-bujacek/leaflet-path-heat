declare module 'vitest' {
    export interface ProvidedContext {
        // the first characters of L.version in the test project, e.g. '2.'
        leafletVersion: string;
    }
}

export {};
