import { z } from 'zod';
import { dockerPlace } from '@/core/remote/drafts';
import { readState, remoteHost } from '@/core/remote/model';
import { dockerTargetSchema } from '@/core/resources/kinds';
import type { DockerContainer } from '@/services/docker/engine';
import { containersOf } from '@/services/docker/engine';
import { httpCall } from '@/services/net/http';
import { OnpremError } from '@/services/onprem/errors';
import { inProject } from './context';
import type { LinkWithPlace } from './links';
import { linkIn } from './links';
import { RemoteError, sessionForKey } from './tunnel';

const SHORT_MS = 20_000;
const CONTAINER_MS = 150_000;
const NEWS_MS = 2_000;
const MAX_BYTES = 8 * 1024 * 1024;

export const CONTAINER_ACTIONS = ['restart', 'stop', 'start'] as const;
export type ContainerAction = (typeof CONTAINER_ACTIONS)[number];

const line = (max: number) => z.string().catch('').transform((value) => value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max));

const entrySchema = z.object({
  at: z.string().max(40),
  by: line(120),
  assistant: z.boolean().optional().catch(undefined),
  service: line(80),
  asked: z.array(line(2000)).max(60).optional().catch(undefined),
  refused: line(300).optional(),
  count: z.number().optional().catch(undefined),
  daily: z.boolean().optional().catch(undefined),
  bytes: z.number().catch(0),
  ms: z.number().optional().catch(undefined),
});
const logSchema = z.object({
  entries: z
    .array(z.unknown())
    .catch([])
    .transform((rows) =>
      rows.flatMap((row) => {
        const parsed = entrySchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
});
export type RemoteLogEntry = z.output<typeof entrySchema>;

const handedSchema = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) });
const taskSchema = z.object({ state: z.enum(['waiting', 'running', 'done', 'failed']), code: z.number().int().catch(0).default(0), output: z.string().catch('').default('') });
export type RemoteTask = z.output<typeof taskSchema>;

const consoleSchema = z.object({ code: z.number().int().nullable().catch(null), stdout: z.string(), stderr: z.string(), cut: z.boolean().catch(false), late: z.boolean().catch(false) });
export type ConsoleAnswer = z.output<typeof consoleSchema>;

const settingsSchema = z.object({
  names: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), z.object({ tag: z.string().max(100).nullable().catch(null).default(null), same: z.boolean().catch(false).default(false) })).catch({}),
  at: z.string().max(40).catch(''),
  fixed: z.array(z.string().max(128)).max(500).catch([]).default([]),
});
export type RemoteSettings = z.output<typeof settingsSchema>;

interface Ask {
  method?: 'GET' | 'POST';
  body?: unknown;
  timeoutMs?: number;
}

function told(body: string): string {
  try {
    const { message } = JSON.parse(body) as { message?: unknown };
    return typeof message === 'string' ? message.slice(0, 300) : '';
  } catch {
    return '';
  }
}

function failureOf(error: unknown): OnpremError {
  if (error instanceof OnpremError) return error;
  if (error instanceof RemoteError) return new OnpremError(`remote.error.${error.reason}`, error.message);
  return new OnpremError('remote.error.lost', error instanceof Error ? error.message : String(error));
}

async function ask<S extends z.ZodType>(link: LinkWithPlace, service: 'agent' | 'docker', path: string, schema: S, { method = 'GET', body, timeoutMs = SHORT_MS }: Ask = {}): Promise<z.output<S>> {
  let answer;
  try {
    answer = await inProject(link.server.installation.projectId, () =>
      httpCall(`http://${remoteHost(service, link.key)}${path}`, { method, timeoutMs, maxBytes: MAX_BYTES, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }),
    );
  } catch (error) {
    throw failureOf(error);
  }
  if (answer.status === 403) throw new OnpremError('remote.error.refused', told(answer.body) || 'HTTP 403');
  if (answer.status >= 300) throw new OnpremError('remote.error.failed', told(answer.body) || `HTTP ${answer.status}`);
  const parsed = schema.safeParse(JSON.parse(answer.body || 'null'));
  if (!parsed.success) throw new OnpremError('remote.error.failed', 'The answer cannot be read.');
  return parsed.data;
}

