import { parseRange, rangeText } from '../../net/cidr';
import type { ProxyEngine } from '../../resources/kinds';
import type { MountedPlace, ProxyFiles } from './model';
import { OWN_NAME, blockedRanges, locksOf, normalPath, ownBlock, withoutOwnBlock } from './model';
import { traefikConfig } from './traefik';

export interface KubeContainer {
  name: string;
  image?: string;
  command?: string[];
  args?: string[];
  env?: { name: string; value?: string }[];
  volumeMounts?: { name: string; mountPath: string; subPath?: string }[];
}

interface MapSource {
  name?: string;
  items?: { key: string; path: string }[];
}

export interface KubeVolume {
  name?: string;
  configMap?: MapSource;
  projected?: { sources?: { configMap?: MapSource }[] };
}

export interface MapPlace {
  map: string;
  key: string | null;
  path: string;
}

export type KubeWay = { way: 'block-cidrs' | 'http-snippets'; namespace: string; map: string } | { way: 'routes'; namespace: string; ingressClass: string } | { way: 'files' };

export const OURS_ANNOTATION = 'wizmoni/blocked-addresses';
export const RESTART_ANNOTATION = 'wizmoni/blocked-addresses-changed';
const IMAGE_NGINX = 'http {\n    include /etc/nginx/conf.d/*.conf;\n}\n';

function named(value: string, namespace: string): { namespace: string; map: string } {
  const [first, ...rest] = value.replace(/\$\(([A-Z_]+)\)/g, namespace).split('/');
  return rest.length ? { namespace: first, map: rest.join('/') } : { namespace, map: first };
}

/** How the addresses reach this workload: a setting its controller reads, Traefik's own objects, or the files a ConfigMap mounts. */
export function kubeWay(container: KubeContainer, engine: ProxyEngine, namespace: string): KubeWay {
  const words = [...(container.command ?? []), ...(container.args ?? [])];
  const value = (flag: RegExp) => words.map((word) => flag.exec(word)?.[1]).find(Boolean);
  if (engine === 'nginx' || engine === 'nginx_plus') {
    const community = words.some((word) => /nginx-ingress-controller/.test(word)) || /ingress-nginx/.test(container.image ?? '');
    const map = community ? value(/^--configmap=(.+)$/) : undefined;
    if (map) return { way: 'block-cidrs', ...named(map, namespace) };
    const other = value(/^-{1,2}nginx-configmaps=(.+)$/);
    if (other) return { way: 'http-snippets', ...named(other, namespace) };
  }
  if (engine === 'traefik' && words.some((word) => /^--providers\.kubernetescrd(=true|\.|$)/i.test(word))) {
    const read = value(/^--providers\.kubernetescrd\.namespaces=(.+)$/i)?.split(',').map((item) => item.trim()).filter(Boolean) ?? [];
    return { way: 'routes', namespace: !read.length || read.includes(namespace) ? namespace : read[0], ingressClass: value(/^--providers\.kubernetescrd\.ingressclass=(.+)$/i) ?? '' };
  }
  return { way: 'files' };
}

export function mapPlaces(container: KubeContainer, volumes: readonly KubeVolume[]): MapPlace[] {
  const out: MapPlace[] = [];
  for (const mount of container.volumeMounts ?? []) {
    const volume = volumes.find((item) => item.name === mount.name);
    const sources = volume?.configMap ? [volume.configMap] : (volume?.projected?.sources ?? []).map((source) => source.configMap).filter((source): source is MapSource => Boolean(source));
    const alone = sources.length === 1 && Boolean(volume?.configMap);
    for (const source of sources) {
      if (!source.name) continue;
      if (mount.subPath) {
        const item = source.items?.find((entry) => entry.path === mount.subPath);
        out.push({ map: source.name, key: item?.key ?? mount.subPath, path: normalPath(mount.mountPath) });
      } else if (source.items?.length) for (const item of source.items) out.push({ map: source.name, key: item.key, path: normalPath(`${mount.mountPath}/${item.path}`) });
      else out.push({ map: source.name, key: alone ? null : '', path: normalPath(mount.mountPath) });
    }
  }
  return out;
}

export function mapKeyOf(places: readonly MapPlace[], path: string): { map: string; key: string } | null {
  const file = places.find((place) => place.key && place.path === path);
  if (file) return { map: file.map, key: file.key! };
  const folder = places.find((place) => place.key === null && path.startsWith(`${place.path}/`) && !path.slice(place.path.length + 1).includes('/'));
  return folder ? { map: folder.map, key: path.slice(folder.path.length + 1) } : null;
}

