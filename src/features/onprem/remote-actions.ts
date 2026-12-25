'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { onpremFailure } from '@/services/onprem/errors';
import type { RemoteLogEntry, RemoteTask } from '@/services/remote/agent';
import { CONTAINER_ACTIONS, agentCommand, agentConsole, agentContainer, agentLog, agentTask } from '@/services/remote/agent';
import type { ConsoleOutcome } from '@/services/remote/console';
import { consoleResult, startConsole } from '@/services/remote/console';
import { confirmLink, endLink, linkIn } from '@/services/remote/links';
import { addRemoteResources } from '@/services/remote/resources';
import type { FormResult } from '@/features/settings/actions';

type Failure = { error: string; detail?: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

export async function confirmRemoteAction(projectId: string, serverId: string, code: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    const link = await confirmLink(projectId, serverId, code, user.name);
    await audit('onprem.remote.confirmed', { server: link.server.name, code }, { projectId, userId: user.id });
    refresh();
    return { ok: 'remote.saved.confirmed' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

export async function endRemoteAction(projectId: string, serverId: string): Promise<FormResult> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    const link = await linkIn(projectId, serverId);
    if (await endLink(serverId, user.name)) await audit('onprem.remote.ended', { server: link.server.name }, { projectId, userId: user.id });
    refresh();
    return { ok: 'remote.saved.ended' };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

const servicesInput = z.array(z.string().min(1).max(80)).min(1).max(200);

export async function addRemoteResourcesAction(projectId: string, serverId: string, services: string[]): Promise<Failure | { count: number }> {
  await requireAccess('onprem', 'operate', projectId);
  const user = await requireAccess('resources', 'configure', projectId);
  const parsed = servicesInput.safeParse(services);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const { link, added } = await addRemoteResources(projectId, serverId, parsed.data);
    for (const resource of added) await audit('resource.created', { name: resource.name, kind: resource.kind, server: link.server.name }, { projectId, userId: user.id });
    refresh();
    return { count: added.length };
  } catch (error) {
    return onpremFailure(error, 'onprem.error.save');
  }
}

const containerInput = z.object({ service: z.string().min(1).max(80), action: z.enum(CONTAINER_ACTIONS) });

export async function remoteContainerAction(projectId: string, serverId: string, input: z.input<typeof containerInput>): Promise<FormResult> {
  const user = await requireAccess('onprem', 'operate', projectId);
  const parsed = containerInput.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const { service, action } = parsed.data;
  try {
    const link = await agentContainer(projectId, serverId, service, action);
    await audit('onprem.remote.container', { server: link.server.name, service, action }, { projectId, userId: user.id });
    refresh();
    return { ok: `remote.saved.${action}` };
  } catch (error) {
    await audit('onprem.remote.container', { service, action, failed: true }, { projectId, userId: user.id });
    return onpremFailure(error, 'remote.error.failed');
  }
}

const commandInput = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), args: z.array(z.string().max(300)).max(5) });

export async function remoteCommandAction(projectId: string, serverId: string, input: z.input<typeof commandInput>): Promise<Failure | { id: string }> {
  const user = await requireAccess('onprem', 'operate', projectId);
  const parsed = commandInput.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const { id, link } = await agentCommand(projectId, serverId, parsed.data.name, parsed.data.args);
    await audit('onprem.remote.command', { server: link.server.name, command: parsed.data.name, args: parsed.data.args }, { projectId, userId: user.id });
    return { id };
  } catch (error) {
    return onpremFailure(error, 'remote.error.failed');
  }
}

export async function remoteTaskAction(projectId: string, serverId: string, id: string): Promise<Failure | RemoteTask> {
  await requireAccess('onprem', 'operate', projectId);
  if (!/^[a-f0-9]{24}$/.test(id)) return { error: 'form.error.invalid' };
  try {
    return await agentTask(projectId, serverId, id);
  } catch (error) {
    return onpremFailure(error, 'remote.error.failed');
  }
}

const consoleInput = z.object({ service: z.string().min(1).max(80), command: z.string().trim().min(1).max(8000), timeoutSec: z.union([z.literal(30), z.literal(60), z.literal(300)]) });

export async function remoteConsoleAction(projectId: string, serverId: string, input: { service: string; command: string; timeoutSec: 30 | 60 | 300 }): Promise<Failure | ConsoleOutcome> {
  const user = await requireAccess('onprem', 'configure', projectId);
  const parsed = consoleInput.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const { service, command } = parsed.data;
  const work = agentConsole(projectId, serverId, parsed.data).then(
    async ({ answer, link }) => {
      await audit('onprem.remote.console', { server: link.server.name, service, command, code: answer.code }, { projectId, userId: user.id });
      return answer;
    },
    async (error: unknown) => {
      await audit('onprem.remote.console', { service, command, failed: true }, { projectId, userId: user.id });
      throw error;
    },
  );
  try {
    return await startConsole(projectId, user.id, work);
  } catch (error) {
    return onpremFailure(error, 'remote.error.failed');
  }
}

export async function remoteConsoleResultAction(projectId: string, run: string): Promise<Failure | ConsoleOutcome> {
  const user = await requireAccess('onprem', 'configure', projectId);
  try {
    return await consoleResult(projectId, user.id, run);
  } catch (error) {
    return onpremFailure(error, 'remote.error.failed');
  }
}

export async function remoteLogAction(projectId: string, serverId: string): Promise<Failure | { entries: RemoteLogEntry[] }> {
  await requireAccess('onprem', 'view', projectId);
  try {
    return { entries: await agentLog(projectId, serverId) };
  } catch (error) {
    return onpremFailure(error, 'remote.error.failed');
  }
}
