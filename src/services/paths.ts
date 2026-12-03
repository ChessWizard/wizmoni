import { isAbsolute, join, resolve } from 'node:path';

/**
 * Where wizmoni keeps local backups and the assistant's working folder. These paths are
 * known only at run time, so the build's file tracing is told to leave them alone;
 * otherwise it copies the whole project, local backups included, into the server output.
 */
export function wizmoniHome(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.WIZMONI_HOME || '.wizmoni');
}

export function underHome(...parts: string[]): string {
  return join(/*turbopackIgnore: true*/ wizmoniHome(), ...parts);
}

export function resolveTargetPath(path: string): string {
  return isAbsolute(path) ? path : underHome(path);
}

/** The address people open wizmoni at, for links in messages sent elsewhere. */
export function publicUrl(path = ''): string | undefined {
  const base = process.env.WIZMONI_URL?.replace(/\/$/, '');
  return base ? `${base}${path}` : undefined;
}
