import { isAbsolute, join, resolve } from 'node:path';
import { BASE_PATH } from '@/shared/lib/base-path';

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

/**
 * The address people open wizmoni at, for links in messages sent elsewhere. WIZMONI_URL may
 * name the base path or leave it out; it is added when missing.
 */
export function publicUrl(path = ''): string | undefined {
  const url = process.env.WIZMONI_URL?.replace(/\/+$/, '');
  if (!url) return undefined;
  return `${BASE_PATH && !namesBasePath(url) ? `${url}${BASE_PATH}` : url}${path}`;
}

function namesBasePath(url: string): boolean {
  try {
    return new URL(url).pathname.replace(/\/+$/, '').endsWith(BASE_PATH);
  } catch {
    return false;
  }
}
