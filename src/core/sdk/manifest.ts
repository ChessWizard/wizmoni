import { z } from 'zod';

/** The manifest formats this console can read. */
export const MANIFEST_FORMATS: readonly number[] = [1];

const words = z.object({ en: z.string(), tr: z.string().optional() });
export type SdkWords = z.infer<typeof words>;

/** A text of the SDK in the language of the console. */
export function said(text: SdkWords | null | undefined, locale: string): string {
  if (!text) return '';
  return (locale === 'tr' ? text.tr : undefined) ?? text.en;
}

const inOther = <T extends z.ZodType>(value: T) => z.record(z.string(), value).optional().catch(undefined);

/** An example of the SDK in the language of the console. */
export const sampleOf = <T>(item: { sample?: T; sampleIn?: Record<string, T> }, locale: string): T | undefined => item.sampleIn?.[locale] ?? item.sample;

const choice = z.object({ value: z.string(), label: words, hint: words.optional() });

const seen = z.enum(['open', 'closed']).optional().catch(undefined);
export type Seen = NonNullable<z.infer<typeof seen>>;

const option = z.object({
  name: z.string(),
  kind: z.string(),
  group: z.string(),
  label: words,
  hint: words.optional(),
  choices: z.array(choice).optional(),
  fallback: z.union([z.string(), z.number(), z.boolean()]).optional(),
  sample: z.string().optional(),
  sampleIn: inOther(z.string()),
  unit: z.string().optional(),
  attribute: z.string().nullable(),
  when: z.object({ option: z.string(), is: z.array(z.string()) }).optional(),
  kept: z.boolean().optional(),
  seen,
});
export type SdkOption = z.infer<typeof option>;

const group = z.object({ id: z.string(), name: words });
export type SdkGroup = z.infer<typeof group>;

const token = z.object({ name: z.string(), variable: z.string(), kind: z.string(), group: z.string(), label: words, fallback: z.string(), seen });
export type SdkToken = z.infer<typeof token>;

const paints = z.record(z.string(), z.string());
const preset = z.object({ value: z.string(), label: words, launcher: z.string(), shape: paints, light: paints, dark: paints });
export type SdkPreset = z.infer<typeof preset>;

const named = z.object({ name: z.string(), about: words, type: z.string().optional(), sample: z.string().optional(), sampleIn: inOther(z.string()), seen });
export type SdkNamed = z.infer<typeof named>;

const language = z.object({ code: z.string(), name: z.string(), texts: z.record(z.string(), z.string()) });
export type SdkLanguage = z.infer<typeof language>;

const base = { id: z.string(), name: words, about: words, guide: z.string().catch(''), icon: z.string().optional().catch(undefined) };

const widgetPart = z.object({
  kind: z.literal('widget'),
  ...base,
  use: z.object({ tag: z.string(), create: z.string(), define: z.string(), component: z.string(), element: z.string(), settings: z.string(), modules: z.object({ code: z.string(), element: z.string(), react: z.string() }) }),
  connection: z.array(z.string()),
  groups: z.array(group),
  options: z.array(option),
  theme: z.object({ option: z.string(), prefix: z.string(), groups: z.array(group), tokens: z.array(token), presets: z.array(preset) }),
  texts: z.object({ option: z.string(), languages: z.array(language) }),
  events: z.array(named).catch([]),
  methods: z.array(named).catch([]),
  slots: z.array(named).catch([]),
  cssParts: z.array(z.object({ group: words, names: z.array(z.string()) })).catch([]),
  triggers: z.array(named).catch([]),
});
export type WidgetPart = z.infer<typeof widgetPart>;

const face = z.object({ id: z.string(), name: words, about: words, words: z.array(z.string()), place: z.enum(['part', 'page']).catch('part'), files: z.object({ code: z.string(), react: z.string(), css: z.string() }) });
export type SdkFace = z.infer<typeof face>;

const headlessPart = z.object({
  kind: z.literal('headless'),
  ...base,
  use: z.object({ client: z.string(), options: z.string(), hook: z.string(), text: z.string(), view: z.string(), mount: z.string(), component: z.string(), modules: z.object({ code: z.string(), react: z.string() }) }),
  connection: z.array(z.string()),
  faces: z.array(face).min(1),
  languages: z.array(language),
  state: z.array(named).catch([]),
  methods: z.array(named).catch([]),
  events: z.array(named).catch([]),
});
export type HeadlessPart = z.infer<typeof headlessPart>;

const field = z.object({
  name: z.string(),
  kind: z.string(),
  label: words,
  hint: words.optional(),
  choices: z.array(choice).optional(),
  required: z.boolean().optional(),
  sample: z.unknown().optional(),
  sampleIn: inOther(z.unknown()),
  samples: z.array(z.object({ label: words, value: z.unknown(), valueIn: inOther(z.unknown()) })).optional(),
});
export type SdkField = z.infer<typeof field>;

export const EFFECTS = ['read', 'write', 'send'] as const;
export type Effect = (typeof EFFECTS)[number];
export const GIVES = ['value', 'list', 'answer', 'events', 'nothing'] as const;
export type Gives = (typeof GIVES)[number];

const operation = z.object({
  id: z.string(),
  call: z.string(),
  on: z.enum(['bot', 'client']),
  label: words,
  about: words,
  scopes: z.array(z.string()),
  effect: z.enum(EFFECTS).catch('send'),
  args: z.array(z.union([z.string(), z.array(z.string())])),
  fields: z.array(field),
  http: z.object({ method: z.string(), path: z.string(), once: z.boolean().catch(false) }),
  gives: z.enum(GIVES).catch('value'),
  result: z.string(),
});
export type SdkOperation = z.infer<typeof operation>;

