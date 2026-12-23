import { z } from 'zod';
import { LANGUAGES, orderedLanguages } from '../languages/model';
import type { BotConfig } from './model';
import { ADDRESS_FORMS, ANSWER_LENGTHS, BOT_AVOID_MAX, BOT_DESCRIPTION_MAX, BOT_LANGUAGES, BOT_MESSAGE_MAX, BOT_PERSONA_MAX, EMOJI_USES, KNOWLEDGE_TITLE_MAX, TONES, UNKNOWN_POLICIES, knowledgeKey } from './model';

export const DESIGN_AREAS = ['identity', 'style', 'languages', 'messages', 'boundaries', 'knowledge'] as const;
export type DesignArea = (typeof DESIGN_AREAS)[number];

export const MAX_DESIGN_PROMPT = 4000;
export const MAX_DESIGN_REFERENCE = 60_000;
export const MAX_DESIGN_PDF_BYTES = 2_000_000;
export const MAX_DESIGNED_ENTRIES = 8;
export const DESIGNED_ENTRY_MAX = 4000;

export const botDesignSchema = z.object({
  summary: z.string(),
  description: z.string(),
  persona: z.string(),
  tone: z.enum(TONES),
  answerLength: z.enum(ANSWER_LENGTHS),
  addressForm: z.enum(ADDRESS_FORMS),
  emoji: z.enum(EMOJI_USES),
  language: z.enum(BOT_LANGUAGES),
  languages: z.array(z.enum(LANGUAGES)),
  primaryLanguage: z.enum(LANGUAGES).nullable(),
  greeting: z.string(),
  unknownPolicy: z.enum(UNKNOWN_POLICIES),
  handoffMessage: z.string(),
  avoid: z.string(),
  knowledge: z.array(z.object({ title: z.string(), content: z.string() })),
});
export type BotDesign = z.infer<typeof botDesignSchema>;

export const BOT_DESIGN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(botDesignSchema));

export const optionList = (values: readonly string[]) => values.map((value) => `"${value}"`).join(' | ');

export const DESIGN_FIELDS_SHAPE = `"summary": string, "description": string, "persona": string, "tone": ${optionList(TONES)}, "answerLength": ${optionList(ANSWER_LENGTHS)}, "addressForm": ${optionList(ADDRESS_FORMS)}, "emoji": ${optionList(EMOJI_USES)}, "language": "auto" | language code, "languages": language code[], "primaryLanguage": language code | null, "greeting": string, "unknownPolicy": ${optionList(UNKNOWN_POLICIES)}, "handoffMessage": string, "avoid": string, "knowledge": [{"title": string, "content": string}]`;

export const LANGUAGE_CODES_LINE = `Language codes: ${LANGUAGES.join(', ')}.`;

