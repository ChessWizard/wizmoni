import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readTree } from '@/core/hosts/tar';

export type Answer = { status?: number; json?: unknown; body?: string | Buffer; headers?: Record<string, string> };

/** One small HTTP server on this machine that a test answers for. */
export abstract class FakeServer {
  readonly calls: string[] = [];
  private server: Server | null = null;

  async start(port = 0): Promise<void> {
    this.server = createServer((request, response) => void this.serve(request, response));
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  get port(): number {
    return (this.server!.address() as AddressInfo).port;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  protected abstract answer(method: string, url: URL, body: Buffer, request: IncomingMessage): Answer;

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    let answer: Answer;
    try {
      answer = this.answer(request.method ?? 'GET', new URL(request.url ?? '/', this.url), Buffer.concat(parts), request);
    } catch (error) {
      answer = { status: 500, json: { message: String(error) } };
    }
    const body = answer.json === undefined ? (answer.body ?? '') : JSON.stringify(answer.json);
    response.writeHead(answer.status ?? 200, { 'content-type': answer.json === undefined ? 'application/octet-stream' : 'application/json', ...answer.headers });
    response.end(body);
  }
}

function tarEntry(name: string, type: '0' | '2' | '5', data: Buffer, link = ''): Buffer {
  const block = Buffer.alloc(512);
  const octal = (value: number, length: number) => `${value.toString(8).padStart(length - 1, '0')}\0`;
  block.write(name, 0, 'utf8');
  block.write(octal(0o644, 8), 100);
  block.write(octal(data.length, 12), 124);
  block.write('        ', 148);
  block.write(type, 156);
  block.write(link, 157, 'utf8');
  block.write('ustar\0', 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  const rest = data.length % 512;
  return Buffer.concat([block, data, Buffer.alloc(rest ? 512 - rest : 0)]);
}

function framed(text: string): Buffer {
  const body = Buffer.from(text);
  const head = Buffer.alloc(8);
  head[0] = 1;
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}

export interface FakeContainer {
  id: string;
  name: string;
  service: string;
  image: string;
  command: string[];
  env: string[];
  files: Map<string, string>;
  folders: Set<string>;
  links: Map<string, string>;
  mounts: { Type: string; Destination: string; RW: boolean }[];
  sealed: boolean;
  running: boolean;
  startedAt: string;
  live: Map<string, string>;
  runs: (command: string[], container: FakeContainer) => { code: number; output: string } | null;
  signalled: (signal: string, container: FakeContainer) => void;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

/** A Docker engine with containers that have files, programs and signals, spoken to over HTTP like the real one. */
export class FakeDocker extends FakeServer {
  readonly containers: FakeContainer[] = [];
  private readonly execs = new Map<string, { container: FakeContainer; command: string[]; user: string; code: number }>();

  add(input: Partial<Omit<FakeContainer, 'files' | 'folders'>> & { name: string; command: string[]; files: Record<string, string>; folders?: string[] }): FakeContainer {
    const files = new Map(Object.entries(input.files));
    const folders = new Set(input.folders ?? []);
    for (const path of [...files.keys(), ...folders]) for (let at = parentOf(path); at !== '/'; at = parentOf(at)) folders.add(at);
    const container: FakeContainer = {
      id: `${input.name}-0123456789ab`,
      service: '',
      image: '',
      env: [],
      links: new Map(),
      mounts: [],
      sealed: false,
      running: true,
      startedAt: '2026-12-30T08:00:00Z',
      runs: () => null,
      signalled: (_signal, self) => {
        self.live = new Map(self.files);
      },
      ...input,
      files,
      folders,
      live: new Map(files),
    };
    this.containers.push(container);
    return container;
  }

  private writable(container: FakeContainer, path: string): boolean {
    const mount = [...container.mounts].sort((a, b) => b.Destination.length - a.Destination.length).find((item) => path === item.Destination || path.startsWith(`${item.Destination}/`));
    return mount ? mount.RW : !container.sealed;
  }

  private run(container: FakeContainer, command: string[], user: string): { code: number; output: string } {
    const [program, ...words] = command;
    if (program === 'rm') {
      const path = words[words.length - 1];
      if (!this.writable(container, path) || user !== '0') return { code: 1, output: `rm: ${path}: Read-only file system\n` };
      container.files.delete(path);
      return { code: 0, output: '' };
    }
    if (program === 'cp') {
      const [from, to] = words;
      if (!this.writable(container, to) || user !== '0') return { code: 1, output: `cp: ${to}: Permission denied\n` };
      container.files.set(to, container.files.get(from) ?? '');
      return { code: 0, output: '' };
    }
    return container.runs(command, container) ?? { code: 126, output: `exec: "${program}": executable file not found in $PATH\n` };
  }

  private archive(container: FakeContainer, root: string): Answer {
    if (!container.files.has(root) && !container.folders.has(root)) return { status: 404, json: { message: `Could not find the file ${root}` } };
    const start = parentOf(root) === '/' ? '/' : `${parentOf(root)}/`;
    const inside = (path: string) => path === root || path.startsWith(`${root}/`);
    const parts: Buffer[] = [];
    for (const folder of [...container.folders].filter(inside).sort()) parts.push(tarEntry(`${folder.slice(start.length)}/`, '5', Buffer.alloc(0)));
    for (const [path, text] of container.files) if (inside(path)) parts.push(tarEntry(path.slice(start.length), '0', Buffer.from(text)));
    for (const [path, to] of container.links) if (inside(path)) parts.push(tarEntry(path.slice(start.length), '2', Buffer.alloc(0), to));
    return { body: Buffer.concat([...parts, Buffer.alloc(1024)]) };
  }

  protected answer(method: string, url: URL, body: Buffer): Answer {
    if (url.pathname === '/containers/json') {
      const filters = JSON.parse(url.searchParams.get('filters') ?? '{}') as { name?: string[]; label?: string[] };
      const service = filters.label?.find((label) => label.startsWith('com.docker.compose.service='))?.split('=')[1];
      const found = this.containers.filter((item) => (service ? item.service === service : !filters.name || filters.name.some((name) => new RegExp(name).test(`/${item.name}`))));
      return { json: found.map((item) => ({ Id: item.id, Names: [`/${item.name}`], Image: item.image, State: item.running ? 'running' : 'exited', Status: '', Created: 0, Labels: item.service ? { 'com.docker.compose.service': item.service } : {} })) };
    }
    const exec = /^\/exec\/([^/]+)\/(start|json)$/.exec(url.pathname);
    if (exec) {
      const known = this.execs.get(exec[1]);
      if (!known) return { status: 404, json: { message: 'No such exec instance' } };
      if (exec[2] === 'json') return { json: { ExitCode: known.code, Running: false } };
      const { code, output } = this.run(known.container, known.command, known.user);
      known.code = code;
      return { body: output ? framed(output) : '' };
    }
    const match = /^\/containers\/([^/]+)\/(json|archive|exec|kill|start)$/.exec(url.pathname);
    const container = this.containers.find((item) => item.id === decodeURIComponent(match?.[1] ?? ''));
    if (!match || !container) return { status: 404, json: { message: 'No such container' } };
    const path = url.searchParams.get('path') ?? '';
    switch (match[2]) {
      case 'json':
        return {
          json: {
            Id: container.id,
            Name: `/${container.name}`,
            Path: container.command[0],
            Args: container.command.slice(1),
            State: { Running: container.running, StartedAt: container.startedAt },
            Config: { Image: container.image, Env: container.env, Labels: {} },
            HostConfig: { ReadonlyRootfs: container.sealed },
            Mounts: container.mounts,
          },
        };
      case 'archive': {
        if (method === 'GET') return this.archive(container, path);
        this.calls.push(`put ${path}`);
        if (!container.folders.has(path)) return { status: 404, json: { message: `Could not find the file ${path}` } };
        if (!this.writable(container, `${path}/x`)) return { status: 403, json: { message: 'container rootfs is marked read-only' } };
        for (const file of readTree(body).files) container.files.set(`${path}/${file.path}`, new TextDecoder().decode(file.data));
        return { status: 200 };
      }
      case 'exec': {
        const { Cmd, User } = JSON.parse(body.toString()) as { Cmd: string[]; User?: string };
        const id = `exec${this.execs.size + 1}`;
        this.execs.set(id, { container, command: Cmd, user: User ?? '', code: 0 });
        this.calls.push(Cmd.join(' '));
        return { status: 201, json: { Id: id } };
      }
      case 'kill':
        this.calls.push(`signal ${url.searchParams.get('signal')}`);
        container.signalled(url.searchParams.get('signal') ?? '', container);
        return { status: 204 };
      default:
        this.calls.push('start');
        container.running = true;
        container.startedAt = `2026-12-30T09:00:${String(this.calls.length % 60).padStart(2, '0')}Z`;
        container.live = new Map(container.files);
        return { status: 204 };
    }
  }
}

/** The answers of the nginx program: it prints every file it loads, refuses what it cannot read, and serves what it last loaded. */
export function nginxProgram(command: string[], container: FakeContainer): { code: number; output: string } | null {
  if (command[0] !== 'nginx') return null;
  const main = container.files.get('/etc/nginx/nginx.conf') ?? '';
  const loaded = ['/etc/nginx/nginx.conf'];
  for (const [, pattern] of main.matchAll(/^\s*include ([^;]+);/gm)) {
    if (pattern.endsWith('/*.conf')) loaded.push(...[...container.files.keys()].filter((path) => parentOf(path) === parentOf(pattern) && path.endsWith('.conf')).sort());
    else if (container.files.has(pattern)) loaded.push(pattern);
  }
  const broken = loaded.find((path) => container.files.get(path)?.includes('not nginx'));
  if (broken) return { code: 1, output: `nginx: [emerg] unknown directive "not" in ${broken}:1\nnginx: configuration file /etc/nginx/nginx.conf test failed\n` };
  if (command.includes('-T')) return { code: 0, output: `nginx: configuration file /etc/nginx/nginx.conf test is successful\n${loaded.map((path) => `# configuration file ${path}:\n${container.files.get(path)}\n`).join('')}` };
  container.live = new Map(loaded.map((path) => [path, container.files.get(path)!]));
  return { code: 0, output: '' };
}

interface Route {
  '@id'?: string;
  [key: string]: unknown;
}

/** The administration API of Caddy with its servers, its tags and its refusals. */
export class FakeCaddy extends FakeServer {
  servers: Record<string, { routes?: Route[] | null; [key: string]: unknown }> | null = {};
  meanwhile: (() => void) | null = null;
  refuses = '';

  private tag(): string {
    return `"/config/apps/http/servers ${Buffer.from(JSON.stringify(this.servers)).toString('base64url').length}-${[...JSON.stringify(this.servers)].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)}"`;
  }

  protected answer(method: string, url: URL, body: Buffer, request: IncomingMessage): Answer {
    if (method === 'GET') return { json: this.servers, headers: { etag: this.tag() } };
    this.calls.push(`${method} ${url.pathname}`);
    if (this.meanwhile) {
      this.meanwhile();
      this.meanwhile = null;
    }
    if (request.headers['if-match'] !== this.tag()) return { status: 412, json: { error: 'the config has changed' } };
    if (this.refuses) return { status: 400, json: { error: this.refuses } };
    const value = body.length ? (JSON.parse(body.toString()) as Route & Route[]) : null;
    if (url.pathname.startsWith('/id/')) {
      const id = url.pathname.slice(4);
      for (const server of Object.values(this.servers ?? {})) {
        const at = (server.routes ?? []).findIndex((route) => route['@id'] === id);
        if (at === -1) continue;
        if (method === 'DELETE') server.routes!.splice(at, 1);
        else server.routes![at] = value!;
        return { status: 200 };
      }
      return { status: 404, json: { error: `unknown object ID '${id}'` } };
    }
    const at = /^\/config\/apps\/http\/servers\/([^/]+)\/routes(\/0)?$/.exec(url.pathname);
    const server = this.servers?.[decodeURIComponent(at?.[1] ?? '')];
    if (!at || !server) return { status: 404, json: { error: 'invalid traversal path' } };
    if (at[2]) server.routes!.unshift(value!);
    else server.routes = value;
    return { status: 200 };
  }
}

type Json = Record<string, unknown>;

function mergePatch(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out: Json = target && typeof target === 'object' && !Array.isArray(target) ? { ...(target as Json) } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = mergePatch(out[key], value);
  }
  return out;
}

/** A Kubernetes API that keeps objects by their path and merges what it is sent. */
export class FakeKube extends FakeServer {
  readonly objects = new Map<string, Json>();
  forbidden = '';

  config(namespace: string, name: string, data: Record<string, string>, metadata: Json = {}): string {
    const path = `/api/v1/namespaces/${namespace}/configmaps/${name}`;
    this.objects.set(path, { metadata: { name, ...metadata }, data });
    return path;
  }

  workload(namespace: string, name: string, container: Json, volumes: Json[] = [], more: Json = {}): string {
    const path = `/apis/apps/v1/namespaces/${namespace}/deployments/${name}`;
    this.objects.set(path, { metadata: { name, generation: 1 }, spec: { replicas: 2, ...more, template: { metadata: {}, spec: { containers: [container], volumes } } }, status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2, availableReplicas: 2 } });
    return path;
  }

  data(path: string): Record<string, string> | undefined {
    return (this.objects.get(path) as { data?: Record<string, string> } | undefined)?.data;
  }

  roll(path: string, status: { updated: number; available: number }): void {
    const workload = this.objects.get(path) as { metadata: { generation: number }; status: Json };
    workload.status = { observedGeneration: workload.metadata.generation, replicas: 2, updatedReplicas: status.updated, readyReplicas: status.available, availableReplicas: status.available };
  }

  protected answer(method: string, url: URL, body: Buffer): Answer {
    const path = url.pathname;
    const known = this.objects.get(path);
    if (method !== 'GET') this.calls.push(`${method} ${path}`);
    if (method !== 'GET' && this.forbidden) return { status: 403, json: { kind: 'Status', message: this.forbidden } };
    if (method === 'POST') {
      const made = JSON.parse(body.toString()) as { metadata: { name: string } };
      this.objects.set(`${path}/${made.metadata.name}`, made);
      return { status: 201, json: made };
    }
    if (!known) return { status: 404, json: { kind: 'Status', message: `${path} not found` } };
    if (method === 'DELETE') this.objects.delete(path);
    if (method === 'PATCH') {
      const next = mergePatch(known, JSON.parse(body.toString())) as { metadata: { generation?: number } };
      if (path.includes('/deployments/')) next.metadata = { ...next.metadata, generation: (next.metadata.generation ?? 0) + 1 };
      this.objects.set(path, next as unknown as Json);
      return { json: next };
    }
    return { json: known };
  }
}
