import type { Severity } from '../rules/types';
import { severityRank } from '../rules/types';
import type { AttackReading, AttackRoute, AttackSource, AttackStage, AttackType } from './attacks';
import { ATTACK_STAGES, KEPT_ROUTES, KEPT_SOURCES, findingOf } from './attacks';
import type { CheckOutcome } from './checks';
import { failed, passed, worstOf } from './checks';

export const ATTACK_STATUSES = ['ACTIVE', 'ENDED', 'DISMISSED'] as const;
export type AttackStatus = (typeof ATTACK_STATUSES)[number];

export const CAMPAIGN_QUIET_MS = 30 * 60_000;

export interface Campaign {
  id: string;
  type: AttackType;
  severity: Severity;
  stage: AttackStage;
  status: AttackStatus;
  startedAt: number;
  lastSeenAt: number;
  requests: number;
  peakPerMinute: number;
  addresses: number;
  sources: AttackSource[];
  routes: AttackRoute[];
  answers: AttackReading['answers'];
  detail: Record<string, string | number | boolean>;
  partial: boolean;
  readUntil: number;
}

export function laterStage(a: AttackStage, b: AttackStage): AttackStage {
  return ATTACK_STAGES.indexOf(b) > ATTACK_STAGES.indexOf(a) ? b : a;
}

export function mergeSources(a: readonly AttackSource[], b: readonly AttackSource[]): AttackSource[] {
  const all = new Map(a.map((item) => [item.address, { ...item }]));
  for (const item of b) {
    const found = all.get(item.address);
    if (!found) all.set(item.address, { ...item });
    else Object.assign(found, { requests: found.requests + item.requests, firstAt: Math.min(found.firstAt, item.firstAt), ...(item.lastAt >= found.lastAt ? { lastAt: item.lastAt, agent: item.agent || found.agent } : {}) });
  }
  return [...all.values()].sort((x, y) => y.requests - x.requests).slice(0, KEPT_SOURCES);
}

export function mergeRoutes(a: readonly AttackRoute[], b: readonly AttackRoute[]): AttackRoute[] {
  const all = new Map(a.map((item) => [`${item.method} ${item.path}`, { ...item }]));
  for (const item of b) {
    const found = all.get(`${item.method} ${item.path}`);
    if (!found) all.set(`${item.method} ${item.path}`, { ...item });
    else Object.assign(found, { requests: found.requests + item.requests, answered: found.answered + item.answered });
  }
  return [...all.values()].sort((x, y) => y.answered - x.answered || y.requests - x.requests).slice(0, KEPT_ROUTES);
}

export type CampaignValues = Omit<Campaign, 'id' | 'status'>;

export function startCampaign(reading: AttackReading, readUntil: number, partial: boolean): CampaignValues {
  return {
    type: reading.type,
    severity: reading.severity,
    stage: reading.stage,
    startedAt: reading.firstAt,
    lastSeenAt: reading.lastAt,
    requests: reading.requests,
    peakPerMinute: reading.peakPerMinute,
    addresses: reading.addresses,
    sources: reading.sources,
    routes: reading.routes,
    answers: reading.answers,
    detail: reading.detail,
    partial,
    readUntil,
  };
}

export function continueCampaign(campaign: Campaign, reading: AttackReading, readUntil: number, partial: boolean): CampaignValues {
  const known = new Set(campaign.sources.map((source) => source.address));
  const fresh = reading.sources.filter((source) => !known.has(source.address)).length;
  const answers = { ...campaign.answers };
  for (const key of Object.keys(answers) as (keyof typeof answers)[]) answers[key] += reading.answers[key];
  const risen = ATTACK_STAGES.indexOf(reading.stage) >= ATTACK_STAGES.indexOf(campaign.stage);
  return {
    type: campaign.type,
    severity: severityRank(reading.severity) > severityRank(campaign.severity) ? reading.severity : campaign.severity,
    stage: laterStage(campaign.stage, reading.stage),
    startedAt: Math.min(campaign.startedAt, reading.firstAt),
    lastSeenAt: Math.max(campaign.lastSeenAt, reading.lastAt),
    requests: campaign.requests + reading.requests,
    peakPerMinute: Math.max(campaign.peakPerMinute, reading.peakPerMinute),
    addresses: Math.max(campaign.addresses + fresh, reading.addresses),
    sources: mergeSources(campaign.sources, reading.sources),
    routes: mergeRoutes(campaign.routes, reading.routes),
    answers,
    detail: risen ? { ...campaign.detail, ...reading.detail } : campaign.detail,
    partial: campaign.partial || partial,
    readUntil: Math.max(campaign.readUntil, readUntil),
  };
}