const snippet = z.object({ id: z.string(), name: words, about: words, code: z.string() });
export type SdkSnippet = z.infer<typeof snippet>;

const serverPart = z.object({
  kind: z.literal('server'),
  ...base,
  channel: z.string().nullable().catch(null),
  operations: z.array(operation),
  snippets: z.array(snippet).catch([]),
});
export type ServerPart = z.infer<typeof serverPart>;

const part = z.discriminatedUnion('kind', [widgetPart, headlessPart, serverPart]);
export type SdkPart = z.infer<typeof part>;

export function readPart(value: unknown): SdkPart | null {
  const parsed = part.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Parts of a kind this console does not know yet are left out and counted, so that a newer SDK still opens. */
const parts = z.array(z.unknown()).transform((rows) => rows.flatMap((row) => {
  const known = part.safeParse(row);
  return known.success ? [known.data] : [];
}));

const partGroup = z.object({ id: z.string(), name: words, about: words, parts: z.array(z.string()) });

const product = z.object({
  id: z.string(),
  subject: z.enum(['bot', 'project']).nullable().catch(null),
  name: words,
  about: words,
  guide: z.string().catch(''),
  icon: z.string().optional().catch(undefined),
  asks: z.array(words).catch([]),
  groups: z.array(partGroup).catch([]),
  parts,
});
export type SdkProduct = z.infer<typeof product>;

const manifest = z.object({
  format: z.number(),
  package: z.string(),
  version: z.string(),
  script: z.string(),
  lab: z.string(),
  client: z.object({ module: z.string(), name: z.string(), env: z.object({ apiUrl: z.string(), secretKey: z.string(), publishableKey: z.string() }) }),
  products: z.array(product),
});
export type SdkManifest = z.infer<typeof manifest>;

export type ManifestProblem = 'unreadable' | 'newer';

/** Reads what a version says about itself. `newer` means the console has to be updated before it can open this version. */
export function readManifest(value: unknown): SdkManifest | ManifestProblem {
  const format = z.object({ format: z.number() }).safeParse(value);
  if (format.success && !MANIFEST_FORMATS.includes(format.data.format)) return 'newer';
  const parsed = manifest.safeParse(value);
  return parsed.success ? parsed.data : 'unreadable';
}

/** How many parts of the raw manifest this console does not know. */
export function unknownParts(value: unknown, known: SdkManifest): number {
  const raw = z.object({ products: z.array(z.object({ parts: z.array(z.unknown()) })) }).safeParse(value);
  if (!raw.success) return 0;
  const count = (rows: readonly { parts: readonly unknown[] }[]) => rows.reduce((all, row) => all + row.parts.length, 0);
  return Math.max(0, count(raw.data.products) - count(known.products));
}

export const productOf = (known: SdkManifest, id: string): SdkProduct | null => known.products.find((item) => item.id === id) ?? null;
export const partOf = (known: SdkManifest, productId: string, id: string): SdkPart | null => productOf(known, productId)?.parts.find((item) => item.id === id) ?? null;

export interface SdkPartGroup {
  id: string;
  name: SdkWords | null;
  about: SdkWords | null;
  parts: SdkPart[];
}

export function groupsOf({ groups, parts: all }: SdkProduct): SdkPartGroup[] {
  const known = new Map(all.map((item) => [item.id, item]));
  const take = (id: string) => {
    const item = known.get(id);
    known.delete(id);
    return item ? [item] : [];
  };
  const sorted: SdkPartGroup[] = groups.map(({ id, name, about, parts: ids }) => ({ id, name, about, parts: ids.flatMap(take) }));
  return [...sorted, { id: '', name: null, about: null, parts: [...known.values()] }].filter((item) => item.parts.length > 0);
}

export const onPage = (item: SdkPart): boolean => item.kind !== 'server';

/** The language of a list that fits best: the wanted one, its first half, or the first of the list. */
export function languageIn(languages: readonly Pick<SdkLanguage, 'code'>[], ...wishes: (string | null | undefined)[]): string {
  const codes = wishes.flatMap((wish) => (wish ? [wish.toLowerCase(), wish.toLowerCase().split('-')[0]] : []));
  return codes.find((code) => languages.some((item) => item.code === code)) ?? languages[0]?.code ?? 'en';
}

/** What a setting is called, by the name code knows it by: `accent`, `theme.radius`, `texts.send`, `slots.header`. */
export function settingName(part: WidgetPart, name: string, locale: string): string {
  const [first, ...rest] = name.split('.');
  const key = rest.join('.');
  if (key && first === part.theme.option) return said(part.theme.tokens.find((item) => item.name === key)?.label, locale) || name;
  if (key && first === part.texts.option) return part.texts.languages.find((item) => item.code === languageIn(part.texts.languages, locale))?.texts[key] ?? name;
  return said(part.options.find((item) => item.name === name)?.label, locale) || (key || name);
}

/** Whether a change of these settings shows in the open chat or only on a closed one. Null when it makes no difference, or when the version does not say. */
export function seenWhen(part: WidgetPart, names: readonly string[]): Seen | null {
  const ways = names.map((name) => {
    const [first, ...rest] = name.split('.');
    const key = rest.join('.');
    if (key && first === part.texts.option) return 'open';
    const list = !key ? part.options : first === part.theme.option ? part.theme.tokens : part.slots;
    return list.find((item) => item.name === (key || name))?.seen;
  });
  if (ways.includes('open')) return 'open';
  return ways.length > 0 && ways.every((way) => way === 'closed') ? 'closed' : null;
}
