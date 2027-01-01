import type { KnownTemplates } from '../botflow/check';
import { foldText } from '../botflow/text';
import type { TemplateCategory } from '../botflow/model';
import type { TemplateDefinition, TemplateStatus } from './templates';
import { sendable } from './templates';

export const LIST_PROBLEMS = ['account', 'permission', 'token', 'unreachable', 'failed'] as const;
export type ListProblem = (typeof LIST_PROBLEMS)[number];

export interface TemplateAccount {
  id: string;
  number: string;
  via: 'meta' | 'gateway';
  enabled: boolean;
  templates: TemplateDefinition[] | null;
  partial: boolean;
  at: number | null;
  problem: ListProblem | 'off' | null;
  detail: string;
}

export function knownFrom(accounts: readonly TemplateAccount[]): KnownTemplates[] {
  const live = accounts.filter((account) => account.enabled);
  return (live.length ? live : accounts).flatMap(({ number, templates, partial }) => (templates ? [{ number, templates, partial }] : []));
}

export interface ListedTemplate {
  definition: TemplateDefinition;
  numbers: string[];
}

export function listedTemplates(lists: readonly KnownTemplates[]): ListedTemplate[] {
  const found = new Map<string, ListedTemplate>();
  for (const { number, templates } of lists) {
    for (const definition of templates) {
      const key = `${definition.name}:${definition.language}`;
      const before = found.get(key);
      if (!before) found.set(key, { definition, numbers: [number] });
      else found.set(key, { definition: sendable(before.definition) || !sendable(definition) ? before.definition : definition, numbers: [...before.numbers, number] });
    }
  }
  return [...found.values()].sort((left, right) => Number(sendable(right.definition)) - Number(sendable(left.definition)) || left.definition.name.localeCompare(right.definition.name) || left.definition.language.localeCompare(right.definition.language));
}

export interface TemplateFilter {
  text: string;
  language: string;
  category: TemplateCategory | '';
  sendable: boolean;
}

export function filterTemplates(listed: readonly ListedTemplate[], filter: TemplateFilter): ListedTemplate[] {
  const words = foldText(filter.text.trim()).split(/\s+/).filter(Boolean);
  return listed.filter(({ definition }) => {
    if (filter.sendable && !choosable(definition, true)) return false;
    if (filter.language && definition.language !== filter.language) return false;
    if (filter.category && definition.category !== filter.category) return false;
    if (!words.length) return true;
    const hay = foldText([definition.name, definition.name.replace(/_/g, ' '), definition.header?.text ?? '', definition.body.text, definition.footer, ...definition.buttons.map((button) => button.label), ...definition.cards.map((card) => card.body.text)].join(' '));
    return words.every((word) => hay.includes(word));
  });
}

const PREPARED: ReadonlySet<TemplateStatus> = new Set(['APPROVED', 'PENDING', 'PAUSED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN']);

export function choosable(definition: Pick<TemplateDefinition, 'status'>, sending: boolean): boolean {
  return sending ? sendable(definition) || definition.status === 'UNKNOWN' : PREPARED.has(definition.status);
}
