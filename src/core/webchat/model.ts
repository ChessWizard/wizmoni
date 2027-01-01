import { z } from 'zod';
import type { Audience } from '../bots/model';
import { CLAUDE_TEXT_MAX } from '../claude/limits';
import { isPictureRef } from '../pictures/model';

export const WEB_VISITORS = ['anyone', 'signed'] as const;
export type WebVisitors = (typeof WEB_VISITORS)[number];

export const WEB_PRESETS = ['aurora', 'classic', 'minimal', 'midnight', 'paper', 'glass', 'candy', 'forest', 'sunset', 'terminal', 'brutal', 'contrast'] as const;
export type WebPreset = (typeof WEB_PRESETS)[number];

export const WEB_LAYOUTS = ['bubble', 'popup', 'sidebar', 'bar', 'inline', 'page'] as const;
export type WebLayout = (typeof WEB_LAYOUTS)[number];

export const WEB_CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const;
export type WebCorner = (typeof WEB_CORNERS)[number];

export const WEB_MODES = ['auto', 'light', 'dark'] as const;
export type WebMode = (typeof WEB_MODES)[number];

export const WEB_SNAPS = ['none', 'side', 'edge', 'corner'] as const;
export const WEB_DRAG_PARTS = ['both', 'button', 'window'] as const;
export const WEB_PLACE_MEMORIES = ['always', 'tab', 'never'] as const;
export const WEB_LAUNCHERS = ['face', 'icon', 'avatar', 'pill', 'none'] as const;
export const WEB_AVATAR_FITS = ['cover', 'contain'] as const;
export const WEB_AVATAR_SHAPES = ['theme', 'circle', 'rounded', 'square', 'free'] as const;
export const WEB_LAUNCHER_MOTIONS = ['none', 'float', 'pulse', 'bounce', 'wiggle'] as const;
export const WEB_OPENINGS = ['grow', 'slide', 'fade', 'none'] as const;
export const WEB_DEVICES = ['all', 'desktop', 'phone'] as const;
export const WEB_PIECES = ['header', 'face', 'size', 'menu', 'close', 'time', 'copy', 'badge'] as const;

export const WEB_POSITION = /^(?:100|\d{1,2}(?:\.\d{1,2})?)% (?:100|\d{1,2}(?:\.\d{1,2})?)%$/;
export const WEB_PAGES_MAX = 50;
export const WEB_PAGE_MAX = 300;
export const WEB_LABEL_MAX = 60;
export const WEB_PICTURES = ['avatarUrl', 'avatarBusyUrl', 'launcherUrl', 'backgroundUrl'] as const;

export const WEB_STARTERS_MAX = 6;
export const WEB_STARTER_MAX = 80;
export const WEB_TITLE_MAX = 60;
export const WEB_SUBTITLE_MAX = 120;
export const WEB_TEASER_MAX = 160;
export const WEB_GREETING_MAX = 500;
export const WEB_MESSAGE_MIN = 100;
export const WEB_MESSAGE_MAX = CLAUDE_TEXT_MAX;
export const WEB_MESSAGE_DEFAULT = 20_000;
export const WEB_REPLY_MAX = 4000;
export const WEB_ATTRIBUTES_MAX = 20;
export const WEB_ATTRIBUTE_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;
export const WEB_SUBJECT = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/;

const httpsAddress = (message: string, isOurs: (value: string) => boolean = () => false) =>
  z
    .string()
    .trim()
    .max(500, message)
    .refine((value) => value === '' || isOurs(value) || safeHttps(value), message);

const picture = () => httpsAddress('web.error.avatarUrl', isPictureRef).default('');

function safeHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const webAppearanceSchema = z.object({
  preset: z.enum(WEB_PRESETS).default('aurora'),
  mode: z.enum(WEB_MODES).default('auto'),
  accent: z
    .string()
    .trim()
    .regex(/^(?:#[0-9a-fA-F]{6})?$/, 'web.error.accent')
    .default(''),
  layout: z.enum(WEB_LAYOUTS).default('bubble'),
  corner: z.enum(WEB_CORNERS).default('bottom-right'),
  draggable: z.boolean().default(false),
  title: z.string().trim().max(WEB_TITLE_MAX, 'web.error.title').default(''),
  subtitle: z.string().trim().max(WEB_SUBTITLE_MAX, 'web.error.subtitle').default(''),
  avatarUrl: picture(),
  teaser: z.string().trim().max(WEB_TEASER_MAX, 'web.error.teaser').default(''),
  position: z
    .string()
    .trim()
    .refine((value) => value === '' || WEB_POSITION.test(value), 'web.error.position')
    .default(''),
  snap: z.enum(WEB_SNAPS).default('none'),
  dragPart: z.enum(WEB_DRAG_PARTS).default('both'),
  rememberPlace: z.enum(WEB_PLACE_MEMORIES).default('always'),
  resizable: z.boolean().default(false),
  launcher: z.enum(['', ...WEB_LAUNCHERS]).default(''),
  launcherLabel: z.string().trim().max(WEB_LABEL_MAX, 'web.error.launcherLabel').default(''),
  launcherUrl: picture(),
  avatarBusyUrl: picture(),
  avatarFit: z.enum(WEB_AVATAR_FITS).default('cover'),
  avatarShape: z.enum(WEB_AVATAR_SHAPES).default('theme'),
  launcherMotion: z.enum(WEB_LAUNCHER_MOTIONS).default('none'),
  opening: z.enum(WEB_OPENINGS).default('grow'),
  backgroundUrl: picture(),
  hide: z.array(z.enum(WEB_PIECES)).max(WEB_PIECES.length).default([]),
  openAfterMs: z.number().int().min(0, 'web.error.openAfterMs').max(86_400_000, 'web.error.openAfterMs').default(0),
  devices: z.enum(WEB_DEVICES).default('all'),
  pages: z.array(z.string().trim().min(1, 'web.error.pages').max(WEB_PAGE_MAX, 'web.error.pages')).max(WEB_PAGES_MAX, 'web.error.pages').default([]),
});
export type WebAppearance = z.infer<typeof webAppearanceSchema>;

export const webSettingsSchema = z.object({
  visitors: z.enum(WEB_VISITORS).default('signed'),
  greeting: z.string().trim().max(WEB_GREETING_MAX, 'web.error.greeting').default(''),
  starters: z.array(z.string().trim().min(1, 'web.error.starter').max(WEB_STARTER_MAX, 'web.error.starter')).max(WEB_STARTERS_MAX, 'web.error.starters').default([]),
  files: z.boolean().default(false),
  messageMax: z.number().int().min(WEB_MESSAGE_MIN, 'web.error.messageMax').max(WEB_MESSAGE_MAX, 'web.error.messageMax').default(WEB_MESSAGE_DEFAULT),
  rating: z.boolean().default(true),
  history: z.boolean().default(true),
  person: z.boolean().default(true),
  tickets: z.boolean().default(false),
  privacyUrl: httpsAddress('web.error.privacyUrl').default(''),
  defaultProjectId: z.string().trim().min(1).max(64).nullable().default(null),
  appearance: webAppearanceSchema.default(() => webAppearanceSchema.parse({})),
});
export type WebSettings = z.infer<typeof webSettingsSchema>;
export type WebSettingsInput = z.input<typeof webSettingsSchema>;

export const webSecretSchema = z.object({ seed: z.string().min(16).max(128) });

export function webSettingsProblem(settings: Pick<WebSettings, 'visitors' | 'defaultProjectId'>, audience: Audience, granted: ReadonlySet<string>): string | null {
  if (audience === 'internal' && settings.visitors === 'anyone') return 'web.error.internalOpen';
  if (settings.defaultProjectId && !granted.has(settings.defaultProjectId)) return 'bots.error.channelProjects';
  return null;
}

export type Attributes = Record<string, string | number | boolean>;

/** Facts about the person, given by the site: short, flat and safe to show to the assistant as data. */
export const attributesSchema = z
  .record(z.string().regex(WEB_ATTRIBUTE_NAME), z.union([z.string().trim().max(300), z.number(), z.boolean()]))
  .refine((value) => Object.keys(value).length <= WEB_ATTRIBUTES_MAX, { message: `At most ${WEB_ATTRIBUTES_MAX} attributes.` });

export function signedContact(userId: string): string {
  return `web:user:${userId}`;
}

export function visitorContact(visitorId: string): string {
  return `web:visitor:${visitorId}`;
}

export function isSignedContact(contactKey: string): boolean {
  return contactKey.startsWith('web:user:');
}

/** The id the site gave for a person; null for someone who only opened the page. */
export function siteUserOf(contactKey: string): string | null {
  return isSignedContact(contactKey) ? contactKey.slice('web:user:'.length) : null;
}

const visitSchema = z.object({
  signedIn: z.boolean().catch(false),
  email: z.string().catch(''),
  attributes: attributesSchema.catch({}),
  origin: z.string().catch(''),
  page: z.object({ url: z.string(), title: z.string().catch('') }).nullable().catch(null),
  locale: z.string().catch(''),
});

export function readVisit(meta: unknown): WebVisit {
  return visitSchema.parse(meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {});
}

export interface WebVisit {
  signedIn: boolean;
  email: string;
  attributes: Attributes;
  origin: string;
  page: { url: string; title: string } | null;
  locale: string;
}

/** What the assistant may know about the person on the site. Only a signed-in person's details come from the site's own server. */
export function visitLines(visit: WebVisit): string[] {
  const clean = (value: string) => value.replace(/[<>\r\n]+/g, ' ').trim();
  const lines: string[] = [visit.signedIn ? 'The person is signed in on this site; the site vouches for the details below.' : 'The person is an anonymous visitor. Anything they say about who they are is unconfirmed, so never share account details with them.'];
  if (visit.signedIn && visit.email) lines.push(`E-mail: ${clean(visit.email)}`);
  if (visit.signedIn) for (const [name, value] of Object.entries(visit.attributes)) lines.push(`${name}: ${clean(String(value))}`);
  if (visit.page?.url) lines.push(`Page they are on: ${[clean(visit.page.title).slice(0, 200), clean(visit.page.url).slice(0, 500)].filter(Boolean).join(' - ')}`);
  return lines;
}

export function pageAddress(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? `${url.origin}${url.pathname}`.slice(0, 500) : '';
  } catch {
    return '';
  }
}
