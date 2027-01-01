import type { ApiScope } from '../api/keys';
import type { RouteName } from '../api/routes';
import { matchRoute, route } from '../api/routes';

export interface ServerCall {
  name: RouteName;
  /** The address with its query, the way it is sent on. */
  path: string;
  scope: ApiScope | null;
  isRead: boolean;
  once: boolean;
}

const BASE = 'http://api.invalid';

/** Which address of the API a call of the simulator goes to; null when it is none that takes a secret key, or belongs to another bot. */
export function serverCall(botId: string, method: string, path: string): ServerCall | null {
  if (!path.startsWith('/v1/') || path.length > 4_000) return null;
  let asked: URL;
  try {
    asked = new URL(path, BASE);
  } catch {
    return null;
  }
  if (asked.origin !== BASE) return null;
  const found = matchRoute(method, asked.pathname);
  if (!found || !('name' in found)) return null;
  const { auth, scope, once } = route(found.name);
  if (auth !== 'secret') return null;
  if ('botId' in found.params && found.params.botId !== botId) return null;
  return { name: found.name, path: `${asked.pathname}${asked.search}`, scope: scope ?? null, isRead: method === 'GET', once: Boolean(once) };
}
