import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Assessment } from '@/core/claude/assessment';
import { readFailure } from '@/core/claude/failures';
import { CLAUDE_TEXT_MAX } from '@/core/claude/limits';
import { TEXT_TOO_LONG } from '@/core/claude/text';
import { periodicSettingsSchema, startOfUtcDay } from '@/core/claude/periodic';
import type { PeriodicSettings } from '@/core/claude/periodic';
import type { AnalysisResult } from '@/core/claude/prompts';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as NotifyModule from '@/services/notifications/notify';
import type * as ForecastModule from '@/services/planning/forecast';
import type { ForecastReport, ForecastRow } from '@/services/planning/forecast';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  apiKey: 'sk-ant-test' as string | null,
  gate: null as null | Promise<void>,
  failWith: null as null | string,
  answer: null as null | (() => unknown),
  assessment: null as null | (() => unknown),
  periodic: null as null | Record<string, unknown>,
  forecasts: new Map<string, unknown>(),
  analysisCalls: [] as { context: string; instruction: string }[],
  structuredCalls: [] as { context: string; instruction: string }[],
  notified: [] as { titleKey: string; link?: string; projectId: string }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'en'),
  getTheme: vi.fn(async () => 'dark'),
}));

vi.mock('@/services/claude/context', () => ({
  buildContext: vi.fn(async () => 'LIVE CONTEXT'),
}));

vi.mock('@/services/notifications/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof NotifyModule>()),
  notify: vi.fn(async (input: { titleKey: string; link?: string; projectId: string }) => {
    fake.notified.push({ titleKey: input.titleKey, link: input.link, projectId: input.projectId });
  }),
}));

vi.mock('@/services/planning/forecast', async (importOriginal) => {
  const original = await importOriginal<typeof ForecastModule>();
  return {
    ...original,
    forecastReport: vi.fn(async (projectId: string, now?: number) => fake.forecasts.get(projectId) ?? { at: now ?? Date.now(), settings: { warnDays: 30, critDays: 7 }, targetUtilization: 0.8, rows: [], short: [] }),
  };
});

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' }, periodic: (fake.periodic as typeof settings.periodic | null) ?? settings.periodic };
    }),
    anthropicKey: vi.fn(async () => ({ key: fake.apiKey, source: fake.apiKey ? 'settings' : 'none' })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiAnalysis: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.analysisCalls.push({ context: input.context, instruction: input.instruction });
    if (fake.gate) await fake.gate;
    if (fake.failWith) throw new Error(fake.failWith);
    if (!fake.answer) throw new Error('no answer prepared');
    return { result: fake.answer(), text: '', model: 'claude-test' };
  }),
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.structuredCalls.push({ context: input.context, instruction: input.instruction });
    if (!fake.assessment) throw new Error('no assessment prepared');
    return { result: fake.assessment(), text: '', model: 'claude-test' };
  }),
}));

const HOUR = 3_600_000;
const NOW = startOfUtcDay(Date.now()) + 9 * HOUR;

function answer(summary: string): AnalysisResult {
  return {
    summary,
    risk: 'high',
    causes: ['fulfiller acknowledges slower than ORDERS receives'],
    actions: [{ title: 'Add a fulfiller replica', detail: 'Run 3 replicas instead of 2.', urgency: 'soon', kind: 'scale', automatable: false }],
    watch: ['consumer.ORDERS/fulfiller.backlog'],
  };
}

function forecastRow(resourceId: string, limitAt: number): ForecastRow {
  return {
    id: `${resourceId}|disk_pct`,
    resourceId,
    resourceName: 'orders-db',
    kind: 'postgres',
    key: 'disk_pct',
    unit: 'pct',
    current: 62,
    limit: 100,
    limitSource: 'const',
    target: 80,
    seasonality: 'none',
    confidence: 'high',
    error: 0.05,
    spanDays: 30,
    growthPerWeek: 1.5,
    growthPct: 0.024,
    toTarget: { expectedAt: limitAt - 30 * 24 * HOUR, earliestAt: null, already: false },
    toLimit: { expectedAt: limitAt, earliestAt: limitAt - 10 * 24 * HOUR, already: false },
    status: 'ok',
    history: [{ at: NOW - HOUR, value: 62 }],
    forecast: [],
  } as unknown as ForecastRow;
}

