import { describe, expect, it } from 'vitest';
import { fillTemplate, placeholderInstruction, placeholdersIn, renderResult, signatureOf, templateParams } from '@/core/claude/playbook';
import type { AnalysisResult } from '@/core/claude/prompts';
import { NOTIFICATION_GROUPS, NOTIFICATION_KINDS, SELECTABLE_KINDS, channelWants, slackPayload } from '@/core/notifications/types';
import { connectionKindsFor, dockerConnectionSchema, kubernetesConnectionSchema, providerOfConnection, providerOfPlatform, suggestedProviders } from '@/core/providers/registry';
import { decodeCursor, encodeCursor, pageOf, pageSize } from '@/services/db/cursor';

describe('playbook templates', () => {
  const template: AnalysisResult = {
    summary: '{subject} is {pending} messages behind on {resource}.',
    risk: 'high',
    causes: ['Consumers on {subject} ack slower than {rate}/s arrive.'],
    actions: [{ title: 'Scale {resource}', detail: 'Raise max instances above {instances}; keep JSON {"a": 1} as written.', urgency: 'now', kind: 'scale', automatable: true }],
    watch: ['{subject} backlog'],
  };

  it('fills known placeholders with this moment’s values and leaves everything else alone', () => {
    const filled = renderResult(template, { subject: 'EVENTS/router', pending: 12500, resource: 'edge', rate: 4.2 });
    expect(filled.summary).toBe('EVENTS/router is 12,500 messages behind on edge.');
    expect(filled.causes[0]).toBe('Consumers on EVENTS/router ack slower than 4.2/s arrive.');
    expect(filled.actions[0]?.detail).toContain('{instances}');
    expect(filled.actions[0]?.detail).toContain('{"a": 1}');
  });

  it('keeps only scalar parameters with placeholder-shaped names', () => {
    expect(templateParams({ ok: 1, 'bad name': 2, nested: { a: 1 }, text: 'x', nan: Number.NaN })).toEqual({ ok: 1, text: 'x' });
  });

  it('lists placeholders and tells Claude which values change', () => {
    expect(placeholdersIn('a {x} b {y.z} {1bad}')).toEqual(['x', 'y.z']);
    const words = placeholderInstruction({ subject: 'S', pending: 3 });
    expect(words).toContain('{subject} (now S)');
    expect(words).toContain('{pending} (now 3)');
    expect(placeholderInstruction({})).toBe('');
  });

  it('keys a playbook by resource and rule', () => {
    expect(signatureOf('r1', 'worker.backlog')).toBe('r1:worker.backlog');
    expect(signatureOf(null, 'nats.down')).toBe('project:nats.down');
  });

  it('formats numbers the way a reader expects', () => {
    expect(fillTemplate('{a} {b} {c}', { a: 0.0123, b: 3.5, c: 1234.56 })).toBe('0.012 3.5 1235');
  });
});

describe('cursor paging', () => {
  it('round-trips a cursor and rejects a tampered one', () => {
    const cursor = encodeCursor([1_700_000_000_000, 'abc']);
    expect(decodeCursor(cursor, ['number', 'string'])).toEqual([1_700_000_000_000, 'abc']);
    expect(decodeCursor(cursor, ['string', 'string'])).toBeNull();
    expect(decodeCursor('%%%', ['number'])).toBeNull();
    expect(decodeCursor(null, ['number'])).toBeNull();
  });

  it('uses the extra row only to tell whether another page exists', () => {
    const rows = [1, 2, 3, 4].map((id) => ({ id: `r${id}`, at: id }));
    const first = pageOf(rows, 3, (row) => [row.at, row.id]);
    expect(first.items.map((row) => row.id)).toEqual(['r1', 'r2', 'r3']);
    expect(decodeCursor(first.next, ['number', 'string'])).toEqual([3, 'r3']);
    expect(pageOf(rows.slice(0, 3), 3, (row) => [row.at, row.id]).next).toBeNull();
  });

  it('bounds the page size', () => {
    expect(pageSize(undefined)).toBe(30);
    expect(pageSize(500)).toBe(100);
    expect(pageSize(-1)).toBe(30);
  });
});

