import type { KnownTemplates } from '../botflow/check';
import type { FlowDefinition } from '../botflow/model';
import { clip, foldText, oneLine } from '../botflow/text';
import { listedTemplates } from './accounts';
import { pickDefinition } from './template-fit';
import { stepFromTemplate } from './template-step';
import type { DefinedButton, DefinedCard, TemplateDefinition } from './templates';
import { sendable } from './templates';

const FULL_CHARS = 60_000;
const NAMES_ONLY = 200;

function wordsOf(text: string): Set<string> {
  return new Set(foldText(text.replace(/_/g, ' ')).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2));
}

function buttonsLine(buttons: readonly DefinedButton[]): string {
  return buttons.map((button) => `${button.type} "${oneLine(button.label)}"${button.url && button.type === 'link' ? ` ${button.url}` : ''}`).join('; ');
}

function cardLine(card: DefinedCard, index: number): string {
  return `  card ${index + 1} (${card.media}): "${oneLine(card.body.text)}"${card.buttons.length ? ` | ${buttonsLine(card.buttons)}` : ''}`;
}

function described(definition: TemplateDefinition): string {
  const { header } = definition;
  return [
    `- ${definition.name} | ${definition.language} | ${definition.category} | places: ${definition.named ? 'names' : 'numbers'}`,
    header ? `  header (${header.kind})${header.kind === 'text' ? `: "${oneLine(header.text)}"` : ''}` : '',
    definition.category === 'authentication' ? '  text: written by WhatsApp around the code' : `  text: ${JSON.stringify(definition.body.text)}`,
    definition.footer ? `  footer: "${oneLine(definition.footer)}"` : '',
    definition.buttons.length ? `  buttons: ${buttonsLine(definition.buttons)}` : '',
    ...definition.cards.map(cardLine),
    definition.offer ? `  limited-time offer: "${oneLine(definition.offer.text)}"` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function templateBrief(lists: readonly KnownTemplates[], asked: string, used: readonly string[] = []): string {
  const words = wordsOf(asked);
  const inUse = new Set(used);
  const ranked = listedTemplates(lists)
    .filter(({ definition }) => sendable(definition))
    .map(({ definition }) => {
      const own = wordsOf(`${definition.name} ${definition.body.text}`);
      return { definition, weight: (inUse.has(definition.name) ? 1_000 : 0) + [...own].filter((word) => words.has(word)).length };
    })
    .sort((left, right) => right.weight - left.weight);
  const full: string[] = [];
  let length = 0;
  let at = 0;
  for (; at < ranked.length; at += 1) {
    const text = described(ranked[at].definition);
    if (length + text.length > FULL_CHARS) break;
    full.push(text);
    length += text.length + 1;
  }
  const rest = ranked.slice(at);
  const names = rest.slice(0, NAMES_ONLY).map(({ definition }) => `${clip(definition.name, 80)} (${definition.language})`);
  return [full.join('\n'), names.length ? `More approved templates, by name only: ${names.join(', ')}${rest.length > names.length ? ` and ${rest.length - names.length} more` : ''}.` : ''].filter(Boolean).join('\n');
}

export function asApproved(definition: FlowDefinition, lists: readonly KnownTemplates[], before: FlowDefinition | null): FlowDefinition {
  if (!lists.length) return definition;
  const all = lists.flatMap((list) => list.templates);
  const old = new Map(before?.steps.map((step) => [step.id, JSON.stringify(step)]));
  const steps = definition.steps.map((step) => {
    if (step.kind !== 'template' || old.get(step.id) === JSON.stringify(step)) return step;
    const found = pickDefinition(all, step.template, step.language).definition;
    return found ? stepFromTemplate(found, step) : step;
  });
  return { ...definition, steps };
}
