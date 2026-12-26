import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '@/services/auth/session';
import type { prisma as Client } from '@/services/db/client';
import { translateDynamic } from '@/shared/i18n/translate';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  locale: 'tr' as 'tr' | 'en',
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => fake.locale),
  getTheme: vi.fn(async () => 'dark'),
}));

describe.skipIf(!url)('incident titles in the inbox', () => {
  let prisma: typeof Client;
  let projectId = '';
  let userId = '';
  const ids = { auto: '', named: '', backup: '' };
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    const user = await prisma.user.create({ data: { email: `titles-${suffix}@example.com`, name: 'Başlık Testi', passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    userId = user.id;
    fake.user = { id: user.id, email: user.email, name: user.name, role: 'OWNER', locale: 'tr' };
    projectId = (await prisma.project.create({ data: { slug: `titles-pg-${suffix}`, name: 'Titles PG' } })).id;
    const finding = await prisma.finding.create({ data: { projectId, ruleKey: 'consumer.redelivery', fingerprint: `fp-${suffix}`, subject: 'orders/fulfiller', severity: 'CRIT', params: { consumer: 'fulfiller' }, evidence: {} } });
    const auto = await prisma.incident.create({ data: { projectId, number: 7, severity: 'CRIT', leadFindingId: finding.id } });
    await prisma.finding.update({ where: { id: finding.id }, data: { incidentId: auto.id } });
    const named = await prisma.incident.create({ data: { projectId, number: 8, severity: 'WARN', title: 'Ödeme API yavaş' } });
    const note = (data: { kind: string; titleKey: string; params: Record<string, string | number>; incidentId?: string }) => prisma.notification.create({ data: { projectId, severity: 'CRIT', bodyKey: null, ...data } });
    ids.auto = (await note({ kind: 'incident.resolved', titleKey: 'notif.incident.resolved.title', params: { minutes: 16 }, incidentId: auto.id })).id;
    ids.named = (await note({ kind: 'incident.opened', titleKey: 'notif.incident.opened.title', params: { title: 'eski', number: 1 }, incidentId: named.id })).id;
    ids.backup = (await note({ kind: 'backup.succeeded', titleKey: 'notif.backup.succeeded.title', params: { policy: 'nightly', title: 'kalsın' } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('fills the incident number and a title in the reader language', async () => {
    const { notificationsPage } = await import('@/services/notifications/list');
    const render = async (locale: 'tr' | 'en') => {
      const page = await notificationsPage(projectId, null, undefined, locale);
      return Object.fromEntries(page.items.map((item) => [item.id, { text: translateDynamic(locale, item.titleKey, item.params, item.titleKey), params: item.params }]));
    };
    const tr = await render('tr');
    expect(tr[ids.auto].text).toBe('Olay #7 çözüldü: Yeniden teslim iş kaybettiriyor');
    expect(tr[ids.named].text).toBe('Olay #8: Ödeme API yavaş');
    expect(tr[ids.backup].params).toEqual({ policy: 'nightly', title: 'kalsın' });
    const en = await render('en');
    expect(en[ids.auto].text).toBe('Incident #7 resolved: Redelivery is costing work');
    expect(en[ids.auto].params).toMatchObject({ minutes: 16, number: 7 });
  });

  it('fills them in the header feed too', async () => {
    const route = await import('@/app/api/projects/[id]/notifications/route');
    fake.locale = 'en';
    const response = await route.GET(new Request(`http://localhost/api/projects/${projectId}/notifications`), { params: Promise.resolve({ id: projectId }) });
    const body = (await response.json()) as { latest: { id: string; titleKey: string; params: Record<string, string | number> }[] };
    const item = body.latest.find((entry) => entry.id === ids.auto);
    expect(item?.params).toMatchObject({ number: 7, title: 'Redelivery is costing work', minutes: 16 });
    expect(translateDynamic('en', item?.titleKey ?? '', item?.params, '')).not.toContain('{');
  });

  it('names incidents the same way for channel messages', async () => {
    const { incidentTitle } = await import('@/services/notifications/incident-names');
    expect(incidentTitle('tr', { number: 3, title: '  ', leadRuleKey: null, leadParams: {} })).toBe('#3');
    expect(incidentTitle('en', { number: 3, title: null, leadRuleKey: 'consumer.redelivery', leadParams: {} })).toBe('Redelivery is costing work');
    expect(incidentTitle('en', { number: 3, title: 'Checkout down', leadRuleKey: 'consumer.redelivery', leadParams: {} })).toBe('Checkout down');
  });
});
