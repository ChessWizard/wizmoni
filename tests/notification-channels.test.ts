import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  alertKey,
  channelConfigSchema,
  channelEditView,
  channelSecretOf,
  channelTarget,
  mergeChannelDraft,
  pagingAction,
  readChannelConfig,
} from '@/core/notifications/channels';
import type { ChannelConfig } from '@/core/notifications/channels';
import { NOTIFICATION_GROUPS, channelWants, slackPayload } from '@/core/notifications/types';
import type { SlackMessageInput } from '@/core/notifications/types';
import type { DeliveryContext } from '@/services/notifications/deliver';
import { channelTakes, deliver, emailHtml, opsgenieAlert, pagerDutyEvent, plainText, webhookSignature } from '@/services/notifications/deliver';
import type { IncidentMessageDetail } from '@/services/notifications/notify';
import { messageFor } from '@/services/notifications/notify';

const KEY = 'abcdefghijklmnopqrstuvwxyz012345';

const message: SlackMessageInput = {
  severity: 'CRIT',
  severityLabel: 'Critical',
  kindLabel: 'Incident opened',
  project: 'Payments',
  title: 'Incident #7: Redis <primary> is out of memory',
  body: 'Writes fail.',
  facts: [
    { label: 'Incident', value: '#7 · Open' },
    { label: 'Owner', value: '' },
  ],
  sections: [{ heading: 'What to do', lines: ['Raise maxmemory', 'Check the import'], numbered: true }],
  link: 'https://ops.example.com/p/payments/incidents/7',
  linkLabel: 'Open the incident',
  extraLink: { url: 'https://ops.example.com/ack/t', label: 'Acknowledge' },
  footer: 'Sent by wizmoni · incident.opened',
};

const context: DeliveryContext = {
  notificationId: 'n1',
  kind: 'incident.opened',
  severity: 'CRIT',
  at: new Date(Date.UTC(2026, 11, 13, 3, 0, 5)),
  project: { name: 'Payments', slug: 'payments' },
  incidentId: 'i7',
  findingId: 'f1',
  resource: 'redis-primary',
};

describe('channel settings', () => {
  it('reads every kind, and the plain Slack URL of older channels', () => {
    expect(readChannelConfig('slack', 'https://hooks.slack.com/services/T/B/x')).toEqual({ kind: 'slack', url: 'https://hooks.slack.com/services/T/B/x' });
    const pagerduty = channelSecretOf(channelConfigSchema.parse({ kind: 'pagerduty', routingKey: KEY }));
    expect(readChannelConfig('pagerduty', pagerduty)).toEqual({ kind: 'pagerduty', routingKey: KEY });
    expect(readChannelConfig('opsgenie', pagerduty)).toBeNull();
    expect(readChannelConfig('webhook', '{not json')).toBeNull();
    expect(readChannelConfig('email', null)).toBeNull();
  });

  it('rejects settings each service would refuse', () => {
    expect(channelConfigSchema.safeParse({ kind: 'slack', url: 'http://hooks.slack.com/x' }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'webhook', url: 'http://10.0.0.5:8080/hook' }).success).toBe(true);
    expect(channelConfigSchema.safeParse({ kind: 'webhook', url: 'ftp://host/x' }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'webhook', url: 'https://h/x', headers: [{ name: 'Bad Name', value: 'v' }] }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'pagerduty', routingKey: 'short' }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'opsgenie', apiKey: 'k', region: 'eu' }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'email', to: [] }).success).toBe(false);
    expect(channelConfigSchema.safeParse({ kind: 'email', to: ['not-an-address'] }).success).toBe(false);
  });

  it('never sends a stored secret back to the browser', () => {
    const webhook: ChannelConfig = { kind: 'webhook', url: 'https://hooks.example.com/in', signingSecret: 'sig-secret', headers: [{ name: 'Authorization', value: 'Bearer token-1' }] };
    const pagerduty: ChannelConfig = { kind: 'pagerduty', routingKey: KEY };
    const opsgenie: ChannelConfig = { kind: 'opsgenie', apiKey: 'genie-key-123456', region: 'eu' };
    expect(channelEditView(webhook)).toEqual({ kind: 'webhook', url: 'https://hooks.example.com/in', hasSigningSecret: true, headers: [{ name: 'Authorization', hasValue: true }] });
    expect(JSON.stringify(channelEditView(webhook))).not.toContain('token-1');
    expect(channelEditView(pagerduty)).toEqual({ kind: 'pagerduty', hint: '…2345' });
    expect(JSON.stringify(channelEditView(opsgenie))).not.toContain('genie-key');
    expect(channelTarget(webhook)).toBe('hooks.example.com');
    expect(channelTarget(opsgenie)).toBe('EU · …3456');
  });

  it('keeps stored secrets that the form leaves empty, and only for the same kind', () => {
    const previous: ChannelConfig = { kind: 'webhook', url: 'https://old.example.com', signingSecret: 'sig-secret', headers: [{ name: 'Authorization', value: 'Bearer token-1' }] };
    expect(mergeChannelDraft({ kind: 'webhook', url: 'https://new.example.com', signingSecret: null, headers: [{ name: 'authorization', value: '' }, { name: '', value: 'x' }] }, previous)).toEqual({
      kind: 'webhook',
      url: 'https://new.example.com',
      signingSecret: 'sig-secret',
      headers: [{ name: 'authorization', value: 'Bearer token-1' }],
    });
    expect(mergeChannelDraft({ kind: 'webhook', url: 'https://new.example.com', signingSecret: '', headers: [] }, previous)).toMatchObject({ signingSecret: '' });
    expect(mergeChannelDraft({ kind: 'pagerduty', routingKey: null }, { kind: 'pagerduty', routingKey: KEY })).toEqual({ kind: 'pagerduty', routingKey: KEY });
    expect(mergeChannelDraft({ kind: 'opsgenie', apiKey: null, region: 'us' }, { kind: 'pagerduty', routingKey: KEY })).toEqual({ kind: 'opsgenie', apiKey: '', region: 'us' });
    expect(mergeChannelDraft({ kind: 'email', to: ['a@example.com', '', 'a@example.com', 'b@example.com'] }, null)).toEqual({ kind: 'email', to: ['a@example.com', 'b@example.com'] });
  });
});

