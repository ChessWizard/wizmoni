import type { ConfigFile } from '@/core/proxies/config';
import { CONFIG_DIRS, maskConfig, maskJson, secretFile, skippedFile, TEXT_LIMIT } from '@/core/proxies/config';
import type { TarEntry } from '@/core/hosts/tar';
import { readTar } from '@/core/hosts/tar';
import type { ProxyConfig, ProxySecret } from '@/core/resources/kinds';
import { dockerGap } from '@/core/docker/errors';
import { MASKED } from '@/core/hosts/mask';
import { describesRemote } from '@/core/remote/model';
import { describeError } from '@/core/format/errors';
import { containersOf, dockerRaw } from '@/services/docker/engine';
import type { Reachable } from '@/services/hosts/access';
import { kubeJson, workloadOf } from '@/services/kubernetes/api';
import { httpCall } from '@/services/net/http';
import { proxyHttp } from './status';

export interface ProxyConfigRead {
  source: 'admin' | 'docker' | 'kubernetes';
  files: ConfigFile[];
  skipped: number;
}

const FILES_MAX = 300;

const ADMIN_PATHS = { caddy: ['/config/'], traefik: ['/api/rawdata', '/api/overview'], envoy: ['/config_dump'] } as const;

function admin(config: ProxyConfig): readonly string[] {
  return config.statusUrl && config.engine in ADMIN_PATHS ? ADMIN_PATHS[config.engine as keyof typeof ADMIN_PATHS] : [];
}

export function proxyConfigReadable(target: Pick<Reachable, 'kind' | 'config' | 'docker' | 'kube'>): boolean {
  return target.kind === 'proxy' && (admin(target.config as ProxyConfig).length > 0 || target.docker !== null || target.kube !== null);
}

function fileOf(path: string, body: string, masked: boolean): ConfigFile {
  const hidden = secretFile(path, body);
  const text = hidden ? '' : body.slice(0, TEXT_LIMIT);
  return { path, text: masked ? maskConfig(text) : text, size: Buffer.byteLength(body), hidden };
}

async function fromAdmin(target: Reachable, paths: readonly string[], masked: boolean): Promise<ConfigFile[]> {
  const config = target.config as ProxyConfig;
  const base = new URL(config.statusUrl);
  const files: ConfigFile[] = [];
  for (const path of paths) {
    const answer = await httpCall(`${base.origin}${path}`, proxyHttp(config, target.secret as ProxySecret));
    if (answer.status < 200 || answer.status >= 300) {
      if (!files.length) throw new Error(`${path} answered ${answer.status}: ${answer.body.trim().slice(0, 160)}`);
      continue;
    }
    const value = JSON.parse(answer.body) as unknown;
    const text = JSON.stringify(masked ? maskJson(value) : value, null, 2);
    files.push({ path, text, size: answer.raw.length, hidden: false });
  }
  return files;
}

interface DockerTree {
  container: string;
  directory: string;
  entries: TarEntry[];
}

