import { z } from 'zod';
import type { DesignSubject } from './design';
import { DESIGN_AREAS, DESIGN_FIELDS_SHAPE, FIELD_RULES, KNOWLEDGE_RULE, LANGUAGE_CODES_LINE, WRITING_RULE, botDesignSchema, cleanDesign, clip, optionList } from './design';
import type { BotForm, BotProvider, PresetRole } from './model';
import { AUDIENCES, BOT_NAME_MAX, BOT_PROVIDERS, BOT_PURPOSES, MAX_BOT_PROJECTS, botConfigSchema } from './model';

export const DRAFT_ACCESS = ['public', 'observer', 'engineer', 'full'] as const satisfies readonly PresetRole[];
export const DRAFT_ACTIONS = ['none', 'propose'] as const;
export const MAX_DRAFT_QUESTIONS = 4;
export const DRAFT_QUESTION_MAX = 240;
export const MAX_DRAFT_TURNS = 50;

export const botDraftSchema = botDesignSchema.extend({
  name: z.string(),
  purpose: z.enum(BOT_PURPOSES),
  audience: z.enum(AUDIENCES),
  actions: z.enum(DRAFT_ACTIONS),
  projects: z.array(z.object({ slug: z.string(), access: z.enum(DRAFT_ACCESS) })),
  channels: z.array(z.enum(BOT_PROVIDERS)),
  questions: z.array(z.string()),
});
export type BotDraft = z.infer<typeof botDraftSchema>;

export const BOT_DRAFT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(botDraftSchema));

export const BOT_DRAFT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"name": string, "purpose": ${optionList(BOT_PURPOSES)}, "audience": ${optionList(AUDIENCES)}, "actions": ${optionList(DRAFT_ACTIONS)}, "projects": [{"slug": string, "access": ${optionList(DRAFT_ACCESS)}}], "channels": (${optionList(BOT_PROVIDERS)})[], "questions": string[], ${DESIGN_FIELDS_SHAPE}}
${LANGUAGE_CODES_LINE}`;

export interface DraftProject {
  slug: string;
  name: string;
  statusPage: boolean;
  helpCenter: boolean;
}

export interface DraftSubject {
  projects: readonly DraftProject[];
  names: readonly string[];
}

export interface DraftRequest {
  prompt: string;
  reference: string;
  earlier: readonly string[];
  current: BotDraft | null;
}

function projectLine(project: DraftProject): string {
  const open = [project.statusPage ? 'public status page' : '', project.helpCenter ? 'published help center' : ''].filter(Boolean);
  return `- ${project.slug}: ${project.name}${open.length ? ` (${open.join(', ')})` : ' (nothing public)'}`;
}

export function draftContext(subject: DraftSubject, request: DraftRequest): string {
  const blocks = [`<projects>\n${subject.projects.length ? subject.projects.map(projectLine).join('\n') : '(none available)'}\n</projects>`, `<names_in_use>\n${subject.names.length ? subject.names.map((name) => `- ${name}`).join('\n') : '(none)'}\n</names_in_use>`];
  if (request.earlier.length) blocks.push(`<earlier_requests>\n${request.earlier.map((text, index) => `${index + 1}. ${text}`).join('\n')}\n</earlier_requests>`);
  if (request.current) blocks.push(`<current_draft>\n${JSON.stringify({ ...request.current, summary: '' })}\n</current_draft>`);
  blocks.push(`<request>\n${request.prompt}\n</request>`);
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  return blocks.join('\n\n');
}

export function draftInstruction(revising: boolean): string {
  return [
    'You set up a new chat bot from a description. The bot answers people on Slack, on WhatsApp, on websites and in video meetings. Read the request and any reference material, and return the complete settings of the bot. A person reviews and edits them before the bot is created.',
    ...(revising ? ['<current_draft> is the draft as the person has it now, with their own edits. Change what the new request asks for and what follows from it, and return everything else word for word as it is. Leave out the questions that are answered now. Say in summary what you changed.'] : []),
    '- summary: two or three sentences to the person who asked: what the bot will do and the choices you made for them, in the language of the request.',
    `- name: a short name of at most ${BOT_NAME_MAX} characters that people will see, not one of <names_in_use>. Use the name from the request when it gives one.`,
    '- purpose: "team" answers technical questions of the team, "support" answers customers, "meetings" joins meetings and takes notes, "reporter" writes summaries for stakeholders, "custom" when none of these fits.',
    '- audience: "external" when the bot talks with customers or anyone else outside the team, "internal" when everyone it talks with is on the team. When the request leaves it open, choose "external", which can read less, and ask about it in questions.',
    '- projects: the projects from <projects> the bot needs, by slug, each with the least access that is enough: "public" reads the public status page and the published help center; "observer" adds resources, findings, incidents, metrics and dashboards; "engineer" adds logs, releases, CI/CD, tests and jobs; "full" adds costs. An external bot always gets "public". Return an empty list when no project is needed or none fits, and never a slug that is not listed.',
    '- actions: "propose" only when the request wants the bot to suggest changes to the systems of the team, otherwise "none". Always "none" for an external bot.',
    '- channels: the channels the request names, among "slack", "whatsapp", "meet" and "web" (a chat on a website or in an app); empty when it names none.',
    `- questions: at most ${MAX_DRAFT_QUESTIONS} short questions whose answers would clearly improve the bot and that the request and the reference material leave open, the most important first, in the language of the request. Empty when nothing important is missing.`,
    ...FIELD_RULES,
    `- knowledge: the facts the bot needs to answer, ${KNOWLEDGE_RULE} Return an empty list when there are none.`,
    WRITING_RULE,
    '- When the bot is external, keep internal names, systems, people and processes out of every text it can repeat: the name, the description, the greeting, the hand-off message and the knowledge.',
  ].join('\n');
}

export function freeName(wanted: string, names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let index = 2; ; index += 1) {
    const next = `${wanted.slice(0, BOT_NAME_MAX - String(index).length - 1).trimEnd()} ${index}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

