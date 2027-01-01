import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUPS } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import type { SecurityPart } from '@/core/security/subjects';
import { SECURITY_PARTS } from '@/core/security/subjects';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import { prisma } from '@/services/db/client';
import { translateDynamic } from '@/shared/i18n/translate';
import { activeAttacks, listAttacks } from './attacks';
import { blockStanding, placeTitle } from '@/core/security/block-places';
import { blockPlaces } from './block-places';
import { blockedCount, listBlocks } from './blocks';
import { runningScan } from './engine';
import { localInventory } from './inventory';
import { listOwnChecks } from './own-checks';
import { importedFrom, securityReport, shortAttack } from './report';
import { securitySettings } from './scan';
import { scanProfiles, scanRuns, securityPosture } from './scans';

interface Project {
  id: string;
  slug: string;
}

type Input = Record<string, unknown>;

const PROBLEMS = 25;
const DAY = 86_400_000;

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
const say = (key: string) => translateDynamic('en', key, undefined, key);

function text(input: Input, key: string): string | null {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function whole(input: Input, key: string, fallback: number, max: number): number {
  const value = typeof input[key] === 'number' && Number.isFinite(input[key]) ? Math.floor(input[key] as number) : fallback;
  return Math.min(max, Math.max(1, value));
}

async function scopeOf(projectId: string, wanted: string | null): Promise<{ id: string; ids: string[] } | null | { error: string }> {
  if (!wanted) return null;
  const [resources, hidden] = await Promise.all([prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, clusterId: true, stackId: true } }), hiddenFromAssistant(projectId)]);
  const lower = wanted.toLowerCase();
  const found = resources.find((item) => !hidden.has(item.id) && (item.id === wanted || item.name.toLowerCase() === lower));
  if (!found) return { error: `No resource named "${wanted}" in this project.` };
  return { id: found.id, ids: [found.id, ...resources.filter((item) => !hidden.has(item.id) && (item.clusterId === found.id || item.stackId === found.id)).map((item) => item.id)] };
}