export async function agentLog(projectId: string, serverId: string, limit = 200): Promise<RemoteLogEntry[]> {
  const { entries } = await ask(await linkIn(projectId, serverId), 'agent', `/log?limit=${limit}`, logSchema);
  return entries.reverse();
}

async function containersFor(link: LinkWithPlace, name: string): Promise<DockerContainer[]> {
  const state = sessionForKey(link.key)?.state ?? readState(link.state);
  const service = state.services.find((item) => item.name === name && item.container);
  if (!service) throw new OnpremError('remote.error.service', name);
  const found = await inProject(link.server.installation.projectId, () => containersOf(dockerTargetSchema.parse(dockerPlace(service, link.key)), {})).catch((error: unknown) => {
    throw failureOf(error);
  });
  if (!found.length) throw new OnpremError('remote.error.service', name);
  return found;
}

async function untilTold(link: LinkWithPlace, service: string, running: boolean): Promise<void> {
  const session = sessionForKey(link.key);
  const end = Date.now() + NEWS_MS;
  while (session && !session.closed && Date.now() < end) {
    const told = session.state.services.find((item) => item.name === service);
    if (!told || (told.state === 'running') === running) return;
    await session.news(end - Date.now());
  }
}

export async function agentContainer(projectId: string, serverId: string, service: string, action: ContainerAction): Promise<LinkWithPlace> {
  const link = await linkIn(projectId, serverId);
  const containers = await containersFor(link, service);
  const running = containers.filter((item) => item.State === 'running');
  const chosen = action === 'start' ? containers.filter((item) => item.State !== 'running') : running.length ? running : containers;
  for (const container of chosen) await ask(link, 'docker', `/containers/${container.Id}/${action}`, z.unknown(), { method: 'POST', timeoutMs: CONTAINER_MS });
  await untilTold(link, service, action !== 'stop');
  return link;
}

export async function agentCommand(projectId: string, serverId: string, name: string, args: string[]): Promise<{ id: string; link: LinkWithPlace }> {
  const link = await linkIn(projectId, serverId);
  const { id } = await ask(link, 'agent', '/commands', handedSchema, { method: 'POST', body: { name, args } });
  return { id, link };
}

export async function agentTask(projectId: string, serverId: string, id: string): Promise<RemoteTask> {
  return ask(await linkIn(projectId, serverId), 'agent', `/tasks/${id}`, taskSchema);
}

export async function agentConsole(projectId: string, serverId: string, input: { service: string; command: string; timeoutSec: number }): Promise<{ answer: ConsoleAnswer; link: LinkWithPlace }> {
  const link = await linkIn(projectId, serverId);
  const container = (await containersFor(link, input.service)).find((item) => item.State === 'running')?.Names[0]?.replace(/^\//, '');
  if (!container) throw new OnpremError('remote.error.service', input.service);
  const answer = await ask(link, 'agent', '/console', consoleSchema, { method: 'POST', body: { container, command: input.command, timeoutSec: input.timeoutSec }, timeoutMs: (input.timeoutSec + 30) * 1000 });
  return { answer, link };
}

export async function agentSettings(projectId: string, serverId: string): Promise<RemoteSettings> {
  return ask(await linkIn(projectId, serverId), 'agent', '/settings', settingsSchema);
}

export async function agentChangeSettings(projectId: string, serverId: string, set: { name: string; value: string; tag: string }[], remove: string[]): Promise<string> {
  const { id } = await ask(await linkIn(projectId, serverId), 'agent', '/settings', handedSchema, { method: 'POST', body: { set, remove } });
  return id;
}
