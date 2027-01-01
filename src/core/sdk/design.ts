import { z } from 'zod';
import { PAGE_TECHNOLOGIES, SERVER_TECHNOLOGIES, SESSION_SERVERS } from './integrate/model';
import type { PageTechnology, ServerTechnology, SessionServer } from './integrate/model';
import type { HeadlessPart, SdkOperation, ServerPart, WidgetPart } from './manifest';
import type { Settings } from './settings';
import { cleanSettings, cleanValue, withPresets } from './settings';

const MAX_FILES = 40;

/** What Claude changes on the finished chat. Values are text, whatever kind of option they are for. */
export const lookPlanSchema = z.object({
  summary: z.string(),
  questions: z.array(z.string()),
  set: z.array(z.object({ name: z.string(), value: z.string() })),
  clear: z.array(z.string()),
  technology: z.string(),
  sessionServer: z.string(),
});
export type LookPlan = z.infer<typeof lookPlanSchema>;

export const LOOK_PLAN_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "questions": string[], "set": [{"name": string, "value": string}], "clear": string[], "technology": string, "sessionServer": string}`;

/** A chat of your own design, as Claude writes it. */
export const codePlanSchema = z.object({ summary: z.string(), questions: z.array(z.string()), code: z.string(), css: z.string(), technology: z.string() });
export type CodePlan = z.infer<typeof codePlanSchema>;

export const CODE_PLAN_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "questions": string[], "code": string, "css": string, "technology": string}`;

/** Files for a server that uses the SDK, as Claude writes them. */
export const programPlanSchema = z.object({
  summary: z.string(),
  questions: z.array(z.string()),
  technology: z.string(),
  files: z.array(z.object({ path: z.string(), about: z.string(), content: z.string() })),
  steps: z.array(z.object({ text: z.string(), command: z.string() })),
});
export type ProgramPlan = z.infer<typeof programPlanSchema>;

export const PROGRAM_PLAN_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "questions": string[], "technology": string, "files": [{"path": string, "about": string, "content": string}], "steps": [{"text": string, "command": string}]}`;

/** Where in the SDK somebody belongs who only says what they want. */
export const startPlanSchema = z.object({ part: z.string(), technology: z.string(), bot: z.string() });
export type StartPlan = z.infer<typeof startPlanSchema>;

export const START_PLAN_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"part": string, "technology": string, "bot": string}`;

export const jsonSchemaOf = (schema: z.ZodType): string => JSON.stringify(z.toJSONSchema(schema));

export interface AboutBot {
  name: string;
  about: string;
  language: string;
  signIn: string;
}

export interface LookSubject {
  part: WidgetPart;
  settings: Settings;
  technology: string;
  bot: AboutBot | null;
  attached?: readonly string[];
}

export interface CodeSubject {
  part: HeadlessPart;
  code: string;
  css: string;
  technology: string;
  bot: AboutBot | null;
}

export interface ProgramSubject {
  /** Every part of the product a server can call. */
  parts: ServerPart[];
  /** The part that is open. */
  open: string;
  files: { path: string; content: string }[];
  technology: string;
  module: string;
  bot: AboutBot | null;
}

const block = (name: string, body: string) => `<${name}>\n${body}\n</${name}>`;
const botBlock = (bot: AboutBot | null) => (bot ? [block('bot', [`name: ${bot.name}`, bot.about && `about: ${bot.about}`, `language: ${bot.language}`, `people: ${bot.signIn === 'required' ? 'only people the site has signed in' : 'anyone who opens the page'}`].filter(Boolean).join('\n'))] : []);

const KIND: Record<string, string> = {
  flag: 'true or false',
  number: 'a number',
  list: 'a JSON array of short texts',
  teaser: 'a sentence, or off for none at all',
  color: 'any CSS color',
  url: 'an https address',
  picture: 'a picture or a short film, as <pictures> says',
  place: 'two shares of the page, from its left side and from its top, such as 72% 40%',
  css: 'CSS',
  code: 'JavaScript: one function expression',
};

function optionLines(part: WidgetPart): string[] {
  return part.options
    .filter((option) => !part.connection.includes(option.name))
    .map((plain) => {
      const { name, kind, label, hint, choices, fallback, unit, when } = withPresets(part, plain);
      const names = choices?.map((choice) => `${choice.value} (${choice.label.en})`).join(', ');
      const takes = kind === 'choices' ? `a JSON array with any of ${names}` : (names ?? KIND[kind] ?? 'text');
      return [`- ${name}: ${label.en}.`, hint && `${hint.en}`, `Takes ${takes}${unit ? `, in ${unit}` : ''}.`, fallback !== undefined && `Without it: ${String(fallback)}.`, when && `Counts only while ${when.option} is ${when.is.join(' or ')}.`].filter(Boolean).join(' ');
    });
}