export const BOT_DESIGN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{${DESIGN_FIELDS_SHAPE}}
${LANGUAGE_CODES_LINE}`;

export const AREA_FIELDS: Record<DesignArea, readonly (keyof BotDesign)[]> = {
  identity: ['description', 'persona'],
  style: ['tone', 'answerLength', 'addressForm', 'emoji'],
  languages: ['language', 'languages', 'primaryLanguage'],
  messages: ['greeting', 'unknownPolicy', 'handoffMessage'],
  boundaries: ['avoid'],
  knowledge: ['knowledge'],
};

const AREA_TEXT: Record<DesignArea, string> = {
  identity: 'identity: description and persona',
  style: 'style: tone, answerLength, addressForm and emoji',
  languages: 'languages: language, languages and primaryLanguage',
  messages: 'messages: greeting, unknownPolicy and handoffMessage',
  boundaries: 'boundaries: avoid',
  knowledge: 'knowledge: new knowledge entries',
};

export interface DesignSubject {
  name: string;
  description: string;
  audience: 'internal' | 'external';
  config: Pick<BotConfig, 'persona' | 'tone' | 'answerLength' | 'addressForm' | 'emoji' | 'language' | 'languages' | 'primaryLanguage' | 'greeting' | 'unknownPolicy' | 'handoffMessage' | 'avoid'>;
  knowledge: readonly { title: string; content: string }[];
  channels: readonly string[];
}

export function designContext(subject: DesignSubject): string {
  const config = subject.config;
  const lines = [
    `Name: ${subject.name}`,
    `Talks with: ${subject.audience === 'external' ? 'customers and other people outside the team' : 'members of the team'}`,
    `Channels: ${subject.channels.length ? subject.channels.join(', ') : 'none connected yet'}`,
    `description: ${subject.description || '(empty)'}`,
    `persona:\n${config.persona || '(empty)'}`,
    `tone: ${config.tone}`,
    `answerLength: ${config.answerLength}`,
    `addressForm: ${config.addressForm}`,
    `emoji: ${config.emoji}`,
    `language: ${config.language}`,
    `languages: ${config.languages.join(', ') || '(any)'}`,
    `primaryLanguage: ${config.primaryLanguage ?? '(none)'}`,
    `greeting: ${config.greeting || '(empty)'}`,
    `unknownPolicy: ${config.unknownPolicy}`,
    `handoffMessage: ${config.handoffMessage || '(empty)'}`,
    `avoid:\n${config.avoid || '(empty)'}`,
  ];
  const knowledge = subject.knowledge.map((entry) => `- ${entry.title}`);
  return [`<current_bot>\n${lines.join('\n')}\n</current_bot>`, `<knowledge_titles>\n${knowledge.length ? knowledge.join('\n') : '(none)'}\n</knowledge_titles>`].join('\n\n');
}

export const FIELD_RULES: readonly string[] = [
  `- description: one line of at most ${BOT_DESCRIPTION_MAX} characters on what the bot does.`,
  `- persona: at most ${BOT_PERSONA_MAX} characters of instructions to the bot in the second person: its role, what it focuses on, how it speaks, how it handles common cases and when it hands over. Leave out rules about its identity, safety, tools and access; the system adds those.`,
  '- tone, answerLength, addressForm and emoji: pick what suits the people the bot talks with; formal addressing and no emoji suit most business support.',
  "- language: \"auto\" answers in each person's language; a language code makes the bot answer only in that language. languages: the languages it may answer in when language is \"auto\", empty for any language. primaryLanguage: the language for people who write in another one, or null.",
  `- greeting: at most ${BOT_MESSAGE_MAX} characters, the first message a new person gets on WhatsApp and the message posted when the bot joins a meeting; empty when the bot should not greet.`,
  `- unknownPolicy: "handoff" passes the conversation to the team when the bot cannot help, "say" makes it say so. handoffMessage: at most ${BOT_MESSAGE_MAX} characters, required for "handoff".`,
  `- avoid: topics the bot must not handle, one per line, at most ${BOT_AVOID_MAX} characters; empty when there are none.`,
];

export const KNOWLEDGE_RULE = `at most ${MAX_DESIGNED_ENTRIES}, each with a title of at most ${KNOWLEDGE_TITLE_MAX} characters and content of at most ${DESIGNED_ENTRY_MAX}. Take every fact from the request and the reference material only; never invent prices, addresses, phone numbers, hours, names, policies or figures.`;

export const WRITING_RULE = '- Write the greeting and the hand-off message in the main language (the fixed language, else primaryLanguage, else the language of the request). Write the other texts in the language of the request unless it asks for another.';

export function designInstruction(areas: readonly DesignArea[], audience: 'internal' | 'external'): string {
  return [
    'You set up a chat bot that answers people on Slack, WhatsApp and in video meetings. Read the current settings, the request and any reference material, and return the complete settings you recommend.',
    `Change only these areas: ${areas.map((area) => AREA_TEXT[area]).join('; ')}. Return every other field exactly as it is now.`,
    'Within those areas, change what the request asks for and what clearly makes the bot better at its job; keep what already works.',
    '- summary: two or three sentences for the team on what you changed and why, in the language of the request.',
    ...FIELD_RULES,
    `- knowledge: only new entries, ${KNOWLEDGE_RULE} Do not repeat a title the bot already has. Return an empty list when there is nothing new to add or the area is not open to change.`,
    WRITING_RULE,
    ...(audience === 'external' ? ['- The bot talks with customers: keep internal names, systems, people and processes out of every text.'] : []),
  ].join('\n');
}

export function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? text.slice(0, max).trimEnd() : text;
}

export function cleanDesign(design: BotDesign, current: DesignSubject, areas: readonly DesignArea[]): BotDesign {
  const open = new Set(areas);
  const config = current.config;
  const taken = new Set(current.knowledge.map((entry) => knowledgeKey(entry.title)));
  const knowledge: BotDesign['knowledge'] = [];
  if (open.has('knowledge')) {
    for (const entry of design.knowledge) {
      const title = clip(entry.title, KNOWLEDGE_TITLE_MAX);
      const content = clip(entry.content, DESIGNED_ENTRY_MAX);
      const key = knowledgeKey(title);
      if (!title || !content || taken.has(key)) continue;
      taken.add(key);
      knowledge.push({ title, content });
      if (knowledge.length >= MAX_DESIGNED_ENTRIES) break;
    }
  }
  const languages = open.has('languages') ? orderedLanguages(design.languages) : config.languages;
  const wantedPrimary = open.has('languages') ? design.primaryLanguage : config.primaryLanguage;
  const primaryLanguage = languages.length && (!wantedPrimary || !languages.includes(wantedPrimary)) ? languages[0] : wantedPrimary;
  const unknownPolicy = open.has('messages') ? design.unknownPolicy : config.unknownPolicy;
  const handoffMessage = open.has('messages') ? clip(design.handoffMessage, BOT_MESSAGE_MAX) || config.handoffMessage : config.handoffMessage;
  return {
    summary: clip(design.summary, 1000),
    description: open.has('identity') ? clip(design.description, BOT_DESCRIPTION_MAX) : current.description,
    persona: open.has('identity') ? clip(design.persona, BOT_PERSONA_MAX) : config.persona,
    tone: open.has('style') ? design.tone : config.tone,
    answerLength: open.has('style') ? design.answerLength : config.answerLength,
    addressForm: open.has('style') ? design.addressForm : config.addressForm,
    emoji: open.has('style') ? design.emoji : config.emoji,
    language: open.has('languages') ? design.language : config.language,
    languages,
    primaryLanguage,
    greeting: open.has('messages') ? clip(design.greeting, BOT_MESSAGE_MAX) : config.greeting,
    unknownPolicy: unknownPolicy === 'handoff' && !handoffMessage ? 'say' : unknownPolicy,
    handoffMessage,
    avoid: open.has('boundaries') ? clip(design.avoid, BOT_AVOID_MAX) : config.avoid,
    knowledge,
  };
}
