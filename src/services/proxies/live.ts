import { readTree } from '@/core/hosts/tar';
import { nginxUnread } from '@/core/proxies/blocking/nginx';
import type { MountedPlace, ProxyFiles } from '@/core/proxies/blocking/model';
import { flagValues, joinPath, locksOf, treeOf } from '@/core/proxies/blocking/model';
import { traefikFiles } from '@/core/proxies/blocking/traefik';
import { CONFIG_DIRS } from '@/core/proxies/config';
import type { ProxyConfig, ProxyEngine } from '@/core/resources/kinds';
import type { DockerInspect } from '@/services/docker/engine';
import { containersOf, dockerInspect, dockerRaw } from '@/services/docker/engine';
import type { Reachable } from '@/services/hosts/access';
import { HttpError } from '@/services/net/http';

const FILE_LIMIT = 4 * 1024 * 1024;
const MORE_FOLDERS = 12;

type Tree = Parameters<typeof treeOf>[0][number];

export interface LiveProxy {
  id: string;
  name: string;
  version: string;
  startedAt: string;
  restarts: number;
  source: ProxyFiles;
  kept: (path: string) => boolean;
}

async function treeAt(target: Reachable, id: string, root: string): Promise<Tree | null> {
  try {
    const { files, folders, links } = readTree(await dockerRaw(target.docker!, target.platformSecret, `/containers/${encodeURIComponent(id)}/archive?path=${encodeURIComponent(root)}`, 30_000));
    const texts = files.filter((file) => file.size <= FILE_LIMIT && !file.data.includes(0)).map((file) => ({ path: file.path, text: new TextDecoder().decode(file.data) }));
    return { root, files: texts, folders, links };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

function covered(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => path === root || path.startsWith(`${root}/`));
}

function namedPlaces(engine: ProxyEngine, command: readonly string[]): string[] {
  switch (engine) {
    case 'nginx':
    case 'nginx_plus':
      return flagValues(command, '-c').map((path) => joinPath('/etc/nginx', path));
    case 'haproxy':
      return flagValues(command, '-f').map((path) => joinPath('/', path));
    case 'apache':
      return flagValues(command, '-f').filter((path) => path.startsWith('/'));
    default:
      return [];
  }
}

function mountsOf(inspect: DockerInspect): MountedPlace[] {
  const mounts = (inspect.Mounts ?? []).map((mount) => ({ path: mount.Destination, writable: mount.RW !== false && mount.Type !== 'tmpfs' }));
  return [...mounts, ...Object.keys(inspect.HostConfig?.Tmpfs ?? {}).map((path) => ({ path, writable: false }))];
}

function versionOf(inspect: DockerInspect): string {
  const label = inspect.Config?.Labels?.['org.opencontainers.image.version'] ?? '';
  const tag = /:([^:/@]+)(?:@|$)/.exec(inspect.Config?.Image ?? '')?.[1] ?? '';
  return /^v?(\d+\.\d+)/.exec(label)?.[1] ?? /^v?(\d+\.\d+)/.exec(tag)?.[1] ?? '';
}

function environment(inspect: DockerInspect): Record<string, string> {
  return Object.fromEntries((inspect.Config?.Env ?? []).map((line) => [line.slice(0, Math.max(0, line.indexOf('='))), line.slice(line.indexOf('=') + 1)]));
}

async function liveProxy(target: Reachable, engine: ProxyEngine, id: string): Promise<LiveProxy> {
  const inspect = await dockerInspect(target.docker!, target.platformSecret, id);
  const command = [inspect.Path ?? '', ...(inspect.Args ?? [])].filter(Boolean);
  const env = environment(inspect);
  const mounts = mountsOf(inspect);
  const locked = locksOf(mounts, inspect.HostConfig?.ReadonlyRootfs === true);
  const roots: string[] = [];
  const trees: Tree[] = [];
  const read = async (places: readonly string[]) => {
    const fresh = [...new Set(places)].filter((place) => !covered(place, roots)).slice(0, MORE_FOLDERS);
    roots.push(...fresh);
    for (const tree of await Promise.all(fresh.map((place) => treeAt(target, id, place)))) if (tree) trees.push(tree);
    return { ...treeOf(trees), command, env, locked };
  };
  let source = await read([...CONFIG_DIRS[engine], ...namedPlaces(engine, command)]);
  if (engine === 'nginx' || engine === 'nginx_plus') source = await read(nginxUnread(source));
  if (engine === 'traefik') {
    const { folder } = traefikFiles(source);
    if (folder) source = await read([joinPath('/', folder)]);
  }
  return {
    id,
    name: (inspect.Name ?? '').replace(/^\//, '') || id.slice(0, 12),
    version: versionOf(inspect),
    startedAt: inspect.State?.StartedAt ?? '',
    restarts: inspect.RestartCount ?? 0,
    source,
    kept: (path) => mounts.some((mount) => mount.writable && covered(path, [mount.path.replace(/\/$/, '')])),
  };
}

/** Every running container of a proxy with its configuration as the program inside sees it: nothing masked, so it never leaves the server. */
export async function liveProxies(target: Reachable): Promise<LiveProxy[]> {
  const { engine } = target.config as ProxyConfig;
  const running = (await containersOf(target.docker!, target.platformSecret)).filter((container) => container.State === 'running');
  return Promise.all(running.map((container) => liveProxy(target, engine, container.Id)));
}
