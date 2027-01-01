import { createHmac } from 'node:crypto';
import type { ChannelConfig } from '@/core/notifications/channels';
import { alertKey, opsgeniePriority, pagerDutySeverity, pagingAction } from '@/core/notifications/channels';
import type { NotificationKind, SlackMessageInput } from '@/core/notifications/types';
import { slackPayload } from '@/core/notifications/types';
import type { Severity } from '@/core/rules/types';
import { sendConsoleMail } from '@/services/mail/settings';

export interface DeliveryContext {
  notificationId: string;
  kind: NotificationKind;
  severity: Severity;
  at: Date;
  project: { name: string; slug: string };
  incidentId?: string | null;
  findingId?: string | null;
  resource?: string | null;
  alert?: string | null;
}

const TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 1_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function post(url: string, body: string, headers: Record<string, string>, expect: (status: number) => boolean = (status) => status >= 200 && status < 300): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'wizmoni', ...headers }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      if (attempt >= 2) throw error;
      await pause(RETRY_DELAY_MS);
      continue;
    }
    if (expect(response.status)) return;
    const text = await response.text().catch(() => '');
    if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
      await pause(RETRY_DELAY_MS);
      continue;
    }
    throw new Error(`${new URL(url).host} answered ${response.status} ${text.slice(0, 160)}`);
  }
}

