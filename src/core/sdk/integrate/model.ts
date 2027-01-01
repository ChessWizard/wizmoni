import type { SdkManifest, SdkPart } from '../manifest';
import type { Settings } from '../settings';

export const PAGE_TECHNOLOGIES = ['html', 'javascript', 'typescript', 'react', 'next', 'vue', 'nuxt', 'svelte', 'angular', 'astro', 'wordpress', 'gtm', 'mobile'] as const;
export type PageTechnology = (typeof PAGE_TECHNOLOGIES)[number];

export const SERVER_TECHNOLOGIES = ['node', 'curl', 'python', 'php', 'go', 'csharp', 'java', 'ruby'] as const;
export type ServerTechnology = (typeof SERVER_TECHNOLOGIES)[number];

/** Where the address that says who is signed in can live. */
export const SESSION_SERVERS = ['next', 'nuxt', 'sveltekit', 'astro', 'express', 'hono', 'fastapi', 'laravel', 'go', 'aspnet', 'spring', 'rails', 'wordpress'] as const;
export type SessionServer = (typeof SESSION_SERVERS)[number];

export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** Where the script file of a page comes from: the CDN of npm, or your own site. */
export const SCRIPT_SOURCES = ['cdn', 'file'] as const;
export type ScriptSource = (typeof SCRIPT_SOURCES)[number];

export interface Connection {
  apiUrl: string;
  bot: string;
  publishableKey: string;
}

export const PLACEHOLDERS: Connection = { apiUrl: 'https://wizmoni.example.com', bot: 'YOUR_BOT_ID', publishableKey: 'wzpk_YOUR_KEY' };

export interface MadeFile {
  path: string;
  code: string;
  /** What it is for: the last part of a catalogue key. */
  about: FileAbout;
}
export type FileAbout = 'chat' | 'use' | 'design' | 'style' | 'types' | 'session' | 'env' | 'plugin' | 'page' | 'screen' | 'script' | 'call' | 'snippet';

export interface StepCode {
  code: string;
  lang: string;
  name?: string;
}

export type StepId = 'install' | 'files' | 'use' | 'tag' | 'place' | 'gtm' | 'plugin' | 'publish' | 'session' | 'who' | 'env' | 'tell' | 'site' | 'policy' | 'hosted' | 'app' | 'run' | 'try';

export interface Step {
  id: StepId;
  /** The files it is about, by their paths. */
  files?: string[];
  code?: StepCode;
  holdsScript?: boolean;
}

/** What somebody should know before they rely on it. */
export type NoteId = 'oldScript' | 'unpublished' | 'newest';

export interface Integration {
  files: MadeFile[];
  steps: Step[];
  notes?: NoteId[];
}

export interface PageRequest {
  manifest: SdkManifest;
  part: Extract<SdkPart, { kind: 'widget' | 'headless' }>;
  technology: PageTechnology;
  /** TypeScript where the technology knows both. */
  typed: boolean;
  source: ScriptSource;
  /** A fixed version, or always the newest one. */
  pinned: boolean;
  /** The integrity of the script file, when it is known. */
  integrity: string | null;
  manager: PackageManager;
  connection: Connection;
  /** What the page has to say, as `spoken()` gives it; the settings of a client for a design of your own. */
  settings: Settings;
  pictures?: readonly string[];
  design?: { code: string; react: string | null; css: string; place: 'part' | 'page' } | null;
  session: SessionServer | null;
  /** The address of the page that signs people in is part of the settings; this is where the session comes from. */
  sessionUrl: string;
}

export const BOTH_KINDS: readonly PageTechnology[] = ['react', 'next', 'vue', 'nuxt', 'svelte'];
export const WITHOUT_BUNDLER: readonly PageTechnology[] = ['html', 'wordpress', 'gtm', 'mobile'];
export const OWN_DESIGNS: readonly PageTechnology[] = ['html', 'javascript', 'typescript', 'react', 'next', 'vue', 'nuxt', 'svelte', 'angular', 'astro'];

/** The server that belongs to a technology of the page, when it has one of its own. */
export const USUAL_SESSION: Partial<Record<PageTechnology, SessionServer>> = { next: 'next', nuxt: 'nuxt', svelte: 'sveltekit', astro: 'astro', wordpress: 'wordpress' };

export const isTyped = (technology: PageTechnology, typed: boolean): boolean => technology === 'typescript' || technology === 'angular' || (BOTH_KINDS.includes(technology) && typed);

const EXTENSIONS: Record<string, string> = { ts: 'ts', mts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', jsx: 'jsx', vue: 'vue', svelte: 'svelte', astro: 'astro', html: 'html', css: 'css', php: 'php', py: 'python', go: 'go', cs: 'csharp', java: 'java', rb: 'ruby', sh: 'bash', swift: 'swift', kt: 'kotlin', dart: 'dart', md: 'markdown', json: 'json' };

export function langOf(path: string): string {
  const name = path.split('/').at(-1) ?? '';
  return name.startsWith('.env') ? 'env' : (EXTENSIONS[name.split('.').at(-1) ?? ''] ?? '');
}