describe('routing notifications to channels', () => {
  it('lets a channel that takes finding messages also take the incident ones', () => {
    const channel = { minSeverity: 'WARN' as const, kinds: ['finding.opened', 'finding.resolved'] };
    expect(channelWants(channel, 'incident.opened', 'CRIT')).toBe(true);
    expect(channelWants(channel, 'incident.resolved', 'WARN')).toBe(true);
    expect(channelWants(channel, 'incident.acknowledged', 'CRIT')).toBe(false);
    expect(channelWants(channel, 'incident.opened', 'INFO')).toBe(false);
    expect(channelWants(channel, 'incident.page', 'INFO')).toBe(true);
    expect(NOTIFICATION_GROUPS.some((group) => group.kinds.includes('incident.page'))).toBe(false);
  });

  it('turns incident messages into paging actions with one alert per incident', () => {
    expect(pagingAction('incident.opened')).toBe('trigger');
    expect(pagingAction('incident.page')).toBe('trigger');
    expect(pagingAction('incident.acknowledged')).toBe('acknowledge');
    expect(pagingAction('incident.resolved')).toBe('resolve');
    expect(pagingAction('incident.update')).toBeNull();
    expect(alertKey({ incidentId: 'i7', findingId: 'f1', notificationId: 'n1', kind: 'incident.resolved' })).toBe('wizmoni-incident-i7');
    expect(alertKey({ incidentId: 'i7', findingId: 'f1', notificationId: 'n1', kind: 'finding.opened' })).toBe('wizmoni-finding-f1');
    expect(alertKey({ incidentId: 'i7', notificationId: 'n1', kind: 'backup.failed' })).toBe('wizmoni-incident-i7');
    expect(alertKey({ notificationId: 'n1', kind: 'backup.failed' })).toBe('wizmoni-backup.failed-n1');
    expect([pagingAction('blocking.failed'), pagingAction('blocking.restored')]).toEqual(['trigger', 'resolve']);
    expect(alertKey({ notificationId: 'n1', kind: 'blocking.failed', alert: 'blocking-p4' })).toBe(alertKey({ notificationId: 'n2', kind: 'blocking.restored', alert: 'blocking-p4' }));
    expect(channelTakes({ kind: 'pagerduty', routingKey: KEY }, 'analysis.ready')).toBe(false);
    expect(channelTakes({ kind: 'slack', url: 'https://hooks.slack.com/x' }, 'analysis.ready')).toBe(true);
  });

  it('builds the PagerDuty and Opsgenie requests', () => {
    const trigger = pagerDutyEvent(KEY, 'trigger', message, context, 'wizmoni-incident-i7') as Record<string, unknown>;
    expect(trigger).toMatchObject({ routing_key: KEY, event_action: 'trigger', dedup_key: 'wizmoni-incident-i7', client_url: message.link });
    expect(trigger.payload).toMatchObject({ severity: 'critical', component: 'redis-primary', class: 'incident.opened', summary: message.title });
    expect(pagerDutyEvent(KEY, 'acknowledge', message, context, 'wizmoni-incident-i7')).not.toHaveProperty('payload');
    expect(opsgenieAlert(message, context, 'wizmoni-incident-i7')).toMatchObject({ alias: 'wizmoni-incident-i7', priority: 'P1', entity: 'redis-primary', tags: ['wizmoni', 'incident.opened', 'crit'] });
  });

  it('writes email bodies with the text escaped and empty facts left out', () => {
    const html = emailHtml(message);
    expect(html).toContain('Redis &lt;primary&gt; is out of memory');
    expect(html).not.toContain('<primary>');
    expect(html).toContain('href="https://ops.example.com/ack/t"');
    const text = plainText(message);
    expect(text).toContain('1. Raise maxmemory');
    expect(text).not.toContain('Owner:');
    expect(text).toContain('Acknowledge: https://ops.example.com/ack/t');
  });

  it('hands links to files over in every kind of message, and nothing where there are none', () => {
    const files = { title: 'Report <files>', links: [{ url: 'https://ops.example.com/r/pdf?key=1&x=2', label: 'PDF & more' }, { url: 'https://ops.example.com/r/sarif', label: 'SARIF results' }] };
    const carrying = { ...message, files };
    const slack = JSON.stringify(slackPayload(carrying));
    expect(slack).toContain('*Report &lt;files&gt;*');
    expect(slack).toContain('<https://ops.example.com/r/pdf?key=1&x=2|PDF &amp; more>');
    expect(emailHtml(carrying)).toContain('<a href="https://ops.example.com/r/pdf?key=1&amp;x=2"');
    expect(plainText(carrying)).toContain('Report <files>\n- PDF & more: https://ops.example.com/r/pdf?key=1&x=2\n- SARIF results: https://ops.example.com/r/sarif');
    expect(pagerDutyEvent(KEY, 'trigger', carrying, context, 'k')).toMatchObject({ links: [{ text: 'Open the incident' }, { text: 'Acknowledge' }, { href: files.links[0].url, text: 'PDF & more' }, { text: 'SARIF results' }] });
    expect(JSON.stringify(slackPayload(message))).not.toContain('Report');
    expect(emailHtml({ ...message, files: { title: 'Report', links: [] } })).not.toContain('Report');
  });
});

