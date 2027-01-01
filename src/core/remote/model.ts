import { z } from 'zod';

export const REMOTE_PROTOCOL = 1;
/** The version of the agent this wizmoni hands out. */
export const AGENT_VERSION = '1.2.0';
export const REMOTE_SUFFIX = '.agent.internal';
export const REMOTE_READER = 'onprem_access';

export const FRAME = { open: 1, accept: 2, data: 3, credit: 4, end: 5, reset: 6, state: 7 } as const;
export const WINDOW = 1024 * 1024;

export const GRANTS = ['observe', 'logs', 'config', 'data', 'export', 'operate', 'settings', 'commands', 'assistant'] as const;
export type Grant = (typeof GRANTS)[number];

export const REMOTE_TYPES = ['postgres', 'redis', 'clickhouse', 'nats', 'zitadel', 'app'] as const;
export type RemoteType = (typeof REMOTE_TYPES)[number];

export const REMOTE_GUARDS = ['postgres', 'redis', 'clickhouse', 'nats', 'nats-monitor', 'zitadel', 'http', 'open'] as const;
export type RemoteGuard = (typeof REMOTE_GUARDS)[number];

const PLAIN = /^[^\u0000-\u001f\u007f<>]*$/;
const plain = (max: number) => z.string().max(max).regex(PLAIN).catch('');
const moment = z
  .string()
  .max(40)
  .nullable()
  .catch(null)
  .transform((value) => (value && Number.isFinite(Date.parse(value)) ? value : null));

export const SERVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const portSchema = z.object({
  port: z.number().int().min(1).max(65_535),
  guard: z.enum(REMOTE_GUARDS),
  paths: z.array(plain(200)).max(20).optional(),
});

const serviceSchema = z.object({
  name: z.string().regex(SERVICE_NAME),
  title: plain(80).default(''),
  type: z.enum(REMOTE_TYPES).catch('app'),
  container: plain(80).default(''),
  project: plain(80).default(''),
  state: plain(30).default(''),
  up: z.number().int().min(0).max(10_000).optional().catch(undefined),
  total: z.number().int().min(0).max(10_000).optional().catch(undefined),
  code: z.number().int().min(0).max(255).optional().catch(undefined),
  database: plain(80).optional(),
  kept: z.boolean().catch(false).default(false),
  unit: z.boolean().optional().catch(undefined),
  image: plain(300).default(''),
  address: plain(200).default(''),
  exposes: z.array(z.number().int().min(1).max(65_535)).max(20).catch([]).default([]),
  ports: z.array(portSchema).max(20).catch([]),
});
export type RemoteService = z.infer<typeof serviceSchema>;

const commandSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  title: plain(120).default(''),
  note: plain(300).default(''),
  args: z.array(z.object({ name: plain(40), pattern: z.string().max(300), hint: plain(120).default('') })).max(5).catch([]),
});
export type RemoteCommand = z.infer<typeof commandSchema>;

function listOf<T extends z.ZodType>(item: T, max: number) {
  return z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((rows) => rows.slice(0, max).flatMap((row) => {
      const parsed = item.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    }));
}

export const remoteStateSchema = z.object({
  agent: plain(20).default(''),
  protocol: z.number().int().catch(1).default(1),
  allow: z
    .array(z.string())
    .catch([])
    .default([])
    .transform((items) => GRANTS.filter((grant) => items.includes(grant))),
  until: moment.default(null),
  ended: z.boolean().catch(false).default(false),
  paused: z.boolean().catch(false).default(false),
  stopped: z.boolean().catch(false).default(false),
  console: moment.default(null),
  machine: z
    .object({ name: plain(120).default(''), os: plain(120).default(''), arch: plain(40).default(''), cores: z.number().nullable().catch(null).default(null), memory: z.number().nullable().catch(null).default(null) })
    .catch({ name: '', os: '', arch: '', cores: null, memory: null })
    .default({ name: '', os: '', arch: '', cores: null, memory: null }),
  services: listOf(serviceSchema, 200),
  commands: listOf(commandSchema, 50),
  settings: z.object({ count: z.number(), at: plain(40) }).nullable().catch(null).default(null),
  problem: plain(300).nullable().catch(null).default(null),
});
export type RemoteState = z.infer<typeof remoteStateSchema>;

