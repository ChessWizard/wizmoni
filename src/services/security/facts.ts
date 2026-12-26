import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import type { AttackValues } from '@/core/flows/types';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import type { AttackRow } from './attacks';
import { attackById } from './attacks';

const AGENT_MAX = 120;
const PATH_MAX = 200;

export interface AttackFacts {
  id: string;
  type: AttackRow['type'];
  group: AttackRow['group'];
  owasp: string | null;
  severity: AttackRow['severity'];
  stage: AttackRow['stage'];
  status: AttackRow['status'];
  resource: { id: string; name: string; kind: string };
  startedAt: string;
  lastSeenAt: string;
  requests: number;
  peakPerMinute: number;
  addresses: number;
  sources: { address: string; requests: number; agent: string; lastAt: string }[];
  routes: { method: string; path: string; requests: number; answered: number }[];
  answers: AttackRow['answers'];
  detail: AttackRow['detail'];
  blocked: number;
  partial: boolean;
  link: string | null;
}

export function factsOf(attack: AttackRow, slug: string): AttackFacts {
  return {
    id: attack.id,
    type: attack.type,
    group: attack.group,
    owasp: attack.owasp,
    severity: attack.severity,
    stage: attack.stage,
    status: attack.status,
    resource: { id: attack.resourceId, name: attack.resourceName, kind: attack.resourceKind },
    startedAt: new Date(attack.startedAt).toISOString(),
    lastSeenAt: new Date(attack.lastSeenAt).toISOString(),
    requests: attack.requests,
    peakPerMinute: attack.peakPerMinute,
    addresses: attack.addresses,
    sources: attack.sources.map((source) => ({ address: source.address, requests: source.requests, agent: (source.agent ?? '').slice(0, AGENT_MAX), lastAt: new Date(source.lastAt).toISOString() })),
    routes: attack.routes.map((route) => ({ method: route.method, path: route.path.slice(0, PATH_MAX), requests: route.requests, answered: route.answered })),
    answers: attack.answers,
    detail: attack.detail,
    blocked: attack.blocked,
    partial: attack.partial,
    link: publicUrl(`/p/${slug}/security/attacks/${attack.id}`) ?? null,
  };
}

export async function attackFacts(projectId: string, attackId: string): Promise<AttackFacts | null> {
  const [attack, project] = await Promise.all([attackById(projectId, attackId), prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } })]);
  return attack && project ? factsOf(attack, project.slug) : null;
}

export function attackValues(facts: AttackFacts, locale: Locale): AttackValues {
  const count = new Intl.NumberFormat(NUMBER_LOCALE[locale]);
  return {
    type: translateDynamic(locale, `attack.type.${facts.type}`, undefined, facts.type),
    resource: facts.resource.name,
    severity: translateDynamic(locale, `severity.${facts.severity}`, undefined, facts.severity),
    stage: translateDynamic(locale, `attack.stage.${facts.stage}`, undefined, facts.stage),
    requests: count.format(facts.requests),
    addresses: count.format(facts.addresses),
    sources: facts.sources
      .slice(0, 10)
      .map((source) => source.address)
      .join(', '),
    link: facts.link ?? '',
  };
}

export interface ScanFacts {
  id: string;
  name: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  resources: number;
  passed: number;
  failed: number;
  unread: number;
  critical: number;
  warnings: number;
  notes: number;
  opened: number;
  resolved: number;
  link: string | null;
}

export async function scanFacts(projectId: string, runId: string, locale: Locale): Promise<ScanFacts | null> {
  const run = await prisma.securityScanRun.findFirst({ where: { id: runId, projectId }, include: { project: { select: { slug: true } } } });
  if (!run) return null;
  return {
    id: run.id,
    name: translateDynamic(locale, run.name, undefined, run.name),
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    resources: run.resources,
    passed: run.passed,
    failed: run.failed,
    unread: run.errors,
    critical: run.crit,
    warnings: run.warn,
    notes: run.info,
    opened: run.opened,
    resolved: run.resolved,
    link: publicUrl(`/p/${run.project.slug}/security/scans/${run.id}`) ?? null,
  };
}