describe('webhook delivery', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function listen(...statuses: number[]): Promise<{ url: string; requests: { headers: http.IncomingHttpHeaders; body: string }[] }> {
    const requests: { headers: http.IncomingHttpHeaders; body: string }[] = [];
    server = http.createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        const status = statuses[Math.min(requests.length, statuses.length - 1)];
        requests.push({ headers: request.headers, body });
        response.writeHead(status, { 'content-type': 'text/plain' });
        response.end(status >= 400 ? 'broken' : '');
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}/hooks/wizmoni`, requests };
  }

  it('posts signed JSON with the event headers and the extra headers', async () => {
    const { url, requests } = await listen(204);
    await deliver({ kind: 'webhook', url, signingSecret: 'sig-secret', headers: [{ name: 'Authorization', value: 'Bearer token-1' }] }, message, context);
    expect(requests).toHaveLength(1);
    const { headers, body } = requests[0];
    const timestamp = String(Math.floor(context.at.getTime() / 1000));
    expect(headers['x-wizmoni-event']).toBe('incident.opened');
    expect(headers['x-wizmoni-delivery']).toBe('n1');
    expect(headers['x-wizmoni-timestamp']).toBe(timestamp);
    expect(headers.authorization).toBe('Bearer token-1');
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-wizmoni-signature']).toBe(`sha256=${createHmac('sha256', 'sig-secret').update(`${timestamp}.${body}`).digest('hex')}`);
    expect(webhookSignature('sig-secret', timestamp, body)).toBe(headers['x-wizmoni-signature']);
    expect(JSON.parse(body)).not.toHaveProperty('files');
    await deliver({ kind: 'webhook', url, signingSecret: '', headers: [] }, { ...message, files: { title: 'Report', links: [{ url: 'https://ops.example.com/r/pdf', label: 'PDF document' }] } }, context);
    expect(JSON.parse(requests[1].body).files).toEqual([{ url: 'https://ops.example.com/r/pdf', label: 'PDF document' }]);
    expect(JSON.parse(body)).toMatchObject({ version: 1, kind: 'incident.opened', incidentId: 'i7', resource: 'redis-primary', actionLink: 'https://ops.example.com/ack/t', facts: [{ label: 'Incident', value: '#7 · Open' }] });
  });

  it('sends no signature without a secret and reports a refused delivery at once', async () => {
    const { url, requests } = await listen(400);
    await expect(deliver({ kind: 'webhook', url, signingSecret: '', headers: [] }, message, context)).rejects.toThrow(/answered 400 broken/);
    expect(requests).toHaveLength(1);
    expect(requests[0].headers['x-wizmoni-signature']).toBeUndefined();
  });

  it('tries once more after a server error, with the same delivery id', async () => {
    const { url, requests } = await listen(503, 204);
    await deliver({ kind: 'webhook', url, signingSecret: '', headers: [] }, message, context);
    expect(requests.map((request) => request.headers['x-wizmoni-delivery'])).toEqual(['n1', 'n1']);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    const { url: failing, requests: failed } = await listen(502);
    await expect(deliver({ kind: 'webhook', url: failing, signingSecret: '', headers: [] }, message, context)).rejects.toThrow(/answered 502/);
    expect(failed).toHaveLength(2);
  });
});

describe('incident messages', () => {
  const incident: IncidentMessageDetail = {
    id: 'i7',
    number: 7,
    status: 'OPEN',
    title: 'Checkout is slow',
    leadRuleKey: null,
    leadParams: {},
    startedAt: new Date(Date.UTC(2026, 11, 13, 3)),
    resolvedAt: null,
    root: 'redis-primary',
    findings: 3,
    activeFindings: 2,
    owner: null,
    ackUrl: 'https://ops.example.com/ack/token',
  };
  const project = { name: 'Payments', environment: 'CLOUD' };
  const base = { projectId: 'p1', severity: 'CRIT' as const, link: '/p/payments/incidents/7', incidentId: 'i7' };

  it('names the incident and offers the acknowledge link while it is open', () => {
    const opened = messageFor('en', { ...base, kind: 'incident.opened', titleKey: 'notif.incident.opened.title', bodyKey: 'notif.incident.opened.body', params: {} }, project, new Date(), null, incident);
    expect(opened.title).toBe('Incident #7: Checkout is slow');
    expect(opened.facts[0]).toEqual({ label: 'Incident', value: '#7 · Open' });
    expect(opened.facts.find((fact) => fact.label === 'Findings')?.value).toBe('2 active of 3');
    expect(opened.extraLink).toEqual({ url: 'https://ops.example.com/ack/token', label: 'Acknowledge' });
    const update = messageFor('en', { ...base, kind: 'incident.update', titleKey: 'notif.incident.update.title', bodyKey: 'notif.incident.update.body', params: { by: 'Ayşe', update: 'Rolled back' } }, project, new Date(), null, incident);
    expect(update.body).toBe('Ayşe: Rolled back');
    expect(update.extraLink).toBeUndefined();
  });

  it('says who is paged in the reader language', () => {
    const page = { ...base, kind: 'incident.page' as const, titleKey: 'notif.incident.page.title', bodyKey: 'notif.incident.page.body', params: { paged: 'msg:incident.paged.schedule', pagedName: 'Ayşe', pagedStep: 1, pagedRound: 2 } };
    const english = messageFor('en', page, project, new Date(), null, incident);
    expect(english.sections[0]).toEqual({ heading: 'Paged', lines: ['Ayşe (on call) · step 1, round 2'] });
    expect(english.body).toBe('Ayşe (on call) · step 1, round 2. Acknowledge to stop the escalation.');
    const turkish = messageFor('tr', page, project, new Date(), null, incident);
    expect(turkish.sections[0].lines).toEqual(['Ayşe (nöbetçi) · 1. adım, 2. tur']);
    expect(turkish.title).toBe('Olay #7 için çağrılıyorsun: Checkout is slow');
  });

  it('reports the duration once resolved', () => {
    const resolved = messageFor(
      'en',
      { ...base, kind: 'incident.resolved', titleKey: 'notif.incident.resolved.title', bodyKey: 'notif.incident.resolved.byBody', params: { by: 'Ayşe', minutes: 42 } },
      project,
      new Date(),
      null,
      { ...incident, status: 'RESOLVED', resolvedAt: new Date(Date.UTC(2026, 11, 13, 3, 42)), ackUrl: null },
    );
    expect(resolved.body).toBe('Ayşe resolved it after 42 min.');
    expect(resolved.facts.find((fact) => fact.label === 'Duration')?.value).toBe('42 min');
    expect(resolved.severityLabel).toBe('Resolved');
  });
});