export function readState(value: unknown): RemoteState {
  const parsed = remoteStateSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : remoteStateSchema.parse({});
}

export function remoteHost(service: string, key: string): string {
  return `${service}.${key}${REMOTE_SUFFIX}`;
}

export function remoteTarget(hostname: string): { service: string; key: string } | null {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  if (!name.endsWith(REMOTE_SUFFIX)) return null;
  const rest = name.slice(0, -REMOTE_SUFFIX.length);
  const at = rest.lastIndexOf('.');
  if (at < 1 || at === rest.length - 1) return { service: '', key: '' };
  return { service: rest.slice(0, at), key: rest.slice(at + 1) };
}

export function isAgentAddress(value: string): boolean {
  return remoteTarget(value)?.service === 'agent';
}

export function remoteKeysIn(value: unknown): string[] {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return [...new Set([...text.toLowerCase().matchAll(/\.([a-z0-9-]+)\.agent\.internal(?![a-z0-9.-]*[a-z0-9])/g)].map((match) => match[1]))];
}

export function remoteServicesIn(config: unknown): string[] {
  const text = JSON.stringify(config ?? '').toLowerCase();
  const names = [...text.matchAll(/([a-z0-9._-]+)\.[a-z0-9-]+\.agent\.internal(?![a-z0-9.-]*[a-z0-9])/g)].map((match) => match[1]).filter((name) => name !== 'agent' && name !== 'docker');
  const docker = (config as { docker?: { host?: unknown; composeService?: unknown } } | null)?.docker;
  if (describesRemote(docker?.host) && typeof docker?.composeService === 'string' && docker.composeService) names.push(docker.composeService.toLowerCase());
  return [...new Set(names)];
}

export function offersServices(state: Pick<RemoteState, 'services'>, names: readonly string[]): boolean {
  const offered = new Set(state.services.flatMap((service) => [service.name.toLowerCase(), service.container.toLowerCase()]));
  return names.every((name) => offered.has(name));
}

export function keepsContents(state: Pick<RemoteState, 'services'>, names: readonly string[]): boolean {
  return state.services.some((service) => service.kept && [service.name, service.container].some((name) => names.includes(name.toLowerCase())));
}

export function readableAddress(value: string): string {
  return value.replace(/\.[a-z0-9-]+\.agent\.internal(?![a-z0-9.-]*[a-z0-9])/gi, '');
}

const PLUMBING = /^(BEGIN\b[^;]*|START TRANSACTION\b[^;]*|SET LOCAL \w+ = [^;]*|COMMIT|ROLLBACK|FETCH FORWARD \d+ FROM \w+|CLOSE \w+)$/i;
const CURSOR = /^DECLARE \w+ (?:NO SCROLL )?CURSOR FOR /i;

export function askedInShort(asked: readonly string[]): string[] {
  const told = asked.filter((item) => !PLUMBING.test(item));
  return (told.length ? told : asked).map((item) => item.replace(/\s{2,}/g, ' ').replace(CURSOR, ''));
}

export function describesRemote(value: unknown): boolean {
  return (typeof value === 'string' ? value : JSON.stringify(value ?? '')).toLowerCase().includes(REMOTE_SUFFIX);
}

export type RemoteStanding = 'connected' | 'away' | 'paused' | 'ended' | 'closed';

export function standingOfRemote(input: { online: boolean; endedAt: number | null; state: Pick<RemoteState, 'paused' | 'ended' | 'until'> }, now: number): RemoteStanding {
  if (input.endedAt !== null) return 'closed';
  if (input.online) return 'connected';
  if (input.state.paused) return 'paused';
  if (input.state.ended || (input.state.until !== null && Date.parse(input.state.until) <= now)) return 'ended';
  return 'away';
}