export function plainText(message: SlackMessageInput): string {
  const lines = [message.title];
  if (message.body) lines.push('', message.body);
  const facts = message.facts.filter((fact) => fact.value);
  if (facts.length) lines.push('', ...facts.map((fact) => `${fact.label}: ${fact.value}`));
  for (const section of message.sections.filter((item) => item.lines.length)) {
    lines.push('', section.heading, ...section.lines.map((line, index) => `${section.numbered ? `${index + 1}.` : '-'} ${line}`));
  }
  if (message.files?.links.length) lines.push('', message.files.title, ...message.files.links.map((file) => `- ${file.label}: ${file.url}`));
  if (message.link) lines.push('', `${message.linkLabel}: ${message.link}`);
  if (message.extraLink?.url) lines.push(`${message.extraLink.label}: ${message.extraLink.url}`);
  lines.push('', message.footer);
  return lines.join('\n');
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const TONE: Record<Severity, string> = { CRIT: '#d4483b', WARN: '#d99a1e', INFO: '#3b82c4' };

export function emailHtml(message: SlackMessageInput): string {
  const tone = message.emoji ? '#2f9e6b' : TONE[message.severity];
  const facts = message.facts
    .filter((fact) => fact.value)
    .map((fact) => `<tr><td style="padding:4px 12px 4px 0;color:#667085;white-space:nowrap;vertical-align:top">${escapeHtml(fact.label)}</td><td style="padding:4px 0;color:#101828">${escapeHtml(fact.value)}</td></tr>`)
    .join('');
  const sections = message.sections
    .filter((section) => section.lines.length)
    .map((section) => {
      const tag = section.numbered ? 'ol' : 'ul';
      return `<h3 style="font-size:14px;margin:20px 0 6px;color:#101828">${escapeHtml(section.heading)}</h3><${tag} style="margin:0;padding-left:20px;color:#344054">${section.lines.map((line) => `<li style="margin:3px 0">${escapeHtml(line)}</li>`).join('')}</${tag}>`;
    })
    .join('');
  const files = message.files?.links.length
    ? `<h3 style="font-size:14px;margin:20px 0 6px;color:#101828">${escapeHtml(message.files.title)}</h3><p style="margin:0;line-height:1.8">${message.files.links.map((file) => `<a href="${escapeHtml(file.url)}" style="color:#0b6e99">${escapeHtml(file.label)}</a>`).join(' · ')}</p>`
    : '';
  const button = (url: string, label: string, primary: boolean) =>
    `<a href="${escapeHtml(url)}" style="display:inline-block;margin:0 8px 8px 0;padding:9px 16px;border-radius:6px;text-decoration:none;font-weight:600;${primary ? `background:${tone};color:#fff` : 'background:#f2f4f7;color:#101828'}">${escapeHtml(label)}</a>`;
  const buttons = [message.link ? button(message.link, message.linkLabel, true) : '', message.extraLink?.url ? button(message.extraLink.url, message.extraLink.label, false) : ''].join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<div style="max-width:640px;margin:24px auto;background:#fff;border-radius:10px;border-top:4px solid ${tone};padding:24px 28px">
<div style="font-size:12px;color:#667085;text-transform:uppercase;letter-spacing:.04em">${escapeHtml(message.severityLabel)} · ${escapeHtml(message.kindLabel)} · ${escapeHtml(message.project)}</div>
<h2 style="font-size:20px;margin:8px 0 12px;color:#101828">${escapeHtml(message.title)}</h2>
${message.body ? `<p style="color:#344054;line-height:1.5;margin:0 0 12px">${escapeHtml(message.body)}</p>` : ''}
${facts ? `<table style="border-collapse:collapse;font-size:14px;margin:8px 0">${facts}</table>` : ''}
${sections}
${files}
${buttons ? `<div style="margin-top:20px">${buttons}</div>` : ''}
<div style="margin-top:20px;font-size:12px;color:#98a2b3">${escapeHtml(message.footer)}</div>
</div></body></html>`;
}

export function webhookBody(message: SlackMessageInput, context: DeliveryContext): string {
  return JSON.stringify({
    version: 1,
    id: context.notificationId,
    kind: context.kind,
    severity: context.severity,
    at: context.at.toISOString(),
    project: context.project,
    resource: context.resource ?? null,
    incidentId: context.incidentId ?? null,
    findingId: context.findingId ?? null,
    title: message.title,
    body: message.body ?? null,
    facts: message.facts.filter((fact) => fact.value),
    sections: message.sections.filter((section) => section.lines.length),
    link: message.link ?? null,
    actionLink: message.extraLink?.url ?? null,
    ...(message.files?.links.length ? { files: message.files.links } : {}),
  });
}

export function webhookSignature(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function pagerDutyEvent(routingKey: string, action: 'trigger' | 'acknowledge' | 'resolve', message: SlackMessageInput, context: DeliveryContext, key: string): object {
  return {
    routing_key: routingKey,
    event_action: action,
    dedup_key: key,
    client: 'wizmoni',
    ...(message.link ? { client_url: message.link } : {}),
    ...(action === 'trigger'
      ? {
          payload: {
            summary: clip(message.title, 1024),
            source: clip(`wizmoni · ${context.project.name}`, 255),
            severity: pagerDutySeverity(context.severity),
            timestamp: context.at.toISOString(),
            ...(context.resource ? { component: clip(context.resource, 255) } : {}),
            group: clip(context.project.name, 255),
            class: context.kind,
            custom_details: {
              ...Object.fromEntries(message.facts.filter((fact) => fact.value).map((fact) => [fact.label, fact.value])),
              ...Object.fromEntries(message.sections.filter((section) => section.lines.length).map((section) => [section.heading, section.lines])),
              ...(message.body ? { message: message.body } : {}),
            },
          },
          links: [message.link ? { href: message.link, text: message.linkLabel } : null, message.extraLink?.url ? { href: message.extraLink.url, text: message.extraLink.label } : null, ...(message.files?.links ?? []).map((file) => ({ href: file.url, text: file.label }))].filter(Boolean),
        }
      : {}),
  };
}

async function toPagerDuty(config: Extract<ChannelConfig, { kind: 'pagerduty' }>, message: SlackMessageInput, context: DeliveryContext): Promise<void> {
  const action = pagingAction(context.kind);
  if (!action) return;
  const key = alertKey(context);
  const send = (event: object) => post('https://events.pagerduty.com/v2/enqueue', JSON.stringify(event), {}, (status) => status === 202 || status === 200);
  await send(pagerDutyEvent(config.routingKey, action, message, context, key));
  if (context.kind === 'channel.test') await send(pagerDutyEvent(config.routingKey, 'resolve', message, context, key));
}

export function opsgenieAlert(message: SlackMessageInput, context: DeliveryContext, key: string): object {
  return {
    message: clip(message.title, 130),
    alias: clip(key, 512),
    description: clip(plainText(message), 15_000),
    priority: opsgeniePriority(context.severity),
    source: 'wizmoni',
    ...(context.resource ? { entity: clip(context.resource, 512) } : {}),
    tags: ['wizmoni', context.kind, context.severity.toLowerCase()],
    details: Object.fromEntries(message.facts.filter((fact) => fact.value).map((fact) => [clip(fact.label, 100), clip(fact.value, 500)])),
  };
}

async function toOpsgenie(config: Extract<ChannelConfig, { kind: 'opsgenie' }>, message: SlackMessageInput, context: DeliveryContext): Promise<void> {
  const action = pagingAction(context.kind);
  if (!action) return;
  const base = config.region === 'eu' ? 'https://api.eu.opsgenie.com' : 'https://api.opsgenie.com';
  const headers = { authorization: `GenieKey ${config.apiKey}` };
  const key = alertKey(context);
  const accepted = (status: number) => status === 202 || status === 200;
  if (action === 'trigger') await post(`${base}/v2/alerts`, JSON.stringify(opsgenieAlert(message, context, key)), headers, accepted);
  const note = JSON.stringify({ source: 'wizmoni', note: clip(message.title, 25_000) });
  if (action === 'acknowledge') await post(`${base}/v2/alerts/${encodeURIComponent(key)}/acknowledge?identifierType=alias`, note, headers, accepted);
  if (action === 'resolve' || context.kind === 'channel.test') await post(`${base}/v2/alerts/${encodeURIComponent(key)}/close?identifierType=alias`, note, headers, accepted);
}

async function toWebhook(config: Extract<ChannelConfig, { kind: 'webhook' }>, message: SlackMessageInput, context: DeliveryContext): Promise<void> {
  const body = webhookBody(message, context);
  const timestamp = String(Math.floor(context.at.getTime() / 1000));
  const headers: Record<string, string> = {
    'x-wizmoni-event': context.kind,
    'x-wizmoni-delivery': context.notificationId,
    'x-wizmoni-timestamp': timestamp,
    ...Object.fromEntries(config.headers.map((header) => [header.name.toLowerCase(), header.value])),
  };
  if (config.signingSecret) headers['x-wizmoni-signature'] = webhookSignature(config.signingSecret, timestamp, body);
  await post(config.url, body, headers);
}

export async function deliverSlack(config: Extract<ChannelConfig, { kind: 'slack' }>, message: SlackMessageInput): Promise<void> {
  await post(config.url, JSON.stringify(slackPayload(message)), {});
}

export async function deliver(config: ChannelConfig, message: SlackMessageInput, context: DeliveryContext): Promise<void> {
  switch (config.kind) {
    case 'slack':
      return deliverSlack(config, message);
    case 'webhook':
      return toWebhook(config, message, context);
    case 'pagerduty':
      return toPagerDuty(config, message, context);
    case 'opsgenie':
      return toOpsgenie(config, message, context);
    case 'email':
      await sendConsoleMail({ to: config.to, subject: `[${message.severityLabel}] ${message.title} · ${message.project}`, text: plainText(message), html: emailHtml(message) });
      return;
  }
}

export function channelTakes(config: ChannelConfig, kind: NotificationKind): boolean {
  if (config.kind === 'pagerduty' || config.kind === 'opsgenie') return pagingAction(kind) !== null;
  return true;
}