function partLines(part: WidgetPart): string {
  const { theme, texts, slots, cssParts } = part;
  const english = texts.languages.find((language) => language.code === 'en') ?? texts.languages[0];
  return [
    'Options:',
    ...optionLines(part),
    '',
    `Colors and measures, named "${theme.option}.<name>" (each one a CSS value):`,
    ...theme.tokens.map((token) => `- ${theme.option}.${token.name}: ${token.label.en} (${token.kind}; ${token.fallback})`),
    '',
    `Texts, named "${texts.option}.<name>". The chat already speaks ${texts.languages.map((language) => language.name).join(', ')}; set one only to say something else:`,
    ...Object.entries(english?.texts ?? {}).map(([name, text]) => `- ${texts.option}.${name}: ${JSON.stringify(text)}`),
    '',
    'Places for HTML of the site, named "slots.<name>":',
    ...slots.map((slot) => `- slots.${slot.name}: ${slot.about.en}${slot.sample ? ` For example ${slot.sample}` : ''}`),
    '',
    'Parts for CSS, reached as [part~="name"]:',
    ...cssParts.map((group) => `- ${group.group.en}: ${group.names.join(', ')}`),
  ].join('\n');
}

export const ATTACHED = 'attachment:';

function pictureLines(attached: readonly string[]): string {
  return [
    'The value of a picture is one of these:',
    '- an https address, but only one the request or the reference material names;',
    '- the value a picture has in <current_settings>, exactly as it stands there. One that begins with picture: was uploaded in the console;',
    ...(attached.length ? [`- a picture that came with the request: ${attached.map((name, index) => `${ATTACHED}${index + 1} (${name})`).join(', ')};`] : []),
    '- a drawing of your own: one complete <svg> element with xmlns and a viewBox of 0 0 96 96, without a background unless the shape needs one. It may move, with CSS keyframes or SMIL, calmly and in a loop. No script, no event attributes, no addresses, no fonts. The console keeps it and serves it.',
  ].join('\n');
}

export function lookContext({ part, settings, technology, bot, attached = [] }: LookSubject): string {
  const hasPictures = part.options.some((option) => option.kind === 'picture');
  return [...botBlock(bot), block('chat', partLines(part)), ...(hasPictures ? [block('pictures', pictureLines(attached))] : []), block('current_settings', JSON.stringify(settings, null, 1)), block('current_technology', technology)].join('\n\n');
}

const COMMON = [
  '- summary: one to three sentences on what you made and why, in the language of the request.',
  '- questions: only what you really need to know to do better, in the language of the request; an empty list when nothing is missing.',
  '- What people read is in the language the request asks for. When it names none, it is the language of the bot, and without one the language of the request.',
];

export function lookInstruction(): string {
  return [
    'You set up the chat of the wizmoni SDK for a website or an app. Read what the chat can do, how it is set now and what is asked for, and return what has to change.',
    '- set: only options, colors, texts and places that <chat> lists, by the exact names given there. Each value is text; for a kind other than text, write it the way that option takes it.',
    '- clear: names whose value should go back to what the chat does by itself. Leave alone what the request does not touch.',
    '- Start with the look (preset), then the main color, then single colors and measures where the look does not fit. Take the colors of a brand from what you are given; never invent facts, addresses or claims about the company.',
    '- Keep text readable: at least 4.5 to 1 between a text and what is behind it, in the light and in the dark mode when mode is auto.',
    '- Where the chat stands: corner for one of the four corners, position for any other place on the page, and draggable when visitors should move it themselves; with it go dragPart, snap and rememberPlace. Set draggable only when the request wants people to move it.',
    '- When the request asks for a logo, a mascot or a picture and gives none, draw one. avatarShape free shows a picture with its own outline, without a circle around it.',
    '- css is for what no option does. It lives inside the chat and reaches the listed parts only. Never import anything.',
    `- technology: what the site is built with, one of ${PAGE_TECHNOLOGIES.join(', ')}; the current one when the request says nothing.`,
    `- sessionServer: where the address that says who is signed in would live, one of ${SESSION_SERVERS.join(', ')}; empty when people need not be signed in. The code for it is made by the console.`,
    ...COMMON,
  ].join('\n');
}