export async function securityRead(project: Project, input: Input): Promise<object> {
  const base = `/p/${project.slug}/security`;
  const wanted = text(input, 'part') ?? 'overview';
  if (!(SECURITY_PARTS as readonly string[]).includes(wanted)) return { error: `Unknown part ${wanted}. Parts: ${SECURITY_PARTS.join(', ')}.` };
  const part = wanted as SecurityPart;
  const scope = await scopeOf(project.id, text(input, 'resource'));
  if (scope && 'error' in scope) return scope;
  const hidden = await hiddenFromAssistant(project.id);
  const seen = (id: string | null) => (scope ? id !== null && scope.ids.includes(id) : id === null || !hidden.has(id));
  const only = scope ? new Set(scope.ids) : null;
  const id = text(input, 'id') ?? '';
  const limit = whole(input, 'limit', 25, 50);
  const problems = whole(input, 'limit', PROBLEMS, 60);

  if (part === 'overview') {
    const built = await securityReport(project.id, scope ? { type: 'resource', id: scope.id } : { type: 'posture', id: '' }, 'en', { problems });
    return built ? { page: scope ? `/p/${project.slug}/resources/${scope.id}/security` : base, ...built.report } : { error: 'Nothing could be read.' };
  }
  if (part === 'attacks') {
    const status = text(input, 'status');
    const group = text(input, 'group');
    const days = whole(input, 'days', 30, 365);
    const page = await listAttacks(project.id, {
      status: (ATTACK_STATUSES as readonly string[]).includes(status ?? '') ? (status as AttackStatus) : null,
      group: (ATTACK_GROUPS as readonly string[]).includes(group ?? '') ? (group as AttackGroup) : null,
      resourceId: scope?.ids ?? null,
      limit: 200,
    });
    const rows = page.rows.filter((row) => seen(row.resourceId) && row.lastSeenAt >= Date.now() - days * DAY);
    return { page: `${base}?tab=attacks`, days, found: rows.length, attacks: rows.slice(0, limit).map((row) => ({ id: row.id, page: `${base}/attacks/${row.id}`, ...shortAttack(row) })) };
  }
  if (part === 'attack' || part === 'scan') {
    if (!id) return { error: `Give the id of the ${part}; list them with part "${part}s".` };
    const built = await securityReport(project.id, { type: part, id }, 'en', { problems, only });
    if (!built || (part === 'attack' && !seen(built.resourceId))) return { error: `There is no ${part} ${id} in this project.` };
    return { page: `${base}/${part}s/${id}`, ...built.report };
  }
  if (part === 'scans') {
    const [profiles, runs, own] = await Promise.all([scanProfiles(project.id), scanRuns(project.id, { resourceId: scope?.ids ?? null, limit: Math.min(limit, 25) }), listOwnChecks(project.id)]);
    return {
      page: `${base}?tab=scans`,
      running: runningScan(project.id) !== null,
      plans: profiles.map((profile) => ({ name: say(profile.name), on: profile.enabled, cron: profile.cron, timeZone: profile.timeZone, depth: profile.scope.depth, areas: profile.scope.areas, reportFiles: profile.report.formats, lastRunAt: iso(profile.lastRunAt), nextRunAt: iso(profile.nextRunAt) })),
      runs: runs.rows.map((run) => ({ id: run.id, page: `${base}/scans/${run.id}`, name: say(run.name), status: run.status, trigger: run.trigger, by: run.by, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt), resources: run.resources, passed: run.passed, critical: run.crit, warnings: run.warn, notes: run.info, couldNotBeRead: run.errors, newProblems: run.opened, solved: run.resolved, reportFiles: run.reports.map((file) => file.format), ...importedFrom(run) })),
      checksTheTeamWrote: own.map((check) => ({ name: check.name, looksAt: say(`security.own.kind.${check.kind}`), severity: check.severity, on: check.enabled, onlyOnChosenResources: check.resourceIds.length || undefined, lastRun: check.last ? { ...check.last, at: iso(check.last.at) } : null })),
    };
  }
  if (part === 'blocks') {
    const [blocks, places, settings] = await Promise.all([listBlocks(project.id, { limit: 200 }), blockPlaces(project.id), securitySettings(project.id)]);
    const titles = new Map(places.map((place) => [place.id, placeTitle(place, say)]));
    const health = new Map(places.map((place) => [place.id, place.health]));
    return {
      page: `${base}?tab=attacks&part=blocks`,
      places: places.map((place) => ({
        name: titles.get(place.id),
        kind: say(`security.block.method.${place.kind}`),
        state: say(`security.place.health.${place.health}`),
        chosenByItself: place.byDefault,
        addressesBlockedHere: place.blocked,
        changesWaiting: place.waiting,
        problem: place.state.problem ? translateDynamic('en', place.state.problem.key, place.state.problem.params, place.state.problem.key) : null,
        lastPutInPlace: iso(place.state.appliedAt),
      })),
      trusted: settings.watch.allow,
      blocks: blocks.slice(0, limit).map((block) => ({ address: block.address, status: say(`security.block.status.${blockStanding(block.status, health.get(block.placeId ?? ''))}`), place: (block.placeId && titles.get(block.placeId)) || say(`security.block.method.${block.method}`), reason: block.reason, origin: block.origin, by: block.createdBy, since: iso(block.createdAt), until: iso(block.expiresAt), attack: block.attackId, error: block.error ? say(block.error) : null })),
    };
  }
  const items = await localInventory(project.id);
  return { page: base, inventory: items.slice(0, 200).map((item) => ({ kind: item.kind, name: item.name, account: item.account, detail: item.detail, expiresAt: item.expiresAt ? new Date(item.expiresAt).toISOString() : null })) };
}

export async function securityDigest(project: Project, seen: (id: string) => boolean): Promise<object> {
  const [posture, attacks, blocked, settings] = await Promise.all([
    securityPosture(project.id),
    activeAttacks(project.id),
    blockedCount(project.id),
    securitySettings(project.id),
  ]);
  return {
    page: `/p/${project.slug}/security`,
    lastCheckedAt: iso(posture.checkedAt),
    passed: posture.posture.passed,
    critical: posture.posture.crit,
    warnings: posture.posture.warn,
    notes: posture.posture.info,
    couldNotBeRead: posture.posture.unread,
    activeAttacks: attacks.filter((attack) => seen(attack.resourceId)).slice(0, 10).map((attack) => ({ id: attack.id, page: `/p/${project.slug}/security/attacks/${attack.id}`, ...shortAttack(attack) })),
    blockedAddresses: blocked,
    watchingForAttacks: settings.watch.enabled,
  };
}
