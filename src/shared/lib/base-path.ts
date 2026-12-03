/**
 * The path wizmoni is served under, such as /wizmoni, or '' at the root. Next.js adds it to
 * links, navigation and redirects by itself; a URL written out by hand (a fetch, an image,
 * an icon, a link shown to be copied) goes through withBasePath.
 */
export const BASE_PATH: string = process.env.NEXT_PUBLIC_WIZMONI_BASE_PATH ?? '';

export function withBasePath(path: string): string {
  return path.startsWith('/') && !path.startsWith('//') ? `${BASE_PATH}${path}` : path;
}