const BLANK: DesignSubject = { name: '', description: '', audience: 'internal', config: botConfigSchema.parse({}), knowledge: [], channels: [] };

export function cleanDraft(draft: BotDraft, subject: DraftSubject, fallbackName: string): BotDraft {
  const external = draft.audience === 'external';
  const known = new Map(subject.projects.map((project) => [project.slug.toLowerCase(), project.slug]));
  const projects: BotDraft['projects'] = [];
  for (const item of draft.projects) {
    const slug = known.get(item.slug.trim().toLowerCase());
    if (!slug || projects.some((project) => project.slug === slug) || projects.length >= MAX_BOT_PROJECTS) continue;
    projects.push({ slug, access: external ? 'public' : item.access });
  }
  return {
    ...cleanDesign(draft, BLANK, DESIGN_AREAS),
    name: freeName(clip(draft.name, BOT_NAME_MAX) || fallbackName, subject.names),
    purpose: draft.purpose,
    audience: draft.audience,
    actions: external ? 'none' : draft.actions,
    projects,
    channels: BOT_PROVIDERS.filter((provider: BotProvider) => draft.channels.includes(provider)),
    questions: [...new Set(draft.questions.map((question) => clip(question, DRAFT_QUESTION_MAX)).filter(Boolean))].slice(0, MAX_DRAFT_QUESTIONS),
  };
}

export function formOfDraft(draft: BotDraft): BotForm {
  const { name, description, purpose, audience, actions, persona, tone, answerLength, addressForm, emoji, language, languages, primaryLanguage, greeting, unknownPolicy, handoffMessage, avoid } = draft;
  return {
    name,
    description,
    purpose,
    audience,
    enabled: true,
    config: { persona, tone, answerLength, addressForm, emoji, language, languages, primaryLanguage, greeting, unknownPolicy, handoffMessage, avoid, actions: audience === 'external' ? 'none' : actions },
  };
}

export const DRAFT_FIELDS = ['name', 'description', 'purpose', 'audience', 'persona', 'greeting', 'projects', 'language', 'languages', 'primaryLanguage', 'tone', 'addressForm', 'emoji', 'answerLength', 'unknownPolicy', 'handoffMessage', 'avoid', 'actions', 'knowledge'] as const satisfies readonly (keyof BotDraft)[];
export type DraftField = (typeof DRAFT_FIELDS)[number];

export function draftChanges(before: BotDraft, after: BotDraft): DraftField[] {
  return DRAFT_FIELDS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}