function report(rows: ForecastRow[]): ForecastReport {
  return { at: NOW, settings: { warnDays: 30, critDays: 7 }, targetUtilization: 0.8, rows, short: [] } as unknown as ForecastReport;
}

describe.skipIf(!url)('Claude on findings and scheduled assessments on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function user(name: string, role: 'ADMIN' | 'DEVELOPER' | 'VIEWER') {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  async function settle(id: string): Promise<string> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const row = await prisma.analysis.findUnique({ where: { id }, select: { status: true } });
      if (row && row.status !== 'RUNNING') return row.status;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`analysis ${id} is still running`);
  }

  function gate(): () => void {
    let open = () => undefined as void;
    fake.gate = new Promise<void>((resolve) => {
      open = () => {
        fake.gate = null;
        resolve();
      };
    });
    return () => open();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('asks Claude about a finding where it is shown, joins a running answer, follows up, reuses the playbook and retries a failure', async () => {
    const { analysisDetailAction, askFindingAction, findingThreadAction, followUpAction, retryAnalysisAction } = await import('@/features/insights/claude-actions');
    const project = await prisma.project.create({ data: { slug: `ask-${suffix}`, name: `ask ${suffix}` } });
    projects.push(project.id);
    const resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'nats', name: 'orders-nats', config: {} } });
    const finding = await prisma.finding.create({
      data: { projectId: project.id, resourceId: resource.id, ruleKey: 'consumer.redelivery', fingerprint: `fp-${suffix}`, subject: 'ORDERS/fulfiller', severity: 'CRIT', params: { consumer: 'fulfiller', stream: 'ORDERS' }, evidence: {} },
    });
    const operator = await user('ask-operator', 'DEVELOPER');
    const viewer = await user('ask-viewer', 'VIEWER');

    fake.user = viewer;
    await expect(askFindingAction(finding.id, {})).rejects.toThrow('forbidden');
    expect(await findingThreadAction(finding.id)).toEqual({ rootId: null, running: false, followUps: 0 });

    fake.user = operator;
    fake.answer = () => answer('fulfiller falls behind ORDERS');
    let open = gate();
    const first = await askFindingAction(finding.id, { language: 'en' });
    if ('error' in first) throw new Error(first.error);
    expect(first.reused).toBe(false);
    expect(await askFindingAction(finding.id, {})).toEqual({ id: first.id, reused: false });
    expect(await findingThreadAction(finding.id)).toEqual({ rootId: first.id, running: true, followUps: 0 });
    open();
    expect(await settle(first.id)).toBe('SUCCEEDED');
    expect(fake.analysisCalls).toHaveLength(1);
    expect(fake.analysisCalls[0].context).toContain('LIVE CONTEXT');
    expect(fake.analysisCalls[0].instruction).not.toContain('<question>');
    const root = await analysisDetailAction(first.id);
    expect(root).toMatchObject({ id: first.id, status: 'SUCCEEDED', kind: 'finding', trigger: 'manual', retry: 'here', canOperate: true, followUps: [], finding: { id: finding.id }, periodic: null });
    expect(root?.actions).toMatchObject({ summary: 'fulfiller falls behind ORDERS', risk: 'high' });
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'analysis.asked' } })).toBe(2);

    expect(await followUpAction(first.id, '   ', {})).toEqual({ error: 'claudeAsk.error.empty' });
    expect(await followUpAction(first.id, 'x'.repeat(CLAUDE_TEXT_MAX + 1), {})).toEqual({ error: TEXT_TOO_LONG });
    fake.answer = () => answer('The 14:02 deploy of fulfiller halved its batch size.');
    open = gate();
    const follow = await followUpAction(first.id, 'Which deploy started it?', {});
    if ('error' in follow) throw new Error(follow.error);
    expect(await followUpAction(first.id, 'And what else?', {})).toEqual({ error: 'claudeAsk.error.running' });
    expect(await findingThreadAction(finding.id)).toEqual({ rootId: first.id, running: true, followUps: 1 });
    open();
    expect(await settle(follow.id)).toBe('SUCCEEDED');
    const call = fake.analysisCalls[1];
    expect(call.instruction).toContain('<question>\nWhich deploy started it?\n</question>');
    expect(call.context).toContain('<earlier_analysis>');
    expect(call.context).toContain('fulfiller falls behind ORDERS');
    expect(await analysisDetailAction(follow.id)).toMatchObject({ question: 'Which deploy started it?', parentId: first.id, rootId: first.id, kind: 'finding' });
    expect((await analysisDetailAction(first.id))?.followUps).toEqual([{ id: follow.id, question: 'Which deploy started it?', status: 'SUCCEEDED', createdAt: expect.any(Number) }]);
    expect(await prisma.playbook.count({ where: { projectId: project.id } })).toBe(1);

    const reused = await askFindingAction(finding.id, {});
    if ('error' in reused) throw new Error(reused.error);
    expect(reused.reused).toBe(true);
    expect(fake.analysisCalls).toHaveLength(2);
    expect(await analysisDetailAction(reused.id)).toMatchObject({ reused: true, retry: 'none', status: 'SUCCEEDED' });

    fake.failWith = '400 {"type":"error","error":{"type":"invalid_request_error","message":"Schemas contains too many parameters with union types (17 parameters with type arrays or anyOf)."},"request_id":"req_011CXtestRequest"}';
    const fresh = await askFindingAction(finding.id, {}, true);
    if ('error' in fresh) throw new Error(fresh.error);
    expect(fresh.reused).toBe(false);
    expect(await settle(fresh.id)).toBe('FAILED');
    const failed = await analysisDetailAction(fresh.id);
    expect(failed?.retry).toBe('here');
    expect(readFailure(failed?.error)).toMatchObject({ kind: 'format', status: 400, requestId: 'req_011CXtestRequest' });

    fake.user = viewer;
    expect(await analysisDetailAction(fresh.id)).toMatchObject({ canOperate: false });
    await expect(retryAnalysisAction(fresh.id)).rejects.toThrow('forbidden');

    fake.user = operator;
    fake.failWith = null;
    const retried = await retryAnalysisAction(fresh.id);
    if ('error' in retried) throw new Error(retried.error);
    expect(retried.id).not.toBe(fresh.id);
    expect(await settle(retried.id)).toBe('SUCCEEDED');
    expect(await analysisDetailAction(retried.id)).toMatchObject({ kind: 'finding', finding: { id: finding.id }, status: 'SUCCEEDED' });
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'analysis.retried' } })).toBe(1);
  });

  it('runs scheduled assessments on time and within the budget, skips unchanged data and records every run', async () => {
    const { periodicTick } = await import('@/services/claude/periodic');
    const { assessmentAction, analysisDetailAction, runAssessmentAction } = await import('@/features/insights/claude-actions');
    const { analysesPage } = await import('@/services/claude/history');
    const project = await prisma.project.create({ data: { slug: `assess-${suffix}`, name: `assess ${suffix}` } });
    const quiet = await prisma.project.create({ data: { slug: `assess-quiet-${suffix}`, name: `assess quiet ${suffix}` } });
    projects.push(project.id, quiet.id);
    const database = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: 'orders-db', config: {} } });
    await prisma.resource.create({ data: { projectId: quiet.id, kind: 'postgres', name: 'quiet-db', config: {} } });
    const operator = await user('assess-operator', 'DEVELOPER');
    const viewer = await user('assess-viewer', 'VIEWER');
    const limitAt = Date.UTC(2027, 3, 5);
    fake.forecasts.set(project.id, report([forecastRow(database.id, limitAt)]));
    const settings: PeriodicSettings = periodicSettingsSchema.parse({
      system: { enabled: false },
      whatif: { enabled: false },
      forecast: { enabled: true, everyHours: 1, dailyLimit: 1, projectIds: [project.id], notifyRisk: 'high' },
    });
    fake.periodic = settings;
    const assessment: Assessment = {
      summary: 'orders-db fills its disk in March, sooner than the trend says.',
      risk: 'high',
      confidence: 'medium',
      items: [{ ref: `${database.id}|disk_pct`, title: 'orders-db disk', detail: 'Two deploys added indexes.', risk: 'high', expectedAt: '2027-03-20', estimate: 'sooner', confidence: 'medium' }],
      assumptions: ['Write volume keeps growing as in the last month.'],
      actions: [{ title: 'Grow the volume', detail: 'Raise it to 200 GB.', urgency: 'soon' }],
      watch: ['disk_pct'],
    };
    fake.assessment = () => assessment;
    fake.notified.length = 0;

    await periodicTick(NOW);
    expect(fake.structuredCalls).toHaveLength(1);
    const call = fake.structuredCalls[0];
    expect(call.context).toContain('LIVE CONTEXT');
    expect(call.context).toContain('<recent_incidents');
    expect(call.context).toContain('<recent_deploys');
    expect(call.context).toContain('<computed_analysis kind="forecast"');
    expect(call.context).toContain(`${database.id}|disk_pct`);
    const rows = await prisma.analysis.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'forecast', trigger: 'review', status: 'SUCCEEDED', engine: 'api', model: 'claude-test', summary: assessment.summary });
    expect(rows[0].actions).toEqual(assessment);
    expect((rows[0].input as { periodic: string; window: { from: number; to: number } }).periodic).toBe('forecast');
    expect((rows[0].input as { window: { from: number; to: number } }).window.to).toBe(NOW);
    expect(await prisma.analysis.count({ where: { projectId: quiet.id } })).toBe(0);
    expect(fake.notified).toEqual([{ titleKey: 'notif.assessment.forecast', link: `/p/${project.slug}/insights?tab=analyses&a=${rows[0].id}`, projectId: project.id }]);

    await periodicTick(NOW + 2 * HOUR);
    expect(fake.structuredCalls).toHaveLength(1);

    fake.periodic = { ...settings, forecast: { ...settings.forecast, dailyLimit: 5 } };
    await periodicTick(NOW + 2 * HOUR);
    expect(fake.structuredCalls).toHaveLength(1);
    expect(await prisma.analysis.count({ where: { projectId: project.id } })).toBe(1);

    fake.forecasts.set(project.id, report([forecastRow(database.id, Date.UTC(2027, 1, 10))]));
    await periodicTick(NOW + 4 * HOUR);
    expect(fake.structuredCalls).toHaveLength(2);
    expect(await prisma.analysis.count({ where: { projectId: project.id, trigger: 'review' } })).toBe(2);

    fake.user = viewer;
    const state = await assessmentAction(project.id, 'forecast');
    expect(state).toMatchObject({ canRun: false, latest: { status: 'SUCCEEDED', assessment: { risk: 'high' } }, current: null, schedule: { enabled: true, everyHours: 1, used: 2, limit: 5, hasKey: true, inScope: true } });
    expect(await assessmentAction(project.id, 'nothing')).toBeNull();
    await expect(runAssessmentAction(project.id, 'forecast')).rejects.toThrow('forbidden');

    fake.user = operator;
    const manual = await runAssessmentAction(project.id, 'forecast');
    if ('error' in manual) throw new Error(manual.error);
    expect(await settle(manual.id)).toBe('SUCCEEDED');
    expect(fake.structuredCalls).toHaveLength(3);
    expect((await assessmentAction(project.id, 'forecast'))?.schedule.used).toBe(2);
    expect(await analysisDetailAction(manual.id)).toMatchObject({ periodic: 'forecast', retry: 'periodic', trigger: 'manual', source: `/p/${project.slug}/planning`, window: { to: NOW } });
    const listed = await analysesPage(project.id, 'all', null);
    expect(listed.items.map((item) => item.periodic)).toEqual(['forecast', 'forecast', 'forecast']);

    expect(await runAssessmentAction(quiet.id, 'forecast')).toEqual({ error: 'claudeAnalyses.error.empty' });
    fake.apiKey = null;
    expect(await runAssessmentAction(project.id, 'forecast')).toEqual({ error: 'claudeAnalyses.error.noKey' });
    await periodicTick(NOW + 30 * HOUR);
    expect(fake.structuredCalls).toHaveLength(3);
    fake.apiKey = 'sk-ant-test';
    fake.periodic = null;
  });

  it('saves the scheduled analysis settings only for people who configure, with known projects and resources', async () => {
    const { loadClaudeAnalysesAction, saveClaudeAnalysesAction } = await import('@/features/settings/claude-analyses-actions');
    const { periodicSettings, savePeriodicSettings } = await import('@/services/settings/settings');
    const project = await prisma.project.create({ data: { slug: `scope-${suffix}`, name: `scope ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `scope-other-${suffix}`, name: `scope other ${suffix}` } });
    projects.push(project.id, other.id);
    const mine = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: {} } });
    const foreign = await prisma.resource.create({ data: { projectId: other.id, kind: 'api', name: 'payments', config: {} } });
    const admin = await user('scope-admin', 'ADMIN');
    const operator = await user('scope-operator', 'DEVELOPER');
    const original = await periodicSettings();
    const edit = (patch: Partial<PeriodicSettings['system']>) => ({ ...original, system: { ...original.system, ...patch } });

    fake.user = operator;
    await expect(loadClaudeAnalysesAction()).rejects.toThrow('forbidden');
    await expect(saveClaudeAnalysesAction(edit({ everyHours: 6 }))).rejects.toThrow('forbidden');

    fake.user = admin;
    const loaded = await loadClaudeAnalysesAction();
    expect(loaded.settings.system.everyHours).toBe(original.system.everyHours);
    expect(loaded.usage.map((item) => item.analysis)).toEqual(['system', 'forecast', 'whatif']);
    expect(loaded.projects.find((item) => item.id === project.id)?.resources.map((item) => item.name)).toEqual(['orders-api']);
    expect(await saveClaudeAnalysesAction(edit({ model: 'no such model!' }))).toEqual({ error: 'claudeAnalyses.error.model', detail: expect.any(String) });
    expect(await saveClaudeAnalysesAction(edit({ projectIds: ['missing-project'] }))).toEqual({ error: 'claudeAnalyses.error.unknown' });
    expect(await saveClaudeAnalysesAction(edit({ projectIds: [project.id], resourceIds: [foreign.id] }))).toEqual({ error: 'claudeAnalyses.error.resourceProject' });
    try {
      expect(await saveClaudeAnalysesAction(edit({ everyHours: 6, dailyLimit: 3, projectIds: [project.id], resourceIds: [mine.id] }))).toEqual({ ok: 'form.saved' });
      expect((await periodicSettings()).system).toMatchObject({ everyHours: 6, dailyLimit: 3, projectIds: [project.id], resourceIds: [mine.id] });
      expect(await prisma.auditEvent.count({ where: { userId: admin.id, kind: 'settings.claudeAnalyses' } })).toBe(1);
    } finally {
      await savePeriodicSettings(original);
    }
    expect((await periodicSettings()).system.everyHours).toBe(original.system.everyHours);
  });

  it('shows an administrator only the projects they can open and keeps the restricted picks they cannot see', async () => {
    const { loadClaudeAnalysesAction, saveClaudeAnalysesAction } = await import('@/features/settings/claude-analyses-actions');
    const { periodicSettings, savePeriodicSettings } = await import('@/services/settings/settings');
    const open = await prisma.project.create({ data: { slug: `open-${suffix}`, name: `open ${suffix}` } });
    const closed = await prisma.project.create({ data: { slug: `closed-${suffix}`, name: `closed ${suffix}`, restricted: true } });
    projects.push(open.id, closed.id);
    const secret = await prisma.resource.create({ data: { projectId: closed.id, kind: 'api', name: 'ledger-api', config: {} } });
    const admin = await user('scope-outsider', 'ADMIN');
    const original = await periodicSettings();
    try {
      await savePeriodicSettings({ ...original, system: { ...original.system, projectIds: [closed.id], resourceIds: [secret.id] } });
      fake.user = admin;
      const loaded = await loadClaudeAnalysesAction();
      expect(loaded.projects.map((item) => item.id)).toContain(open.id);
      expect(loaded.projects.map((item) => item.id)).not.toContain(closed.id);
      expect(loaded.settings.system).toMatchObject({ projectIds: [], resourceIds: [] });
      expect(loaded.hidden.system).toBe(1);
      const edited = { ...loaded.settings, system: { ...loaded.settings.system, projectIds: [open.id] } };
      expect(await saveClaudeAnalysesAction({ ...edited, system: { ...edited.system, projectIds: [closed.id] } })).toEqual({ error: 'claudeAnalyses.error.unknown' });
      expect(await saveClaudeAnalysesAction(edited)).toEqual({ ok: 'form.saved' });
      expect((await periodicSettings()).system).toMatchObject({ projectIds: [open.id, closed.id], resourceIds: [secret.id] });
    } finally {
      await savePeriodicSettings(original);
    }
  });
});
