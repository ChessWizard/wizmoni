import type { AssistantAction } from '@prisma/client';
import type { ActionChange, ActionInput, ActionKind, ActionPreview, ActionStatus, ActionView, ComponentPatch } from '@/core/claude/console';
import { ACTION_KINDS, ACTION_STATUSES, actionExpired, actionInputSchema, blockedConfigPath, configLeaves, mergeConfig, shownValue, valueAt } from '@/core/claude/console';
import { ruleByKey } from '@/core/rules/catalog';
import { configSchemaFor } from '@/core/resources/kinds';
import { placeTitle } from '@/core/security/block-places';
import { plainAddress } from '@/core/security/block-refusal';
import { isWanted } from '@/core/security/blocks';
import type { StatusComponent } from '@/core/status/model';
import { prisma } from '@/services/db/client';
import { incidentByNumber } from '@/services/incidents/read';
import { listResources } from '@/services/resources/repo';
import { attackById } from '@/services/security/attacks';
import { blockPlaces } from '@/services/security/block-places';
import { listBlocks, planBlocks } from '@/services/security/blocks';
import { runningScan } from '@/services/security/engine';
import { scanProfiles } from '@/services/security/scans';
import { statusBoard } from '@/services/status/incidents';
import { statusSettings } from '@/services/status/page';
import { LOCALES } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

export class ActionRejected extends Error {}

export interface ActionRefs {
  incidentId?: string;
  findingIds?: string[];
  resourceId?: string;
  ruleKey?: string;
  componentIds?: string[];
  profileId?: string;
  resourceIds?: string[];
  addresses?: string[];
  blockIds?: string[];
  placeIds?: string[];
  attackId?: string;
  display?: { shown: boolean; impact: string | null; publicTitle: string; components: string[] };
  before?: unknown;
}

interface Project {
  id: string;
  name: string;
  slug: string;
}

function issues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((issue) => `${issue.path.map(String).join('.') || 'input'}: ${issue.message}`).join('; ');
}

function change(field: string, from: unknown, to: unknown): ActionChange | null {
  return JSON.stringify(from) === JSON.stringify(to) ? null : { field, from: shownValue(from), to: shownValue(to) };
}

function present(changes: (ActionChange | null)[]): ActionChange[] {
  return changes.filter((item): item is ActionChange => item !== null);
}

async function incidentOf(projectId: string, number: number) {
  const incident = await incidentByNumber(projectId, number);
  if (!incident) throw new ActionRejected(`There is no incident #${number} in this project.`);
  return incident;
}

function componentOf(components: StatusComponent[], wanted: string): StatusComponent {
  const lower = wanted.toLowerCase();
  const found = components.find((component) => component.id === wanted) ?? components.find((component) => component.name.toLowerCase() === lower);
  if (!found) throw new ActionRejected(`The status page has no component "${wanted}". Its components are: ${components.map((component) => `${component.name} (${component.id})`).join(', ') || 'none'}.`);
  return found;
}

function componentState(component: StatusComponent) {
  return { automatic: component.automatic, graceMin: component.signals.graceMin, recoveryMin: component.signals.recoveryMin, show: { ...component.signals.show } };
}

export function patchComponent(component: StatusComponent, patch: ComponentPatch): StatusComponent {
  return {
    ...component,
    automatic: patch.automatic ?? component.automatic,
    signals: {
      ...component.signals,
      graceMin: patch.graceMin ?? component.signals.graceMin,
      recoveryMin: patch.recoveryMin ?? component.signals.recoveryMin,
      show: { ...component.signals.show, ...Object.fromEntries(Object.entries(patch.show ?? {}).filter(([, value]) => value !== undefined)) },
    },
  };
}

async function resourceOf(projectId: string, wanted: string) {
  const lower = wanted.toLowerCase();
  const resources = await listResources(projectId);
  const found = resources.find((resource) => resource.id === wanted) ?? resources.find((resource) => resource.name.toLowerCase() === lower);
  if (!found) throw new ActionRejected(`There is no resource named "${wanted}" in this project.`);
  return found;
}

