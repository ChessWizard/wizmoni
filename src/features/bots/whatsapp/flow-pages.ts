import { stepById } from '@/core/botflow/model';
import { fill } from '@/core/botflow/text';
import { channelById } from '@/services/bots/channels';
import type { FlowLink } from '@/services/bots/flow-tokens';
import { runById } from '@/services/bots/flows';
import { whatsappLink } from '@/services/whatsapp/link';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { sceneOf } from './flows';

export type VerifyState = 'ask' | 'wrong' | 'done' | 'closed';

export interface VerifyPage {
  locale: Locale;
  state: VerifyState;
  bot: string;
  title: string;
  text: string;
  length: number;
  left: number;
  chat: string | null;
  code: string;
}

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const safe = (value: string) => value.replace(/[&<>"']/g, (mark) => escapes[mark]);

export async function verifyPage(link: FlowLink): Promise<VerifyPage | null> {
  const stored = await runById(link.run);
  const row = stored ? await channelById(stored.channelId) : null;
  if (!stored || !row) return null;
  const { flows } = await sceneOf(stored);
  const flow = flows.get(link.flow);
  const step = flow ? stepById(flow.definition, link.step) : null;
  if (step?.kind !== 'verify') return null;
  const { state, status } = stored.run;
  const open = status === 'active' && state.waiting?.for === 'verify' && state.step === step.id && state.check !== null && state.check.until > Date.now();
  const { locale } = stored.contact;
  const format = { locale, timeZone: 'UTC' };
  const lookup = (name: string) => (name === 'bot' ? row.bot.name : name === 'name' ? stored.contact.name : name === 'first_name' ? stored.contact.name.split(/\s+/)[0] : state.vars[name]);
  const settings = whatsappLink(row)?.settings;
  const phone = (settings?.displayPhone || settings?.phone || '').replace(/\D/g, '');
  return {
    locale,
    state: open ? 'ask' : 'closed',
    bot: row.bot.name,
    title: fill(step.pageTitle, lookup, format).trim() || translateDynamic(locale, 'botflow.verify.title'),
    text: fill(step.pageText, lookup, format).trim() || translateDynamic(locale, 'botflow.verify.text', { bot: row.bot.name }),
    length: step.length,
    left: state.check?.left ?? 0,
    chat: phone ? `https://wa.me/${phone}` : null,
    code: open ? (state.check?.code ?? '') : '',
  };
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--line:#dfe2e8;--text:#14171d;--soft:#5c6470;--accent:#1f6feb;--on:#fff;--ok:#137a4b;--ok-bg:#e6f6ee;--bad:#b3261e;--bad-bg:#fdeceb}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#171b21;--line:#2b313a;--text:#eef1f5;--soft:#a2abb8;--accent:#5b9dff;--on:#0b1220;--ok:#5fd39b;--ok-bg:#12291f;--bad:#ff9a92;--bad-bg:#321a19}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:28px 24px}
.who{display:flex;align-items:center;gap:10px;margin:0 0 20px;color:var(--soft);font-size:14px;overflow-wrap:anywhere}
.mark{flex:none;width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:var(--accent);color:var(--on);font-weight:600}
h1{margin:0 0 8px;font-size:22px;line-height:1.25;overflow-wrap:anywhere}
p{margin:0 0 18px;color:var(--soft);overflow-wrap:anywhere}
label{display:block;margin:0 0 6px;font-size:14px;font-weight:600}
input{width:100%;height:56px;padding:0 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--text);font:600 24px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.32em;text-align:center}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
button,.go{display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;margin-top:14px;border:0;border-radius:12px;background:var(--accent);color:var(--on);font:600 16px/1.2 inherit;font-family:inherit;text-decoration:none;cursor:pointer}
.state{margin:0 0 16px;padding:12px 14px;border-radius:12px;font-size:14px}
.good{background:var(--ok-bg);color:var(--ok)}
.bad{background:var(--bad-bg);color:var(--bad)}
.tip{margin:16px 0 0;font-size:13px}
`;

function shell(locale: Locale, title: string, bot: string, body: string): string {
  const mark = safe([...bot.trim()][0]?.toLocaleUpperCase(locale) ?? '·');
  const who = bot ? `<p class="who"><span class="mark" aria-hidden="true">${mark}</span>${safe(bot)}</p>` : '';
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${safe(title)}</title><style>${STYLE}</style></head><body><main>${who}${body}</main></body></html>`;
}

export function verifyHtml(page: VerifyPage): string {
  const t = (key: string, params?: Record<string, string | number>) => safe(translateDynamic(page.locale, key, params));
  const back = page.chat ? `<a class="go" href="${safe(page.chat)}">${t('botflow.verify.back')}</a>` : '';
  if (page.state === 'done') return shell(page.locale, translateDynamic(page.locale, 'botflow.verify.done'), page.bot, `<h1>${t('botflow.verify.done')}</h1><p>${t('botflow.verify.doneText')}</p>${back}`);
  if (page.state === 'closed') return shell(page.locale, translateDynamic(page.locale, 'botflow.verify.closed'), page.bot, `<h1>${t('botflow.verify.closed')}</h1><p>${t('botflow.verify.closedText')}</p>${back}`);
  const wrong = page.state === 'wrong' ? `<div class="state bad" role="alert">${t('botflow.verify.wrong', { left: page.left })}</div>` : '';
  return shell(
    page.locale,
    page.title,
    page.bot,
    `<h1>${safe(page.title)}</h1><p>${safe(page.text)}</p>${wrong}<form method="post"><label for="code">${t('botflow.verify.code')}</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="${page.length + 2}" required autofocus><button type="submit">${t('botflow.verify.send')}</button></form><p class="tip">${t('botflow.verify.tip')}</p>`,
  );
}

export function goneHtml(locale: Locale): string {
  const title = translateDynamic(locale, 'botflow.link.gone');
  return shell(locale, title, '', `<h1>${safe(title)}</h1><p>${safe(translateDynamic(locale, 'botflow.link.goneText'))}</p>`);
}

export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

export function localeOf(request: Request): Locale {
  return /^\s*tr\b/i.test(request.headers.get('accept-language') ?? '') ? 'tr' : 'en';
}
