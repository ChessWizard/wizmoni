import type { Incident } from '@prisma/client';
import type { EscalationTarget } from '@/core/incidents/escalation';
import { advanceEscalation, readSteps, startEscalation } from '@/core/incidents/escalation';
import { onCallAt, scheduleViewOf } from '@/core/incidents/oncall';
import { describeError } from '@/core/format/errors';
import { atLeast } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { mailConfigured, sendConsoleMail } from '@/services/mail/settings';
import { emailHtml, plainText } from '@/services/notifications/deliver';
import type { NotifyInput } from '@/services/notifications/notify';
import { messageFor, notify } from '@/services/notifications/notify';
import { DEFAULT_LOCALE, isLocale } from '@/shared/i18n/config';
import { incidentMessageDetail, incidentPath } from './detail';
import { addEvent } from './events';
import { incidentSilence } from './suppress';

export interface PageRecipient {
  id: string;
  email: string;
  name: string;
  locale: string | null;
}

export interface PageMessage {
  incidentId: string;
  projectId: string;
  title: string;
  body: string;
  url: string | null;
  severity: string;
}

type Pager = (user: PageRecipient, page: PageMessage) => Promise<boolean>;
const pagers = new Map<string, Pager>();

export function addPager(name: string, pager: Pager): void {
  pagers.set(name, pager);
}

export interface PagedTarget {
  type: EscalationTarget['type'];
  id: string;
  name: string;
  via: string[];
  error: string | null;
  onCall?: string;
}

export async function onCallNow(scheduleId: string, at = Date.now()): Promise<{ userId: string; until: number; override: boolean } | null> {
  const row = await prisma.onCallSchedule.findUnique({ where: { id: scheduleId } });
  if (!row) return null;
  const view = scheduleViewOf(row);
  if (!view) return null;
  const shift = onCallAt(view, at);
  return { userId: shift.userId, until: shift.to, override: shift.override };
}

async function policyFor(incident: Incident) {
  if (incident.escalationChoice === 'off') return null;
  if (incident.escalationChoice === 'policy' && incident.escalationPolicyId) {
    const chosen = await prisma.escalationPolicy.findUnique({ where: { id: incident.escalationPolicyId } });
    if (chosen) return { policy: chosen, chosen: true };
  }
  const fallback = await prisma.escalationPolicy.findFirst({ where: { projectId: incident.projectId, isDefault: true } });
  return fallback ? { policy: fallback, chosen: false } : null;
}

export async function beginEscalation(incident: Incident, now = new Date()): Promise<void> {
  if (incident.status !== 'OPEN' || incident.archivedAt) return;
  const found = await policyFor(incident);
  if (!found || (!found.chosen && !atLeast(incident.severity, found.policy.minSeverity))) return;
  const policy = found.policy;
  const state = startEscalation(readSteps(policy.steps), now.getTime());
  if (state.nextAt === null) return;
  await prisma.incident.update({
    where: { id: incident.id },
    data: { escalationPolicyId: policy.id, escalationStep: 0, escalationRound: 0, nextEscalationAt: new Date(state.nextAt) },
  });
}

export async function haltEscalation(incidentId: string): Promise<void> {
  await prisma.incident.update({ where: { id: incidentId }, data: { nextEscalationAt: null } });
}

export type PageLabel = Record<string, string | number>;

function pageInput(incident: Incident, path: string, label: PageLabel): NotifyInput {
  return {
    projectId: incident.projectId,
    kind: 'incident.page',
    severity: incident.severity,
    titleKey: 'notif.incident.page.title',
    bodyKey: 'notif.incident.page.body',
    params: label,
    link: path,
    incidentId: incident.id,
  };
}

async function pageUser(user: PageRecipient, incident: Incident, project: { name: string; environment: string }, path: string, label: PageLabel): Promise<PagedTarget> {
  const via: string[] = [];
  const errors: string[] = [];
  const locale = isLocale(user.locale) ? user.locale : DEFAULT_LOCALE;
  const detail = await incidentMessageDetail(incident.id, user.id);
  const message = messageFor(locale, pageInput(incident, path, label), project, new Date(), null, detail);
  if (await mailConfigured()) {
    try {
      await sendConsoleMail({ to: [user.email], subject: `[${message.severityLabel}] ${message.title} · ${message.project}`, text: plainText(message), html: emailHtml(message) });
      via.push('email');
    } catch (error) {
      errors.push(`email: ${describeError(error)}`);
    }
  }
  for (const [name, pager] of pagers) {
    try {
      if (await pager(user, { incidentId: incident.id, projectId: incident.projectId, title: message.title, body: message.body ?? '', url: message.link ?? null, severity: incident.severity })) via.push(name);
    } catch (error) {
      errors.push(`${name}: ${describeError(error)}`);
    }
  }
  return { type: 'user', id: user.id, name: user.name, via, error: errors.length ? errors.join('; ') : via.length ? null : 'no-route' };
}