export function isOver(campaign: Pick<Campaign, 'lastSeenAt' | 'status'>, now: number, quietMs = CAMPAIGN_QUIET_MS): boolean {
  return campaign.status === 'ACTIVE' && now - campaign.lastSeenAt > quietMs;
}

export interface LogsRead {
  lines: number;
  partial: boolean;
  hours: number;
}

/** What a scan says about one kind of attack: the campaigns the logs showed, with where they came from and what they asked for. */
export function attackOutcome(check: string, campaigns: readonly Campaign[], read: LogsRead): CheckOutcome {
  const own = campaigns.filter((campaign) => findingOf(campaign.type, campaign.stage) === check);
  if (!own.length) return passed(check, { ...read });
  const lead = own.find((campaign) => campaign.severity === worstOf(own.map((item) => item.severity))) ?? own[0];
  const sources = own.reduce<AttackSource[]>((all, campaign) => mergeSources(all, campaign.sources), []);
  const routes = own.reduce<AttackRoute[]>((all, campaign) => mergeRoutes(all, campaign.routes), []);
  const requests = own.reduce((sum, item) => sum + item.requests, 0);
  return failed(
    check,
    lead.severity,
    { type: `msg:attack.type.${lead.type}`, requests, addresses: Math.max(sources.length, ...own.map((item) => item.addresses)), address: lead.sources[0]?.address ?? '', route: lead.routes[0]?.path ?? '', count: own.length },
    { ...read, type: lead.type, types: [...new Set(own.map((item) => item.type))], stage: own.map((item) => item.stage).reduce(laterStage), requests, sources: sources.map(({ address, requests: asked, agent }) => ({ address, requests: asked, agent: agent.slice(0, 120) })), routes: routes.map(({ method, path, requests: asked, answered }) => ({ method, path, requests: asked, answered })), attackIds: own.slice(0, 20).map((item) => item.id) },
  );
}

export interface CampaignHit {
  ruleKey: string;
  subject: string;
  severity: Severity;
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
}

export function campaignHits(campaigns: readonly Campaign[]): CampaignHit[] {
  const groups = new Map<string, Campaign[]>();
  for (const campaign of campaigns) {
    if (campaign.status !== 'ACTIVE') continue;
    const key = findingOf(campaign.type, campaign.stage);
    groups.set(key, [...(groups.get(key) ?? []), campaign]);
  }
  return [...groups.entries()].map(([ruleKey, own]) => {
    const sorted = [...own].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.requests - a.requests);
    const lead = sorted[0];
    const sources = sorted.reduce<AttackSource[]>((all, item) => mergeSources(all, item.sources), []);
    return {
      ruleKey,
      subject: 'traffic',
      severity: lead.severity,
      params: {
        type: `msg:attack.type.${lead.type}`,
        requests: sorted.reduce((sum, item) => sum + item.requests, 0),
        addresses: Math.max(...sorted.map((item) => item.addresses)),
        address: sources[0]?.address ?? '',
        route: lead.routes[0]?.path ?? '',
      },
      evidence: {
        types: sorted.map((item) => item.type),
        attacks: sorted.map((item) => ({ id: item.id, type: item.type, stage: item.stage, severity: item.severity, requests: item.requests, addresses: item.addresses, peakPerMinute: item.peakPerMinute, startedAt: new Date(item.startedAt).toISOString(), lastSeenAt: new Date(item.lastSeenAt).toISOString(), answers: item.answers, detail: item.detail, partial: item.partial })),
        sources: sources.slice(0, 10).map((source) => ({ address: source.address, requests: source.requests })),
        routes: lead.routes.slice(0, 10),
      },
    };
  });
}
