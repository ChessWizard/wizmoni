/** Types for the base path helper shared by next.config.ts, the entrypoint and the tests. */
export declare const PLACEHOLDER: string;
export declare const MARKER: string;
export declare function normalizeBasePath(value: string | undefined | null): string;
export declare function rewriteText(text: string, basePath: string): string;
export declare function applyBasePath(root: string, basePath: string): { result: 'applied' | 'unchanged' | 'unbuilt'; files: number; left: string[] };