export async function pageTargets(incident: Incident, targets: EscalationTarget[], label: (target: EscalationTarget, name: string) => PageLabel): Promise<PagedTarget[]> {
  const project = await prisma.project.findUnique({ where: { id: incident.projectId }, select: { name: true, environment: true } });
  if (!project) return [];
  const path = await incidentPath(incident);
  const results: PagedTarget[] = [];
  const pagedUsers = new Set<string>();
  const channelIds: string[] = [];
  const channelNames: string[] = [];
  for (const target of targets) {
    if (target.type === 'channel') {
      const channel = await prisma.notificationChannel.findFirst({ where: { id: target.id, projectId: incident.projectId }, select: { id: true, name: true, enabled: true } });
      if (!channel || !channel.enabled) {
        results.push({ type: 'channel', id: target.id, name: channel?.name ?? target.id, via: [], error: channel ? 'disabled' : 'missing' });
        continue;
      }
      channelIds.push(channel.id);
      channelNames.push(channel.name);
      results.push({ type: 'channel', id: channel.id, name: channel.name, via: ['channel'], error: null });
      continue;
    }
    let userId = target.id;
    let onCall: string | undefined;
    if (target.type === 'schedule') {
      const schedule = await prisma.onCallSchedule.findFirst({ where: { id: target.id, projectId: incident.projectId }, select: { name: true } });
      const shift = schedule ? await onCallNow(target.id) : null;
      if (!schedule || !shift) {
        results.push({ type: 'schedule', id: target.id, name: schedule?.name ?? target.id, via: [], error: 'no-one-on-call' });
        continue;
      }
      userId = shift.userId;
      onCall = schedule.name;
    }
    if (pagedUsers.has(userId)) continue;
    pagedUsers.add(userId);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, locale: true, disabled: true } });
    if (!user || user.disabled) {
      results.push({ type: target.type, id: target.id, name: user?.name ?? userId, via: [], error: 'user-unavailable', ...(onCall ? { onCall } : {}) });
      continue;
    }
    const paged = await pageUser(user, incident, project, path, label(target, user.name));
    results.push({ ...paged, type: target.type, ...(onCall ? { onCall } : {}) });
  }
  if (channelIds.length) {
    await notify({ ...pageInput(incident, path, label({ type: 'channel', id: channelIds[0] }, channelNames.join(', '))), channelIds }).catch((error) => {
      for (const result of results) if (result.type === 'channel') result.error = describeError(error);
    });
  }
  return results;
}

function labelFor(step: number, round: number) {
  return (target: EscalationTarget, name: string): PageLabel => ({ paged: `msg:incident.paged.${target.type}`, pagedName: name, pagedStep: step + 1, pagedRound: round + 1 });
}

async function runStep(incident: Incident, now: Date): Promise<void> {
  if (await incidentSilence(incident.projectId, incident.id, now)) {
    await prisma.incident.updateMany({ where: { id: incident.id, nextEscalationAt: incident.nextEscalationAt }, data: { nextEscalationAt: new Date(now.getTime() + 60_000) } });
    return;
  }
  const policy = incident.escalationPolicyId ? await prisma.escalationPolicy.findUnique({ where: { id: incident.escalationPolicyId } }) : null;
  if (!policy) {
    await haltEscalation(incident.id);
    return;
  }
  const steps = readSteps(policy.steps);
  const state = { step: incident.escalationStep, round: incident.escalationRound, nextAt: incident.nextEscalationAt?.getTime() ?? null };
  const { paged, next } = advanceEscalation(steps, policy.repeat, state, now.getTime());
  const claimed = await prisma.incident.updateMany({
    where: { id: incident.id, status: 'OPEN', archivedAt: null, escalationStep: incident.escalationStep, escalationRound: incident.escalationRound, nextEscalationAt: incident.nextEscalationAt },
    data: { escalationStep: next.step, escalationRound: next.round, nextEscalationAt: next.nextAt === null ? null : new Date(next.nextAt) },
  });
  if (!claimed.count || paged === null) return;
  const targets = await pageTargets(incident, steps[paged].targets, labelFor(paged, incident.escalationRound));
  await addEvent(incident.id, 'escalation.paged', { policy: policy.name, step: paged + 1, round: incident.escalationRound + 1, targets });
  if (next.nextAt === null) await addEvent(incident.id, 'escalation.exhausted', { policy: policy.name, steps: steps.length, rounds: policy.repeat + 1 });
}

export async function escalationTick(now = new Date()): Promise<void> {
  const due = await prisma.incident.findMany({ where: { status: 'OPEN', archivedAt: null, nextEscalationAt: { lte: now } }, orderBy: { nextEscalationAt: 'asc' }, take: 50 });
  for (const incident of due) {
    await runStep(incident, now).catch((error) => console.error(`[wizmoni] escalation of incident ${incident.id} failed: ${describeError(error)}`));
  }
}
