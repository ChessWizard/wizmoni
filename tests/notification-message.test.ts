import { describe, expect, it } from 'vitest';
import { codedParam } from '@/core/format/coded';
import { slackPayload } from '@/core/notifications/types';
import { messageFor } from '@/services/notifications/notify';

const input = {
  projectId: 'p1',
  kind: 'finding.opened' as const,
  severity: 'WARN' as const,
  titleKey: 'rule.consumer.max_deliver.unlimited.title',
  bodyKey: 'rule.consumer.max_deliver.unlimited.message',
  params: { count: 2, consumers: 'ORDERS/billing, ORDERS/audit', resource: 'nats-prod' },
  link: '/p/payments/insights?f=1',
  findingId: 'f1',
};
const finding = { ruleKey: 'consumer.max_deliver.unlimited', subject: 'consumers', firstSeenAt: new Date(Date.UTC(2026, 11, 2, 9)), occurrences: 1, resource: { name: 'nats-prod', kind: 'nats' } };
const project = { name: 'Payments', environment: 'CLOUD' };

describe('a finding written for a channel', () => {
  it('carries the facts, the meaning and the numbered fixes in English', () => {
    const message = messageFor('en', input, project, new Date(Date.UTC(2026, 11, 2, 9, 5)), finding);
    expect(message.title).toBe('Consumers redeliver without limit');
    expect(message.body).toContain('2 consumers redeliver a failing message for ever: ORDERS/billing, ORDERS/audit.');
    expect(message.facts.map((fact) => fact.label)).toEqual(['Severity', 'Project', 'Resource', 'Where', 'Category', 'When']);
    expect(message.facts[2].value).toBe('nats-prod · NATS server');
    expect(message.sections.map((section) => section.heading)).toEqual(['What it means', 'What to do']);
    expect(message.sections[1].lines).toHaveLength(2);
    expect(() => slackPayload(message)).not.toThrow();
  });

  it('is written in Turkish for a Turkish channel', () => {
    const message = messageFor('tr', input, project, new Date(), finding);
    expect(message.title).toBe("Consumer'lar sınırsız yeniden teslim ediyor");
    expect(message.sections[1].heading).toBe('Ne yapmalı');
    expect(message.linkLabel).toBe("wizmoni'de aç");
  });

  it('names a place that stopped blocking with its reason, and says that it works again as good news', () => {
    const params = { place: 'msg:security.block.method.list', count: 3, problem: 'security.place.problem.command {"command":"nginx -t","said":"no such file"}' };
    const broken = messageFor('en', { projectId: 'p1', kind: 'blocking.failed', severity: 'WARN', titleKey: 'notif.blocking.failed.title', bodyKey: 'notif.blocking.failed.body', params }, project, new Date(), null);
    expect([broken.kindLabel, broken.title, broken.body]).toEqual(['Blocking not working', 'Blocking does not work: List address', 'Addresses that should be blocked there: 3. nginx -t failed: no such file']);
    expect([broken.severityLabel, broken.emoji]).toEqual(['Warning', undefined]);
    const silent = messageFor('en', { projectId: 'p1', kind: 'blocking.failed', severity: 'WARN', titleKey: 'notif.blocking.failed.title', bodyKey: 'notif.blocking.failed.body', params: { ...params, count: 1, problem: codedParam('security.place.healthHint.silent') } }, project, new Date(), null);
    expect(silent.body).toMatch(/^Addresses that should be blocked there: 1\. No server has read the list for more than ten minutes\./);
    const works = messageFor('tr', { projectId: 'p1', kind: 'blocking.restored', severity: 'WARN', titleKey: 'notif.blocking.restored.title', bodyKey: 'notif.blocking.restored.body', params: { place: 'Vitrin', count: 3 } }, project, new Date(), null);
    expect([works.title, works.body, works.emoji]).toEqual(['Engelleme yeniden çalışıyor: Vitrin', 'Şu an orada engelli adres sayısı: 3.', ':white_check_mark:']);
    expect(works.severityLabel).toBe('Çözüldü');
  });

  it('gives a failed backup its policy, resource and first steps', () => {
    const backup = { ...input, kind: 'backup.failed' as const, severity: 'CRIT' as const, titleKey: 'notif.backup.failed.title', bodyKey: 'notif.backup.failed.body', params: { policy: 'nightly', error: 'nats: timeout', resource: 'nats-prod' }, findingId: undefined };
    const message = messageFor('en', backup, project, new Date(), null);
    expect(message.facts.find((fact) => fact.label === 'Backup policy')?.value).toBe('nightly');
    expect(message.facts.find((fact) => fact.label === 'Resource')?.value).toBe('nats-prod');
    expect(message.sections[0].lines).toHaveLength(2);
  });
});