async function attackOf(projectId: string, id: string) {
  const attack = await attackById(projectId, id);
  if (!attack) throw new ActionRejected(`There is no attack ${id} in this project. List them with get_security, part attacks.`);
  return attack;
}

export async function actionSnapshot(project: Project, input: ActionInput, refs: ActionRefs): Promise<unknown> {
  switch (input.kind) {
    case 'rule.update': {
      const row = await prisma.ruleOverride.findUnique({ where: { projectId_ruleKey: { projectId: project.id, ruleKey: input.rule } } });
      return row ? { enabled: row.enabled, params: row.params ?? {} } : null;
    }
    case 'statusPage.update': {
      const settings = await statusSettings(project);
      const ids = refs.componentIds ?? [];
      return {
        autoIncidents: settings.autoIncidents,
        components: Object.fromEntries(settings.components.filter((component) => ids.includes(component.id)).map((component) => [component.id, componentState(component)])),
      };
    }
    case 'resource.update': {
      const resource = (await listResources(project.id)).find((item) => item.id === refs.resourceId);
      if (!resource) return null;
      const leaves = input.config ? configLeaves(input.config).map((path) => [path.join('.'), valueAt(resource.config, path) ?? null]) : [];
      return { enabled: resource.enabled, intervalSec: resource.intervalSec, config: Object.fromEntries(leaves) };
    }
    default:
      return null;
  }
}