async function dockerTree(target: Reachable, wanted: (path: string) => boolean): Promise<DockerTree> {
  const config = target.config as ProxyConfig;
  const containers = await containersOf(target.docker!, target.platformSecret);
  const container = containers.find((item) => item.State === 'running') ?? containers[0];
  if (!container) throw new Error('proxy.error.noContainer');
  let last: unknown = null;
  for (const directory of CONFIG_DIRS[config.engine]) {
    try {
      const archive = await dockerRaw(target.docker!, target.platformSecret, `/containers/${encodeURIComponent(container.Id)}/archive?path=${encodeURIComponent(directory)}`, 30_000);
      const entries = readTar(archive).filter((entry) => wanted(entry.path));
      if (entries.length) return { container: (container.Names?.[0] ?? '').replace(/^\//, '') || container.Id.slice(0, 12), directory, entries };
    } catch (error) {
      last = error;
    }
  }
  if (dockerGap(describeError(last)) === 'oldAgent') throw new Error('platform.gap.oldAgent');
  throw last instanceof Error ? last : new Error('proxy.error.noConfig');
}

async function fromDocker(target: Reachable, masked: boolean): Promise<{ files: ConfigFile[]; skipped: number }> {
  const { directory, entries } = await dockerTree(target, (path) => !skippedFile(path));
  const parent = directory.slice(0, directory.lastIndexOf('/'));
  return { files: entries.slice(0, FILES_MAX).map((entry) => fileOf(`${parent}/${entry.path}`, new TextDecoder().decode(entry.data), masked)), skipped: Math.max(0, entries.length - FILES_MAX) };
}

interface Volume {
  name?: string;
  configMap?: { name?: string };
  projected?: { sources?: { configMap?: { name?: string } }[] };
}

interface NamedMap {
  name: string;
  data: Record<string, string>;
}

async function configMaps(target: Reachable): Promise<NamedMap[]> {
  const workload = await workloadOf(target.kube!, target.platformSecret);
  const volumes = (workload.spec?.template?.spec?.volumes ?? []) as Volume[];
  const names = [...new Set(volumes.flatMap((volume) => [volume.configMap?.name, ...(volume.projected?.sources ?? []).map((source) => source.configMap?.name)]).filter((name): name is string => Boolean(name)))];
  if (!names.length) throw new Error('proxy.error.noConfig');
  const namespace = encodeURIComponent(target.kube!.namespace || 'default');
  return Promise.all(names.slice(0, 20).map((name) => kubeJson<{ data?: Record<string, string> }>(target.kube!, target.platformSecret, `/api/v1/namespaces/${namespace}/configmaps/${encodeURIComponent(name)}`).then((map) => ({ name, data: map.data ?? {} }))));
}

async function fromKubernetes(target: Reachable, masked: boolean): Promise<ConfigFile[]> {
  return (await configMaps(target)).flatMap((map) => Object.entries(map.data).filter(([key]) => !skippedFile(key)).map(([key, body]) => fileOf(`${map.name}/${key}`, body, masked)));
}

export async function readProxyConfig(target: Reachable, masked = true): Promise<ProxyConfigRead> {
  const config = target.config as ProxyConfig;
  const paths = admin(config);
  if (paths.length) return { source: 'admin', files: await fromAdmin(target, paths, masked), skipped: 0 };
  if (target.docker) return { source: 'docker', ...(await fromDocker(target, masked)) };
  if (target.kube) return { source: 'kubernetes', files: await fromKubernetes(target, masked), skipped: 0 };
  throw new Error('proxy.error.noConfig');
}

export interface ProxyCopy {
  source: 'admin' | 'docker' | 'kubernetes';
  container: string;
  directory: string;
  files: { path: string; body: Buffer }[];
  masked: boolean;
  leftOut: string[];
}

const COPY_FILE_LIMIT = 8 * 1024 * 1024;

function textOf(data: Uint8Array): string | null {
  return data.includes(0) ? null : new TextDecoder().decode(data);
}

export async function copyProxyConfig(target: Reachable, masked: boolean): Promise<ProxyCopy> {
  const config = target.config as ProxyConfig;
  if (target.docker) {
    const { container, directory, entries } = await dockerTree(target, (path) => !/\.so(\.\d+)*$/.test(path));
    const root = directory.slice(directory.lastIndexOf('/') + 1);
    const files: ProxyCopy['files'] = [];
    const leftOut: string[] = [];
    const maskedThere = describesRemote(target.docker.host);
    let changed = false;
    for (const entry of entries) {
      const path = entry.path.startsWith(`${root}/`) ? entry.path.slice(root.length + 1) : entry.path;
      const text = textOf(entry.data);
      if (entry.data.length > COPY_FILE_LIMIT || ((masked || maskedThere) && secretFile(path, text ?? ''))) {
        leftOut.push(path);
        continue;
      }
      if (maskedThere && text?.includes(MASKED)) changed = true;
      const body = masked && text !== null ? maskConfig(text) : null;
      if (body !== null && body !== text) changed = true;
      files.push({ path, body: body === null ? Buffer.from(entry.data) : Buffer.from(body) });
    }
    return { source: 'docker', container, directory, files, masked: changed || leftOut.length > 0, leftOut };
  }
  if (target.kube) {
    const namespace = target.kube.namespace || 'default';
    let changed = false;
    const files = (await configMaps(target)).map(({ name, data }) => {
      const shown = masked ? Object.fromEntries(Object.entries(data).map(([key, text]) => [key, secretFile(key, text) ? '' : maskConfig(text)])) : data;
      if (JSON.stringify(shown) !== JSON.stringify(data)) changed = true;
      return { path: `${name}.json`, body: Buffer.from(`${JSON.stringify({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace }, data: shown }, null, 2)}\n`) };
    });
    return { source: 'kubernetes', container: '', directory: '', files, masked: changed, leftOut: [] };
  }
  const paths = admin(config);
  if (!paths.length) throw new Error('proxy.error.noConfig');
  const plain = await fromAdmin(target, paths, false);
  const shown = masked ? await fromAdmin(target, paths, true) : plain;
  const nameOf = (path: string) => (path === '/config/' ? 'config.json' : `${path.replace(/^\/+|\/+$/g, '').replace(/\//g, '-')}.json`);
  return { source: 'admin', container: '', directory: '', files: shown.map((file) => ({ path: nameOf(file.path), body: Buffer.from(`${file.text}\n`) })), masked: JSON.stringify(plain) !== JSON.stringify(shown), leftOut: [] };
}
