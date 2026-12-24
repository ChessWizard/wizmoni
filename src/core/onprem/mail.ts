import type { InstallAccess, UpgradeMode } from './access';
import { can } from './access';

export const MAIL_KINDS = ['licence', 'expiry', 'updates', 'release', 'approval', 'result'] as const;
export type MailKind = (typeof MAIL_KINDS)[number];

export type MailTone = 'info' | 'warn' | 'crit' | 'ok';

export interface CustomerMessage {
  tone: MailTone;
  subject: string;
  title: string;
  paragraphs: string[];
  facts: { label: string; value: string }[];
  notes: { heading: string; text: string } | null;
  code: { heading: string; text: string }[];
  link: { url: string; label: string } | null;
  footer: string;
}

export const TOOL_FILE = 'wizmoni-onprem.sh';
export const RELEASE_TOOL_FILE = 'wizmoni-release.sh';

export type DeliveryWay = 'self' | 'file';

export function licenceWay(access: InstallAccess): DeliveryWay {
  return can(access, 'licence') ? 'self' : 'file';
}

export type InstallWay = 'command' | 'managed' | 'package' | 'licence';

export function installWay(access: InstallAccess, mode: UpgradeMode, covered: boolean): InstallWay {
  if (!covered) return 'licence';
  if (mode === 'managed') return 'managed';
  return mode === 'customer' && can(access, 'releases') ? 'command' : 'package';
}

export function plainMessage(message: CustomerMessage): string {
  const lines = [message.title];
  for (const paragraph of message.paragraphs) lines.push('', paragraph);
  if (message.facts.length) lines.push('', ...message.facts.map((fact) => `${fact.label}: ${fact.value}`));
  if (message.notes) lines.push('', message.notes.heading, message.notes.text);
  for (const block of message.code) lines.push('', block.heading, '', block.text);
  if (message.link) lines.push('', `${message.link.label}: ${message.link.url}`);
  lines.push('', message.footer);
  return lines.join('\n');
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const TONES: Record<MailTone, string> = { info: '#3b82c4', warn: '#d99a1e', crit: '#d4483b', ok: '#2f9e6b' };

export function htmlMessage(message: CustomerMessage): string {
  const tone = TONES[message.tone];
  const paragraphs = message.paragraphs.map((paragraph) => `<p style="color:#344054;line-height:1.55;margin:0 0 12px">${escapeHtml(paragraph)}</p>`).join('');
  const facts = message.facts
    .map((fact) => `<tr><td style="padding:4px 14px 4px 0;color:#667085;vertical-align:top">${escapeHtml(fact.label)}</td><td style="padding:4px 0;color:#101828;overflow-wrap:anywhere">${escapeHtml(fact.value)}</td></tr>`)
    .join('');
  const heading = (text: string) => `<h3 style="font-size:14px;margin:20px 0 6px;color:#101828">${escapeHtml(text)}</h3>`;
  const code = message.code
    .map((block) => `${heading(block.heading)}<pre style="margin:0;padding:12px 14px;border-radius:8px;background:#f2f4f7;color:#101828;font-size:13px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(block.text)}</pre>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<div style="max-width:640px;margin:24px auto;background:#fff;border-radius:10px;border-top:4px solid ${tone};padding:24px 28px">
<h2 style="font-size:20px;margin:0 0 12px;color:#101828">${escapeHtml(message.title)}</h2>
${paragraphs}
${facts ? `<table style="border-collapse:collapse;font-size:14px;margin:8px 0">${facts}</table>` : ''}
${message.notes ? `${heading(message.notes.heading)}<div style="color:#344054;line-height:1.55;white-space:pre-wrap">${escapeHtml(message.notes.text)}</div>` : ''}
${code}
${message.link ? `<div style="margin-top:20px"><a href="${escapeHtml(message.link.url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;background:${tone};color:#fff">${escapeHtml(message.link.label)}</a></div>` : ''}
<div style="margin-top:22px;font-size:12px;color:#98a2b3">${escapeHtml(message.footer)}</div>
</div></body></html>`;
}