async function previewOf(project: Project, input: ActionInput): Promise<{ preview: ActionPreview; refs: ActionRefs }> {
  switch (input.kind) {
    case 'incident.acknowledge':
    case 'incident.resolve': {
      const incident = await incidentOf(project.id, input.incident);
      if (incident.status === 'RESOLVED') throw new ActionRejected(`Incident #${input.incident} is already resolved.`);
      const to = input.kind === 'incident.resolve' ? 'RESOLVED' : 'ACKNOWLEDGED';
      if (incident.status === to) throw new ActionRejected(`Incident #${input.incident} is already ${to.toLowerCase()}.`);
      const note = input.kind === 'incident.resolve' && input.note ? change('note', undefined, input.note) : null;
      return { preview: { target: `#${incident.number} ${incident.title ?? ''}`.trim(), changes: present([change('status', incident.status, to), note]) }, refs: { incidentId: incident.id } };
    }
    case 'incident.statusDisplay': {
      const incident = await incidentOf(project.id, input.incident);
      const board = await statusBoard(project.id);
      if (!board.exists) throw new ActionRejected('This project has no status page.');
      const row = [...board.active, ...board.resolved].find((item) => item.id === incident.id);
      const display = {
        shown: row ? row.shown === 'public' || row.shown === 'auto' : incident.public,
        impact: row?.impact ?? null,
        publicTitle: row?.publicTitle ?? incident.publicTitle ?? '',
        components: row?.components ?? [],
      };
      const next = {
        shown: input.shown ?? display.shown,
        impact: input.impact === undefined ? display.impact : input.impact === 'auto' ? null : input.impact,
        publicTitle: input.publicTitle ?? display.publicTitle,
      };
      const changes = present([change('shown', display.shown, next.shown), change('impact', display.impact ?? 'auto', next.impact ?? 'auto'), change('publicTitle', display.publicTitle, next.publicTitle)]);
      return { preview: { target: `#${incident.number} ${incident.title ?? ''}`.trim(), changes }, refs: { incidentId: incident.id, display } };
    }
    case 'incident.statusUpdate': {
      const incident = await incidentOf(project.id, input.incident);
      return {
        preview: { target: `#${incident.number} ${incident.title ?? ''}`.trim(), changes: present([change('update', undefined, input.text), input.updateStatus ? change('updateStatus', undefined, input.updateStatus) : null]) },
        refs: { incidentId: incident.id },
      };
    }
    case 'finding.lifecycle': {
      const rows = await prisma.finding.findMany({ where: { projectId: project.id, id: { in: input.findings } }, select: { id: true, ruleKey: true, subject: true, status: true } });
      const missing = input.findings.filter((id) => !rows.some((row) => row.id === id));
      if (missing.length) throw new ActionRejected(`These findings are not in this project: ${missing.join(', ')}.`);
      const statuses = [...new Set(rows.map((row) => row.status))].join(', ');
      return {
        preview: {
          target: rows.map((row) => `${row.ruleKey} · ${row.subject}`).join('\n'),
          changes: present([change('status', statuses, input.findingAction), input.archiveMode ? change('archiveMode', undefined, input.archiveMode) : null, input.note ? change('note', undefined, input.note) : null]),
        },
        refs: { findingIds: rows.map((row) => row.id) },
      };
    }
    case 'rule.update': {
      const rule = ruleByKey(input.rule);
      if (!rule) throw new ActionRejected(`There is no rule "${input.rule}". Read the rules with list_rules.`);
      const row = await prisma.ruleOverride.findUnique({ where: { projectId_ruleKey: { projectId: project.id, ruleKey: rule.key } } });
      const current = { enabled: row?.enabled ?? true, params: { ...rule.defaults, ...((row?.params ?? {}) as Record<string, unknown>) } };
      if (input.reset) {
        if (!row) throw new ActionRejected(`Rule ${rule.key} already uses its defaults.`);
        return { preview: { target: rule.key, changes: present([change('override', { enabled: row.enabled, params: row.params }, 'defaults')]) }, refs: { ruleKey: rule.key } };
      }
      const params = input.params ?? {};
      for (const [key, value] of Object.entries(params)) {
        const fallback = (rule.defaults as Record<string, unknown>)[key];
        if (fallback === undefined) throw new ActionRejected(`Rule ${rule.key} has no parameter "${key}". Its parameters are: ${Object.keys(rule.defaults).join(', ')}.`);
        if (typeof fallback !== typeof value) throw new ActionRejected(`Parameter ${key} of rule ${rule.key} takes a ${typeof fallback}.`);
      }
      const changes = present([
        input.enabled === undefined ? null : change('enabled', current.enabled, input.enabled),
        ...Object.entries(params).map(([key, value]) => change(`params.${key}`, current.params[key], value)),
      ]);
      return { preview: { target: rule.key, changes }, refs: { ruleKey: rule.key } };
    }
    case 'statusPage.update': {
      const settings = await statusSettings(project);
      if (!settings.exists) throw new ActionRejected('This project has no status page yet; it is created under Project settings → Status page.');
      const changes: (ActionChange | null)[] = [input.autoIncidents ? change('autoIncidents', settings.autoIncidents, input.autoIncidents) : null];
      const componentIds: string[] = [];
      for (const patch of input.components ?? []) {
        const component = componentOf(settings.components, patch.component);
        componentIds.push(component.id);
        const before = componentState(component);
        const after = componentState(patchComponent(component, patch));
        changes.push(change(`${component.name}.automatic`, before.automatic, after.automatic));
        changes.push(change(`${component.name}.graceMin`, before.graceMin, after.graceMin));
        changes.push(change(`${component.name}.recoveryMin`, before.recoveryMin, after.recoveryMin));
        for (const signal of Object.keys(before.show) as (keyof typeof before.show)[]) changes.push(change(`${component.name}.show.${signal}`, before.show[signal], after.show[signal]));
      }
      return { preview: { target: settings.title, changes: present(changes) }, refs: { componentIds } };
    }
    case 'resource.update': {
      const resource = await resourceOf(project.id, input.resource);
      const blocked = input.config ? blockedConfigPath(input.config) : null;
      if (blocked) throw new ActionRejected(`config.${blocked} cannot be changed from the assistant; secrets, headers, authentication and TLS are changed on the resource's settings page.`);
      const merged = input.config ? mergeConfig(resource.config, input.config) : resource.config;
      if (input.config) {
        const parsed = configSchemaFor(resource.kind).safeParse(merged);
        if (!parsed.success) throw new ActionRejected(`The configuration would not be valid: ${issues(parsed.error)}.`);
      }
      const changes = present([
        input.enabled === undefined ? null : change('enabled', resource.enabled, input.enabled),
        input.intervalSec === undefined ? null : change('intervalSec', resource.intervalSec, input.intervalSec),
        ...(input.config ? configLeaves(input.config).map((path) => change(`config.${path.join('.')}`, valueAt(resource.config, path), valueAt(merged, path))) : []),
      ]);
      return { preview: { target: resource.name, changes }, refs: { resourceId: resource.id } };
    }
    case 'security.scan': {
      if (runningScan(project.id)) throw new ActionRejected('A security scan is already running in this project.');
      if (input.plan) {
        const profiles = await scanProfiles(project.id);
        const wanted = input.plan.toLowerCase();
        const shownNames = (name: string) => LOCALES.map((locale) => translateDynamic(locale, name, undefined, name));
        const profile = profiles.find((item) => item.id === input.plan || shownNames(item.name).some((name) => name.toLowerCase() === wanted));
        if (!profile) throw new ActionRejected(`There is no scan plan "${input.plan}". The plans are: ${profiles.map((item) => shownNames(item.name)[0]).join(', ') || 'none'}.`);
        return { preview: { target: shownNames(profile.name)[0], changes: present([change('scan', undefined, 'start'), change('depth', undefined, profile.scope.depth)]) }, refs: { profileId: profile.id } };
      }
      const chosen = [];
      for (const name of input.resources ?? []) chosen.push(await resourceOf(project.id, name));
      const depth = input.depth ?? 'standard';
      return { preview: { target: chosen.length ? chosen.map((item) => item.name).join(', ') : project.name, changes: present([change('scan', undefined, 'start'), change('depth', undefined, depth)]) }, refs: { resourceIds: chosen.map((item) => item.id) } };
    }
    case 'security.block': {
      const attack = input.attack ? await attackOf(project.id, input.attack) : null;
      const named = (key: string) => translateDynamic('en', key, undefined, key);
      const all = input.places ? await blockPlaces(project.id) : [];
      const placeIds = input.places?.map((name) => {
        const found = all.find((place) => [placeTitle(place, named), place.resourceName].some((title) => title?.toLowerCase() === name.toLowerCase()));
        if (!found) throw new ActionRejected(`There is no place to block in called "${name}". The places are: ${all.map((place) => placeTitle(place, named)).join(', ') || 'none'}.`);
        return found.id;
      });
      const plan = await planBlocks(project.id, input.addresses, { placeIds });
      const refused = plan.blocks.flatMap((block) => block.refusal ?? []);
      if (refused.length) throw new ActionRejected(refused.map((item) => `${item.address}: ${translateDynamic('en', item.key, item.params, item.key)}`).join(' '));
      const hours = input.hours ?? plan.settings.hours;
      const wanted = plan.blocks.map((block) => block.address);
      const where = plan.places.map((place) => placeTitle(place, named)).join(', ') || 'only noted, because no place to block in is set up: the user pastes the lines on their server';
      const changes = [...wanted.map((address) => change(address, 'open', hours === 0 ? 'blocked until lifted' : `blocked for ${hours} h`)), change('where', undefined, where)];
      return { preview: { target: attack ? `${attack.type} · ${attack.resourceName}` : wanted.join(', '), changes: present(changes) }, refs: { addresses: wanted, ...(placeIds ? { placeIds } : {}), ...(attack ? { attackId: attack.id } : {}) } };
    }
    case 'security.unblock': {
      const wanted = [...new Set(input.addresses.map(plainAddress))];
      const rows = (await listBlocks(project.id, { addresses: wanted, limit: 500 })).filter((block) => isWanted(block.status));
      const missing = wanted.filter((address) => !rows.some((block) => block.address === address));
      if (missing.length) throw new ActionRejected(`Not blocked: ${missing.join(', ')}.`);
      return { preview: { target: wanted.join(', '), changes: wanted.map((address) => ({ field: address, from: 'blocked', to: 'open' })) }, refs: { blockIds: rows.map((block) => block.id) } };
    }
    case 'security.dismiss': {
      const attack = await attackOf(project.id, input.attack);
      if (attack.status === 'DISMISSED') throw new ActionRejected('This attack is already marked as not an attack.');
      return { preview: { target: `${attack.type} · ${attack.resourceName}`, changes: present([change('status', attack.status, 'DISMISSED'), change('note', undefined, input.note)]) }, refs: { attackId: attack.id } };
    }
    case 'security.flow': {
      const name = input.name ?? translateDynamic('en', `flow.template.${input.template}.name`, undefined, input.template);
      return {
        preview: { target: name, changes: present([change('flow', undefined, translateDynamic('en', `flow.template.${input.template}.body`, undefined, input.template)), change('enabled', undefined, false), change('dryRun', undefined, true)]) },
        refs: {},
      };
    }
  }
}

