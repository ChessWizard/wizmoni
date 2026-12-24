import { createHash } from 'node:crypto';
import { escapeHtml } from '@/core/onprem/mail';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE, NUMBER_LOCALE } from '@/shared/i18n/config';
import { notificationTime } from '@/core/notifications/types';
import { translateDynamic } from '@/shared/i18n/translate';
import { customerWindow, localeOf } from './mails';
import { noteFor } from './releases';
import type { Approval } from './upgrades';

const STYLE = `
:root { color-scheme: light dark; --bg: #f4f6f9; --card: #fff; --text: #101828; --dim: #5b6576; --line: #dfe4ec; --accent: #2456d6; --ok: #1f8a5b; --bad: #c2392c; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --card: #151b24; --text: #e8ecf3; --dim: #9aa5b8; --line: #283142; --accent: #5b8cff; --ok: #3fbf86; --bad: #f0705f; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
main { max-width: 640px; margin: 0 auto; padding: 32px 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 24px; }
.eyebrow { margin: 0 0 4px; color: var(--dim); font-size: 14px; overflow-wrap: anywhere; }
h1 { margin: 0 0 12px; font-size: 22px; line-height: 1.3; overflow-wrap: anywhere; }
h2 { margin: 24px 0 6px; font-size: 15px; }
p { margin: 0 0 12px; }
dl { display: grid; grid-template-columns: minmax(120px, auto) 1fr; gap: 8px 16px; margin: 16px 0; }
dt { color: var(--dim); }
dd { margin: 0; overflow-wrap: anywhere; }
.notes { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dim); }
.state { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); font-weight: 600; }
.state.ok { color: var(--ok); }
.state.bad { color: var(--bad); }
form { margin-top: 20px; border-top: 1px solid var(--line); padding-top: 20px; }
label { display: block; font-weight: 600; margin-bottom: 6px; }
input { width: 100%; padding: 12px; border-radius: 10px; border: 1px solid var(--line); background: transparent; color: inherit; font: inherit; }
.buttons { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
button { flex: 1 1 180px; min-height: 46px; padding: 10px 16px; border-radius: 10px; border: 1px solid var(--line); background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.foot { margin: 16px 4px 0; color: var(--dim); font-size: 13px; }
@media (max-width: 480px) { dl { grid-template-columns: 1fr; gap: 2px; } dd { margin-bottom: 8px; } }
`;

const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

export const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
} as const;

function shell(locale: Locale, title: string, body: string): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export function closedPage(locale: Locale = DEFAULT_LOCALE): string {
  const t = (key: string) => translateDynamic(locale, `customerPage.${key}`, {}, key);
  return shell(locale, t('missing.title'), `<div class="card"><h1>${escapeHtml(t('missing.title'))}</h1><p>${escapeHtml(t('missing.body'))}</p></div>`);
}

const OPEN = new Set(['planned', 'approved']);
const TONE: Record<string, string> = { approved: 'ok', running: '', done: 'ok', failed: 'bad', rolledback: 'bad', declined: 'bad', cancelled: '', missed: '' };

export function approvalPage(approval: Approval, now = new Date(), missingName = false): string {
  const { installation, release } = approval;
  const locale = localeOf(installation.language);
  const params = { product: installation.product.name, customer: installation.customer, version: approval.toVersion, from: approval.fromVersion ?? '', name: approval.approvedBy ?? '', at: approval.approvedAt ? notificationTime(approval.approvedAt, NUMBER_LOCALE[locale]) : '' };
  const t = (key: string) => escapeHtml(translateDynamic(locale, `customerPage.${key}`, params, key));
  const over = Boolean(approval.endsAt && approval.endsAt <= now) && OPEN.has(approval.state);
  const state = over ? 'missed' : approval.state;
  const notes = release ? noteFor(release.notes, locale) : '';
  const facts: [string, string][] = [
    ...(approval.fromVersion ? ([[t('fact.installed'), escapeHtml(approval.fromVersion)]] as [string, string][]) : []),
    [t('fact.version'), escapeHtml(approval.toVersion)],
    [t('fact.window'), escapeHtml(customerWindow(approval, locale))],
    ...(release && release.downtimeMin !== null ? ([[t('fact.downtime'), escapeHtml(translateDynamic(locale, 'customerMail.minutes', { count: release.downtimeMin }))]] as [string, string][]) : []),
  ];
  const title = t(approval.kind === 'rollback' ? 'approval.back' : 'approval.title');
  const field = `<label for="name">${t('approval.name')}</label><input id="name" name="name" maxlength="120" autocomplete="name" required>${missingName ? `<p class="state bad">${t('approval.nameMissing')}</p>` : ''}`;
  const form =
    state === 'planned'
      ? `<form method="post">${field}<div class="buttons"><button class="primary" name="decision" value="approve">${t('approval.approve')}</button><button name="decision" value="decline">${t('approval.decline')}</button></div></form>`
      : state === 'approved'
        ? `<form method="post">${field}<div class="buttons"><button name="decision" value="decline">${t('approval.withdraw')}</button></div></form>`
        : '';
  return shell(
    locale,
    title,
    `<div class="card"><p class="eyebrow">${t('approval.eyebrow')}</p><h1>${title}</h1>
${state === 'planned' ? `<p>${t('approval.body')}</p>` : `<p class="state ${TONE[state] ?? ''}">${t(`state.${state}`)}</p>`}
<dl>${facts.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('')}</dl>
${approval.note ? `<h2>${t('approval.note')}</h2><p class="notes">${escapeHtml(approval.note)}</p>` : ''}
${notes ? `<h2>${t('approval.notes')}</h2><p class="notes">${escapeHtml(notes)}</p>` : ''}
${form}</div><p class="foot">${t('approval.foot')}</p>`,
  );
}