describe('notification routing', () => {
  it('offers every kind but the test and the direct page, each in exactly one group', () => {
    const grouped = NOTIFICATION_GROUPS.flatMap((group) => group.kinds);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...SELECTABLE_KINDS].sort()).toEqual(NOTIFICATION_KINDS.filter((kind) => kind !== 'channel.test' && kind !== 'incident.page').sort());
  });

  it('applies the severity floor and the kinds, but always lets a test through', () => {
    const channel = { minSeverity: 'WARN' as const, kinds: ['finding.opened'] };
    expect(channelWants(channel, 'finding.opened', 'CRIT')).toBe(true);
    expect(channelWants(channel, 'finding.opened', 'INFO')).toBe(false);
    expect(channelWants(channel, 'backup.failed', 'CRIT')).toBe(false);
    expect(channelWants({ minSeverity: 'CRIT', kinds: [] }, 'channel.test', 'INFO')).toBe(true);
    expect(channelWants({ minSeverity: 'INFO', kinds: [] }, 'analysis.ready', 'WARN')).toBe(true);
    expect(channelWants({ minSeverity: 'CRIT', kinds: ['backup.failed'] }, 'incident.page', 'INFO')).toBe(true);
    expect(channelWants({ minSeverity: 'INFO', kinds: ['finding.escalated'] }, 'incident.reopened', 'WARN')).toBe(true);
    expect(channelWants({ minSeverity: 'INFO', kinds: ['finding.resolved'] }, 'incident.resolved', 'WARN')).toBe(true);
  });

  it('draws a second button and the all-clear emoji when asked', () => {
    const payload = slackPayload({
      severity: 'WARN',
      emoji: ':white_check_mark:',
      severityLabel: 'Resolved',
      kindLabel: 'Finding resolved',
      project: 'P',
      title: 'Backlog',
      facts: [],
      sections: [],
      link: 'https://example.test/p/x',
      linkLabel: 'Open',
      extraLink: { url: 'https://example.test/p/x?analyse=1', label: 'Analyse' },
      footer: 'f',
    });
    const actions = payload.blocks.find((block) => (block as { type: string }).type === 'actions') as { elements: { url: string; style?: string }[] };
    expect(actions.elements.map((element) => element.url)).toEqual(['https://example.test/p/x', 'https://example.test/p/x?analyse=1']);
    expect(actions.elements[0]?.style).toBeUndefined();
    expect(payload.text.startsWith(':white_check_mark:')).toBe(true);
  });
});

describe('providers', () => {
  it('maps platforms and connections to their provider', () => {
    expect(providerOfPlatform('cloud_run_worker_pool')?.id).toBe('gcp');
    expect(providerOfPlatform('gcp_memorystore')?.id).toBe('gcp');
    expect(providerOfPlatform('docker')?.id).toBe('docker');
    expect(['aws_ecs', 'aws_lambda', 'aws_ec2', 'azure_container_app', 'azure_vm'].map((platform) => providerOfPlatform(platform)?.id)).toEqual(['aws', 'aws', 'aws', 'azure', 'azure']);
    expect(providerOfPlatform('none')).toBeUndefined();
    expect(providerOfConnection('kubernetes-cluster')?.id).toBe('kubernetes');
    expect(connectionKindsFor('docker')).toEqual(['docker-engine']);
  });

  it('suggests the clouds for cloud projects and Docker on premises, never a planned one', () => {
    expect(suggestedProviders('CLOUD').map((provider) => provider.id)).toEqual(['gcp', 'aws', 'azure', 'kubernetes']);
    expect(suggestedProviders('ONPREM').map((provider) => provider.id)).toEqual(['docker', 'kubernetes']);
    expect(suggestedProviders('HYBRID').some((provider) => provider.status === 'planned')).toBe(false);
  });

  it('checks connection addresses', () => {
    expect(dockerConnectionSchema.safeParse({ mode: 'socket', socketPath: '/var/run/docker.sock' }).success).toBe(true);
    expect(dockerConnectionSchema.safeParse({ mode: 'tcp', host: 'tcp://10.1.2.3:2376' }).success).toBe(true);
    expect(dockerConnectionSchema.safeParse({ mode: 'tcp', host: 'http://10.1.2.3' }).success).toBe(false);
    expect(kubernetesConnectionSchema.safeParse({ apiUrl: 'https://k8s:6443' }).success).toBe(true);
    expect(kubernetesConnectionSchema.safeParse({ apiUrl: 'http://k8s:6443' }).success).toBe(false);
  });
});