export function codeContext({ part, code, css, technology, bot }: CodeSubject): string {
  const rows = (list: readonly { name: string; type?: string; about: { en: string } }[]) => list.map((row) => `- ${row.name}${row.type ? `: ${row.type}` : ''} (${row.about.en})`);
  const about = [`${part.use.mount}(root, options) puts the chat into root and returns a function that takes it away again.`, '', `A ${part.use.client} from '${part.use.modules.code}' tells everything the chat knows and does.`, 'State, read with client.getState() and followed with client.subscribe(listener), which returns a function that stops it:', ...rows(part.state), '', 'Methods:', ...rows(part.methods), '', 'Events:', ...rows(part.events)];
  return [...botBlock(bot), block('sdk', about.join('\n')), block('current_code', code), block('current_css', css), block('current_technology', technology)].join('\n\n');
}

export function codeInstruction(): string {
  return [
    'You write the design of a chat that uses the wizmoni SDK. The SDK keeps the conversation; the code draws it. Read what the SDK gives, the code there is now and what is asked for, and return the complete new code and CSS.',
    '- code: one JavaScript module that runs in every current browser without a build step. It keeps the exported function and its two arguments, imports only what the current code imports from the SDK, and lets go of everything in the function it returns.',
    '- The constant `words` stays the first statement, an object with one text per line, so that the console can translate it. Everything people read comes from it.',
    '- Text from a conversation is text: never use innerHTML with it. Use what the SDK offers to draw formatted answers, the way the current code does.',
    '- Everything works with the keyboard and a screen reader, and follows the light and the dark mode of the device.',
    '- css: only rules for what the code draws, under the class of its outermost element. Never import anything.',
    '- Handle every state: loading, people who have to sign in, an answer being written, a problem with a way to try again, and the hand-off to a person.',
    `- technology: what the site is built with, one of ${PAGE_TECHNOLOGIES.join(', ')}; the current one when the request says nothing. The console wraps the code for it.`,
    '- No comments in the code.',
    ...COMMON,
  ].join('\n');
}

function operationLines({ call, on, label, about, fields, args, gives, result, http, scopes }: SdkOperation): string[] {
  const given = args.map((arg) => (typeof arg === 'string' ? arg : `{ ${arg.join(', ')} }`)).join(', ');
  return [
    `- ${on === 'bot' ? 'bot' : 'wizmoni'}.${call}(${given}): ${label.en}. ${about.en} Gives ${gives === 'value' ? result : gives === 'list' ? `${result}, one after the other (for await)` : gives}. ${http.method} ${http.path}; permission ${scopes.join(', ') || 'none'}.`,
    ...fields.map((field) => `    ${field.name}${field.required ? '' : '?'}: ${field.label.en} (${field.choices ? field.choices.map((choice) => choice.value).join(' | ') : field.kind})${field.sample !== undefined ? `, for example ${JSON.stringify(field.sample)}` : ''}`),
  ];
}

export function programContext({ parts, open, files, technology, module, bot }: ProgramSubject): string {
  const about = [
    `The package is ${module}. In Node.js: import { Wizmoni } from '${module}'; const wizmoni = new Wizmoni(); const bot = wizmoni.bot('BOT_ID');`,
    'It reads WIZMONI_API_URL, WIZMONI_SECRET_KEY and WIZMONI_PUBLISHABLE_KEY from the environment. Other languages send HTTP requests to WIZMONI_API_URL with the header Authorization: Bearer <secret key>; answers are JSON, streams are server-sent events.',
    'Requests that write or send take an Idempotency-Key header; the package adds one by itself.',
    ...parts.flatMap((part) => ['', `${part.name.en}: ${part.about.en}`, ...part.operations.flatMap(operationLines)]),
  ];
  const examples = parts.filter((part) => part.id === open).flatMap((part) => part.snippets.map((snippet) => `${snippet.name.en}: ${snippet.about.en}\n${snippet.code}`));
  return [...botBlock(bot), block('sdk', about.join('\n')), ...(examples.length ? [block('examples', examples.join('\n\n'))] : []), ...(files.length ? [block('current_files', files.map((file) => `=== ${file.path} ===\n${file.content}`).join('\n\n'))] : []), block('open_part', open), block('current_technology', technology)].join('\n\n');
}

export function programInstruction(): string {
  return [
    'You write the server side of an integration with the wizmoni SDK. Read what the SDK can do, the files there are now and what is asked for, and return complete files that run as they are.',
    `- technology: one of ${SERVER_TECHNOLOGIES.join(', ')}; the current one when the request says nothing. For node use the package, for every other one the HTTP requests of its usual library.`,
    '- files: every file that is needed, whole, with a path as it would lie in a project. When there are current files, return all of them, changed where the request asks for it. Use only calls <sdk> lists, with the fields given there.',
    '- about: a few words on what the file is for, in the language of the request.',
    '- Keys come from the environment. Never write one into the code; put an .env.example with names and made-up values beside it.',
    '- Handle what can go wrong: a refused request, a person outside the 24 hours of WhatsApp, a connection that drops. Never send a message twice.',
    '- steps: how to run it, in order. command is empty when a step has none.',
    '- No comments in the code.',
    ...COMMON,
  ].join('\n');
}

