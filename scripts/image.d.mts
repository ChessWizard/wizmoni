/** Types for scripts/image.mjs, which builds and publishes the image. */
export declare const PLATFORMS: string[];
export declare const LOCAL_IMAGE: string;

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export declare function parseVersion(version: string | null | undefined): ParsedVersion | null;
export declare function isImageName(name: string | null | undefined): boolean;
export declare function tagsFor(
  version: string,
  options?: { latest?: 'auto' | boolean; edge?: boolean; sha?: string | null; extra?: string[] },
): string[];
export declare function buildxArguments(options: {
  mode: 'build' | 'publish' | 'check';
  image: string;
  tags: string[];
  platforms: string[];
  metadata: Record<string, string>;
  builder?: string | null;
  buildArgs?: string[];
  cacheFrom?: string[];
  cacheTo?: string[];
  context?: string;
  byDigest?: boolean;
  metadataFile?: string | null;
}): string[];
export declare function imagetoolsArguments(options: { image: string; tags: string[]; digests: string[] }): string[];
export declare function digestsIn(dir: string): string[];
export declare function digestOf(metadata: Record<string, unknown> | null | undefined): string;
export declare function main(argv: string[]): number;
