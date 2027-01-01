import type { OutTemplate } from '../botflow/message';
import type { CodedParams } from '../format/coded';
import { coded } from '../format/coded';
import { TEMPLATE_LANGUAGES, languageCode } from './templates';

export interface TemplateProblem {
  key: string;
  params: CodedParams;
}

const PARAM_MAX = 160;
const META_MAX = 240;

const COUNTS = /^\s*(\w+)?[^\n]*?number of localizable_params \((\d+)\) does not match the expected number of params \((\d+)\)/i;
const BUTTON = /button at index (\d+) of type (\w+)/i;
const FORMAT = /format mismatch, expected (\w+)/i;
const NAMES = /parameter[ _]name/i;
const MEDIA: Record<string, string> = { image: 'image', video: 'video', document: 'document' };

function partOf(word: string | undefined): string {
  const name = (word ?? '').toLowerCase();
  return `msg:botflow.part.${name.startsWith('header') ? 'header' : name.startsWith('button') ? 'button' : name.startsWith('card') || name.startsWith('carousel') ? 'card' : 'body'}`;
}

export function problemOfMeta(out: OutTemplate, code: string, details: string): TemplateProblem | null {
  if (code === '132001') return { key: 'fit.absent', params: { name: out.name, language: out.language } };
  const counts = COUNTS.exec(details);
  if (counts) return { key: 'fit.values', params: { part: partOf(counts[1]), needs: Number(counts[3]), given: Number(counts[2]) } };
  const button = BUTTON.exec(details);
  if (button) {
    const label = out.buttons[Number(button[1])]?.label || String(Number(button[1]) + 1);
    return button[2].toLowerCase() === 'url' ? { key: 'fit.link', params: { label } } : { key: 'fit.button', params: { label } };
  }
  const media = MEDIA[(FORMAT.exec(details)?.[1] ?? '').toLowerCase()];
  if (media) return { key: 'fit.media', params: { what: `msg:botflow.what.${media}` } };
  if (NAMES.test(details)) return { key: out.named ? 'fit.wrongNames' : 'fit.named', params: {} };
  return null;
}

export function gapProblem(out: Pick<OutTemplate, 'gaps'>): TemplateProblem | null {
  const [gap] = out.gaps ?? [];
  return gap ? { key: `gap.${gap.part}`, params: { name: gap.name } } : null;
}

export function problemText({ key, params }: TemplateProblem, meta = ''): string {
  const short = Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'string' && value.length > PARAM_MAX ? `${value.slice(0, PARAM_MAX - 1)}…` : value]));
  return coded(key, { ...short, ...(meta ? { meta: meta.slice(0, META_MAX) } : {}) });
}

export function nearLanguages(language: string): string[] {
  const wanted = languageCode(language);
  const base = wanted.split('_')[0];
  return TEMPLATE_LANGUAGES.filter((code) => code !== wanted && code.split('_')[0] === base);
}