export interface StartPart {
  /** `product/part`, the way the address of a studio names it. */
  id: string;
  kind: string;
  name: string;
  about: string;
}

export function startContext({ parts, bots }: { parts: readonly StartPart[]; bots: readonly { id: string; name: string; about: string }[] }): string {
  const kind: Record<string, string> = { widget: 'a finished look with settings', headless: 'code that draws a design of your own', server: 'calls from a server' };
  return [block('parts', parts.map((part) => `- ${part.id}: ${part.name}. ${part.about} (${kind[part.kind] ?? part.kind})`).join('\n')), ...(bots.length ? [block('bots', bots.map((bot) => `- ${bot.id}: ${bot.name}${bot.about ? `. ${bot.about.slice(0, 300)}` : ''}`).join('\n'))] : [])].join('\n\n');
}

export function startInstruction(): string {
  return [
    'Somebody wants to use the wizmoni SDK and says what they need. Choose where they begin. You only choose; the work itself is done there with the same request.',
    '- part: the id of the one part of <parts> that fits best. A chat on a page is the finished look unless the request asks for a design of its own code or a layout no setting reaches.',
    `- technology: what they build with, one of ${[...new Set([...PAGE_TECHNOLOGIES, ...SERVER_TECHNOLOGIES])].join(', ')}; empty when the request does not say.`,
    '- bot: the id of the bot from <bots> the request names or clearly means; empty otherwise.',
  ].join('\n');
}

const pick = <T extends string>(known: readonly T[], value: string, usual: T): T => known.find((item) => item === value.trim().toLowerCase()) ?? usual;
export const pageTechnology = (value: string, usual: PageTechnology): PageTechnology => pick(PAGE_TECHNOLOGIES, value, usual);
export const serverTechnology = (value: string, usual: ServerTechnology): ServerTechnology => pick(SERVER_TECHNOLOGIES, value, usual);
export const sessionServer = (value: string): SessionServer | null => SESSION_SERVERS.find((item) => item === value.trim().toLowerCase()) ?? null;

function valueOf(kind: string, value: string): unknown {
  const text = value.trim();
  if (kind === 'flag') return text === 'true' ? true : text === 'false' ? false : undefined;
  if (kind === 'teaser' && text === 'off') return false;
  if (kind !== 'list' && kind !== 'choices') return value;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text.split(/\n|\|/).map((row) => row.trim()).filter(Boolean);
  }
}

/** The settings after a plan, and the names in it this version does not know. */
export function applyLook(part: WidgetPart, settings: Settings, plan: Pick<LookPlan, 'set' | 'clear'>): { settings: Settings; unknown: string[] } {
  const next: Settings = { ...settings };
  const unknown: string[] = [];
  const inside = [part.theme.option, part.texts.option, 'slots'];
  const change = (name: string, value: string | null) => {
    const [first, ...rest] = name.split('.');
    const key = rest.join('.');
    if (key && inside.includes(first)) {
      const { [key]: before, ...others } = (next[first] ?? {}) as Record<string, unknown>;
      next[first] = value === null ? others : { ...others, [key]: value };
      const isKnown = Object.keys((cleanSettings(part, { [first]: { [key]: 'x' } })[first] ?? {}) as object).length > 0;
      if (!isKnown && before === undefined) unknown.push(name);
      return;
    }
    const option = part.options.find((item) => item.name === name && !part.connection.includes(item.name));
    if (!option) return void unknown.push(name);
    if (value === null) return void delete next[name];
    const given = cleanValue(withPresets(part, option), valueOf(option.kind, value));
    if (given === undefined) unknown.push(name);
    else next[name] = given;
  };
  for (const name of plan.clear) change(name, null);
  for (const { name, value } of plan.set) change(name, value);
  return { settings: cleanSettings(part, next), unknown };
}

const PATH = /^(?!\/|~|.*(?:^|\/)\.\.(?:\/|$))[^\\\0:*?"<>|]{1,200}$/;

/** The files of a plan that can be written into a folder, each path once. */
export function cleanFiles(files: ProgramPlan['files']): ProgramPlan['files'] {
  const seen = new Set<string>();
  return files
    .map((file) => ({ ...file, path: file.path.trim().replace(/^\.\//, '') }))
    .filter(({ path, content }) => {
      if (!PATH.test(path) || !content.trim() || seen.has(path)) return false;
      seen.add(path);
      return true;
    })
    .slice(0, MAX_FILES);
}