/** The files of a workload as its container sees them, read from the ConfigMaps it mounts. */
export function kubeFiles(container: KubeContainer, places: readonly MapPlace[], maps: Readonly<Record<string, Record<string, string>>>, engine: ProxyEngine): { source: ProxyFiles; assumed: boolean } {
  const files = new Map<string, string>();
  const folders = new Set<string>();
  const mounts: MountedPlace[] = [];
  for (const place of places) {
    const data = maps[place.map] ?? {};
    if (place.key) {
      if (data[place.key] !== undefined) files.set(place.path, data[place.key]);
      mounts.push({ path: place.path, writable: true });
      continue;
    }
    folders.add(place.path);
    for (const [key, text] of Object.entries(data)) if (place.key === null || !files.has(`${place.path}/${key}`)) files.set(`${place.path}/${key}`, text);
    mounts.push({ path: place.path, writable: place.key === null });
  }
  const assumed = (engine === 'nginx' || engine === 'nginx_plus') && !files.has('/etc/nginx/nginx.conf') && folders.has('/etc/nginx/conf.d');
  if (assumed) files.set('/etc/nginx/nginx.conf', IMAGE_NGINX);
  const env = Object.fromEntries((container.env ?? []).flatMap((item) => (item.value === undefined ? [] : [[item.name, item.value]])));
  return { source: { files, folders, command: [...(container.command ?? []), ...(container.args ?? [])], env, locked: locksOf(mounts, true), restarts: true }, assumed };
}

const entriesOf = (text: string | undefined) => (text ?? '').split(',').map((item) => item.trim()).filter(Boolean);
const plainEntry = (text: string) => {
  const range = parseRange(text);
  return range ? rangeText(range) : text;
};

/** The controller's own list with our addresses in it: entries other people wrote stay, and ours are remembered so that only they are taken out again. */
export function mergedCidrs(present: string | undefined, earlier: string | undefined, addresses: readonly string[]): { value: string; ours: string } {
  const before = new Set(entriesOf(earlier).map(plainEntry));
  const theirs = entriesOf(present).filter((item) => !before.has(plainEntry(item)));
  const known = new Set(theirs.map(plainEntry));
  const ours = blockedRanges(addresses).filter((range) => !known.has(range));
  return { value: [...theirs, ...ours].join(','), ours: ours.join(',') };
}

export function mergedSnippet(present: string | undefined, addresses: readonly string[]): string {
  const plain = withoutOwnBlock(present ?? '');
  const ranges = blockedRanges(addresses);
  if (!ranges.length) return plain;
  return `${plain ? plain.replace(/\n*$/, '\n') : ''}${ownBlock(ranges.map((range) => `deny ${range};`))}`;
}

export interface KubeObject {
  path: string;
  name: string;
  body: Record<string, unknown>;
}

const TRAEFIK_API = 'traefik.io/v1alpha1';

export function traefikObjects(namespace: string, addresses: readonly string[], ingressClass = ''): KubeObject[] {
  const base = `/apis/${TRAEFIK_API}/namespaces/${encodeURIComponent(namespace)}`;
  const labels = { 'app.kubernetes.io/managed-by': 'wizmoni' };
  const { http } = traefikConfig(addresses) as { http?: { routers: Record<string, { rule: string; priority: number; tls?: object }>; middlewares: Record<string, object> } };
  const object = (kind: string, plural: string, name: string, spec: Record<string, unknown>): KubeObject => ({ path: `${base}/${plural}/${name}`, name: `${kind} ${name}`, body: { apiVersion: TRAEFIK_API, kind, metadata: { name, namespace, labels, ...(ingressClass ? { annotations: { 'kubernetes.io/ingress.class': ingressClass } } : {}) }, spec } });
  return [
    object('Middleware', 'middlewares', OWN_NAME, http?.middlewares[OWN_NAME] ? { ...http.middlewares[OWN_NAME] } : {}),
    ...[OWN_NAME, `${OWN_NAME}-tls`].map((name) => {
      const router = http?.routers[name];
      return object('IngressRoute', 'ingressroutes', name, {
        routes: [{ kind: 'Rule', match: router?.rule ?? '', priority: router?.priority ?? 0, middlewares: [{ name: OWN_NAME }], services: [{ kind: 'TraefikService', name: 'noop@internal' }] }],
        ...(name === OWN_NAME ? {} : { tls: {} }),
      });
    }),
  ];
}