function statusOf(row: Pick<AssistantAction, 'status' | 'createdAt'>, now: number): ActionStatus {
  const status = (ACTION_STATUSES as readonly string[]).includes(row.status) ? (row.status as ActionStatus) : 'FAILED';
  return status === 'PENDING' && actionExpired(row.createdAt.getTime(), now) ? 'EXPIRED' : status;
}

export function actionView(row: AssistantAction, now = Date.now()): ActionView {
  const payload = (row.payload ?? {}) as { reason?: unknown };
  const preview = (row.preview ?? {}) as Partial<ActionPreview>;
  return {
    id: row.id,
    kind: ((ACTION_KINDS as readonly string[]).includes(row.kind) ? row.kind : 'rule.update') as ActionKind,
    status: statusOf(row, now),
    reason: typeof payload.reason === 'string' ? payload.reason : '',
    preview: { target: typeof preview.target === 'string' ? preview.target : '', changes: Array.isArray(preview.changes) ? preview.changes : [] },
    error: row.error,
    createdAt: row.createdAt.getTime(),
    decidedAt: row.decidedAt?.getTime() ?? null,
  };
}

export async function proposeAction(input: { project: Project; sessionId: string; userId: string; change: unknown }): Promise<ActionView> {
  const parsed = actionInputSchema.safeParse(input.change);
  if (!parsed.success) throw new ActionRejected(`Invalid proposal: ${issues(parsed.error)}.`);
  const { preview, refs } = await previewOf(input.project, parsed.data);
  if (!preview.changes.length) throw new ActionRejected('This proposal changes nothing: every value is already as proposed.');
  const before = await actionSnapshot(input.project, parsed.data, refs);
  const row = await prisma.assistantAction.create({
    data: {
      sessionId: input.sessionId,
      projectId: input.project.id,
      kind: parsed.data.kind,
      payload: parsed.data as object,
      refs: { ...refs, before } as object,
      preview: preview as object,
      createdById: input.userId,
    },
  });
  return actionView(row);
}

export async function linkActions(sessionId: string, messageId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await prisma.assistantAction.updateMany({ where: { sessionId, id: { in: ids }, messageId: null }, data: { messageId } });
}

export async function sessionActions(sessionId: string, now = Date.now()): Promise<Map<string, ActionView[]>> {
  const rows = await prisma.assistantAction.findMany({ where: { sessionId, messageId: { not: null } }, orderBy: { createdAt: 'asc' } });
  const out = new Map<string, ActionView[]>();
  for (const row of rows) {
    const key = row.messageId as string;
    out.set(key, [...(out.get(key) ?? []), actionView(row, now)]);
  }
  return out;
}
