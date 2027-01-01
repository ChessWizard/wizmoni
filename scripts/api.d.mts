/** Types for scripts/api.mjs, which builds and runs the API server. */
export declare const ENTRY: string;
export declare const BUILT: string;
export declare const OPENAPI: string;
export declare function inputOptions(entry?: string, root?: string): object;
export declare function bundle(entry: string, file: string): Promise<{ code: string; moduleIds: string[]; imports: string[] }>;
export declare function openApiText(): Promise<string>;
