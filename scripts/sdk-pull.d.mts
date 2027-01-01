export const SHIPPED: string;
export const LIST: string;
export function hashOf(content: string | Uint8Array): string;
export function listOf(version: string, files: readonly { path: string; name: string; size: number; hash: string }[]): string;
