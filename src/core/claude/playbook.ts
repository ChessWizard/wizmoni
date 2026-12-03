import type { AnalysisResult } from './prompts';

/**
 * Playbooks: Claude's answer to one kind of problem on one resource, kept as a template.
 *
 * When Claude analyses a finding it is told which values change from one occurrence to
 * the next (the backlog, a rate, the subject) and writes those as `{name}` placeholders.
 * The next time the same rule fires on the same resource the stored template is filled in
 * with that moment's values, and no new call is made. Only identifier-shaped placeholders
 * that name a known parameter are replaced, so braces in code or JSON stay as written.
 */
export type PlaybookStatus = 'active' | 'approved' | 'retired';

export function signatureOf(resourceId: string | null, ruleKey: string): string {
  return `${resourceId ?? 'project'}:${ruleKey}`;
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_.]{0,40})\}/g;

export type TemplateParams = Record<string, string | number>;

function display(value: string | number): string {
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  return Math.abs(value) >= 100 ? value.toFixed(0) : Math.abs(value) >= 1 ? value.toFixed(2).replace(/\.?0+$/, '') : value.toPrecision(2);
}

export function fillTemplate(text: string, params: TemplateParams): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (name in params ? display(params[name] as string | number) : whole));
}

export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1] as string);
}

/** The whole result with every string filled in. */
export function renderResult(template: AnalysisResult, params: TemplateParams): AnalysisResult {
  return {
    summary: fillTemplate(template.summary, params),
    risk: template.risk,
    causes: template.causes.map((cause) => fillTemplate(cause, params)),
    actions: template.actions.map((action) => ({ ...action, title: fillTemplate(action.title, params), detail: fillTemplate(action.detail, params) })),
    watch: template.watch.map((item) => fillTemplate(item, params)),
  };
}

/** Values a template may refer to: only scalars, with names short enough to be placeholders. */
export function templateParams(params: Record<string, unknown>): TemplateParams {
  const out: TemplateParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (!/^[A-Za-z_][A-Za-z0-9_.]{0,40}$/.test(key)) continue;
    if (typeof value === 'string' && value.length <= 300 && !value.startsWith('msg:')) out[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

/** The words that ask Claude for a reusable plan: which values change, and how to write them. */
export function placeholderInstruction(params: TemplateParams): string {
  const names = Object.keys(params);
  if (!names.length) return '';
  const listed = names.map((name) => `{${name}} (now ${display(params[name] as string | number)})`).join(', ');
  return `\n\nThis plan will be stored and reused the next time the same rule fires on the same resource, with that moment's values. These values change from one occurrence to the next: ${listed}. Wherever the summary, a cause, an action or a watch item refers to one of them, write the placeholder in braces instead of the value, for example "{subject}". Use no other placeholders.`;
}

/**
 * The playbook to answer with, among the ones stored for one rule on one resource: the one
 * in the wanted language; with `anyLanguage`, else the most recently written one, so that a
 * screen still shows the stored plan while it waits for one in its own language.
 */
export function pickPlaybook<T extends { language: string; updatedAt: Date }>(rows: T[], language: string, anyLanguage = false): T | null {
  const exact = rows.find((row) => row.language === language);
  if (exact || !anyLanguage) return exact ?? null;
  return [...rows].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null;
}
