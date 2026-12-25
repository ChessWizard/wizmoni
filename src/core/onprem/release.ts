import { z } from 'zod';
import { dayStart, isDay } from './dates';
import { cleanVersion, compareVersions, isNewer, lineOf, parseVersion } from './version';

export const RELEASE_STATES = ['draft', 'pilot', 'stable', 'withdrawn'] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];
export const RELEASE_KINDS = ['feature', 'patch', 'security'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];
export const CHANNELS = ['stable', 'pilot'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ReleaseFacts {
  version: string;
  state: ReleaseState;
  kind: ReleaseKind;
  releasedAt: number;
  minFrom: string | null;
  requiredStop: boolean;
  reversible: boolean;
  signed: boolean;
  deadline: number | null;
}

const RELEASE_MOVES: Record<ReleaseState, readonly ReleaseState[]> = {
  draft: ['pilot', 'stable'],
  pilot: ['stable', 'withdrawn'],
  stable: ['withdrawn'],
  withdrawn: ['pilot', 'stable'],
};

export function releaseMoves(state: ReleaseState): readonly ReleaseState[] {
  return RELEASE_MOVES[state];
}

export function offeredTo(channel: string, state: ReleaseState): boolean {
  return state === 'stable' || (state === 'pilot' && channel === 'pilot');
}

function reaches(from: string, release: ReleaseFacts, all: readonly ReleaseFacts[]): boolean {
  if (release.minFrom && compareVersions(from, release.minFrom) < 0) return false;
  return !all.some((other) => other.requiredStop && isNewer(other.version, from) && isNewer(release.version, other.version));
}

export function upgradePath(from: string, target: string, releases: readonly ReleaseFacts[], usable: (release: ReleaseFacts) => boolean = () => true): string[] | null {
  const between = releases.filter((release) => isNewer(release.version, from) && !isNewer(release.version, target)).sort((a, b) => compareVersions(b.version, a.version));
  const hops: string[] = [];
  let at = from;
  while (isNewer(target, at)) {
    const here = at;
    const next = between.find((release) => usable(release) && isNewer(release.version, here) && reaches(here, release, between));
    if (!next) return null;
    hops.push(next.version);
    at = next.version;
  }
  return hops;
}

export interface Entitlement {
  valid: boolean;
  until: number | null;
}

export const NO_ENTITLEMENT: Entitlement = { valid: false, until: null };

export function coversRelease(entitlement: Entitlement, releasedAt: number): boolean {
  return entitlement.valid && (entitlement.until === null || releasedAt <= entitlement.until);
}

export type OfferBlock = 'version' | 'licence' | 'path';

export interface Offer {
  newest: string | null;
  target: string | null;
  next: string | null;
  path: string[];
  fresh: string | null;
  blocked: OfferBlock | null;
  behind: number;
  security: string | null;
  deadline: number | null;
}

export function offerFor(installed: string | null, channel: string, entitlement: Entitlement, releases: readonly ReleaseFacts[]): Offer {
  const offered = releases.filter((release) => offeredTo(channel, release.state)).sort((a, b) => compareVersions(b.version, a.version));
  const newer = installed ? offered.filter((release) => isNewer(release.version, installed)) : offered;
  const deadlines = newer.flatMap((release) => (release.deadline === null ? [] : [release.deadline]));
  const base = { newest: newer[0]?.version ?? null, behind: installed ? newer.length : 0, security: installed ? (newer.find((release) => release.kind === 'security')?.version ?? null) : null, deadline: installed && deadlines.length ? Math.min(...deadlines) : null };
  const usable = (release: ReleaseFacts) => coversRelease(entitlement, release.releasedAt);
  const covered = newer.filter(usable);
  const none = { target: null, next: null, path: [], fresh: installed ? null : (covered[0]?.version ?? null) };
  if (!newer.length) return { ...base, ...none, blocked: null };
  if (!installed) return { ...base, ...none, blocked: covered.length ? 'version' : 'licence' };
  if (!covered.length) return { ...base, ...none, blocked: 'licence' };
  for (const release of covered) {
    const path = upgradePath(installed, release.version, offered, usable);
    if (path) return { ...base, target: release.version, next: path[0], path, fresh: null, blocked: release.version === base.newest ? null : usable(newer[0]) ? 'path' : 'licence' };
  }
  return { ...base, ...none, blocked: 'path' };
}

export const SUPPORT_STATES = ['current', 'supported', 'ending', 'ended', 'unknown'] as const;
export type SupportState = (typeof SUPPORT_STATES)[number];

export function supportedLines(releases: readonly ReleaseFacts[], lines: number): string[] {
  const ordered = releases.filter((release) => release.state === 'stable' && !parseVersion(release.version)?.pre.length).sort((a, b) => compareVersions(b.version, a.version));
  return [...new Set(ordered.map((release) => lineOf(release.version)))].slice(0, Math.max(1, lines));
}

export function supportOf(version: string | null, releases: readonly ReleaseFacts[], lines: number): SupportState {
  if (!version) return 'unknown';
  const kept = supportedLines(releases, lines);
  if (!kept.length) return 'unknown';
  const line = `${lineOf(version)}.0`;
  const newer = kept.filter((item) => isNewer(`${item}.0`, line)).length;
  if (newer === 0) return 'current';
  if (newer >= kept.length) return kept.length < Math.max(1, lines) ? 'unknown' : 'ended';
  return newer === Math.max(1, lines) - 1 ? 'ending' : 'supported';
}

export const ROLE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BUNDLE_PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const IMAGE_REF = /^[a-z0-9][a-z0-9._-]*(?::\d{2,5})?(?:\/[a-z0-9][a-z0-9._-]*)*$/;
const IMAGE_TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,119}$/;
const ENV_VALUE = /^[A-Za-z0-9._:/@+,-]{0,500}$/;
const HEALTH_URL = /^https?:\/\/[A-Za-z0-9.:[\]-]+(?:\/[A-Za-z0-9._~/?&=%+-]*)?$/;
const RELEASED = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z)?$/;
const PRINTABLE = /^[^\u0000-\u001f\u007f]+$/;

export const RELEASE_ACTIONS = ['files', 'stop', 'up'] as const;
export type ReleaseAction = (typeof RELEASE_ACTIONS)[number];

const versionField = z.string().refine((value) => cleanVersion(value) === value, 'must be a version such as 1.6.0');
const roles = z.array(z.string().regex(ROLE)).max(20).default([]);

const imageSchema = z.object({
  name: z.string().regex(ROLE),
  ref: z.string().max(255).regex(IMAGE_REF),
  digest: z.string().regex(DIGEST),
  tag: z.string().regex(IMAGE_TAG).optional(),
  roles,
});
export type ReleaseImage = z.infer<typeof imageSchema>;

const stepSchema = z
  .object({
    name: z.string().min(1).max(80).regex(PRINTABLE),
    names: z.record(z.string().regex(/^[a-z]{2}$/), z.string().min(1).max(80).regex(PRINTABLE)).optional(),
    run: z.string().max(200).regex(BUNDLE_PATH).optional(),
    do: z.enum(RELEASE_ACTIONS).optional(),
    roles,
    once: z.boolean().default(false),
    changes: z.boolean().optional(),
  })
  .refine((step) => Boolean(step.run) !== Boolean(step.do), 'needs either run or do');
export type ReleaseStep = z.infer<typeof stepSchema>;

export const DEFAULT_STEPS: ReleaseStep[] = [
  { name: 'Update the files', do: 'files', roles: [], once: false },
  { name: 'Start the new version', do: 'up', roles: [], once: false },
];

export const NOTE_MAX = 8000;

export const manifestSchema = z.object({
  format: z.literal(1),
  product: z.string().min(1).max(48),
  version: versionField,
  kind: z.enum(RELEASE_KINDS),
  released: z.string().regex(RELEASED).refine((value) => isDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value)), 'must be a date'),
  from: versionField.optional(),
  stop: z.boolean().default(false),
  reversible: z.boolean(),
  downtime: z.number().int().min(0).max(1440).optional(),
  needs: z.object({ diskMb: z.number().int().min(0).max(10_000_000).optional() }).default({}),
  images: z.array(imageSchema).max(100).default([]),
  bundle: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).optional(),
  start: z.string().max(200).regex(BUNDLE_PATH).optional(),
  formerStart: z.string().max(200).regex(BUNDLE_PATH).optional(),
  env: z.record(z.string().regex(ENV_NAME), z.string().regex(ENV_VALUE)).default({}),
  steps: z.array(stepSchema).max(40).default([]),
  health: z.object({ url: z.string().max(400).regex(HEALTH_URL).optional(), seconds: z.number().int().min(10).max(3600).default(180) }).default({ seconds: 180 }),
  keys: z.array(z.object({ spki: z.string().max(400).regex(/^[A-Za-z0-9+/]+={0,2}$/) })).max(5).default([]),
  notes: z.object({ en: z.string().max(NOTE_MAX).optional(), tr: z.string().max(NOTE_MAX).optional() }).default({}),
});
export type ReleaseManifest = z.infer<typeof manifestSchema>;

export function parseManifest(text: string): { manifest: ReleaseManifest } | { problem: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { problem: 'not JSON' };
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { problem: `${issue.path.join('.') || 'manifest'}: ${issue.message}`.slice(0, 200) };
  }
  if (parsed.data.steps.some((step) => step.run) && !parsed.data.bundle) return { problem: 'steps: run needs a bundle' };
  if (parsed.data.steps.some((step) => step.do === 'files') && !parsed.data.bundle) return { problem: 'steps: files needs a bundle' };
  if (parsed.data.start && !parsed.data.bundle) return { problem: 'start: needs a bundle' };
  if (parsed.data.from && !isNewer(parsed.data.version, parsed.data.from)) return { problem: 'from: must be older than the version' };
  return { manifest: parsed.data };
}

export interface ReleaseContent {
  images: ReleaseImage[];
  steps: ReleaseStep[];
  start: string | null;
  env: Record<string, string>;
  health: { url?: string; seconds: number };
  diskMb: number | null;
  bundle: boolean;
}

export function contentOf(manifest: ReleaseManifest): ReleaseContent {
  return { images: manifest.images, steps: stepsOf(manifest), start: manifest.start ?? null, env: manifest.env, health: manifest.health, diskMb: manifest.needs.diskMb ?? null, bundle: Boolean(manifest.bundle) };
}

export function stepsOf(manifest: Pick<ReleaseManifest, 'steps' | 'bundle'>): ReleaseStep[] {
  if (manifest.steps.length) return manifest.steps;
  return manifest.bundle ? DEFAULT_STEPS : DEFAULT_STEPS.filter((step) => step.do !== 'files');
}

export function releasedMs(released: string): number {
  return released.length === 10 ? dayStart(released) : Date.parse(released);
}

export const RELEASE_WARNINGS = ['noBackup', 'backupChanges', 'gap', 'noHealth', 'noImages'] as const;
export type ReleaseWarning = (typeof RELEASE_WARNINGS)[number];

export function releaseWarnings(manifest: ReleaseManifest, others: readonly ReleaseFacts[]): ReleaseWarning[] {
  const stops = others.filter((release) => release.requiredStop && release.state !== 'withdrawn' && isNewer(manifest.version, release.version)).sort((a, b) => compareVersions(b.version, a.version));
  const warnings: ReleaseWarning[] = [];
  const backups = manifest.steps.filter((step) => /back ?up|yedek/i.test(`${step.name} ${step.run ?? ''}`));
  if (!manifest.reversible && !backups.length) warnings.push('noBackup');
  if (!manifest.reversible && backups.some((step) => step.run && step.changes !== false)) warnings.push('backupChanges');
  if (stops.length && (!manifest.from || isNewer(stops[0].version, manifest.from))) warnings.push('gap');
  if (!manifest.health.url) warnings.push('noHealth');
  if (!manifest.images.length) warnings.push('noImages');
  return warnings;
}

export function parseImageLine(line: string): ReleaseImage | null {
  const match = /^(.+?)(?::([A-Za-z0-9_][A-Za-z0-9._-]{0,127}))?@(sha256:[0-9a-f]{64})$/.exec(line.trim());
  if (!match || !IMAGE_REF.test(match[1])) return null;
  const last = match[1].split('/').pop() ?? match[1];
  const name = last.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return name ? { name, ref: match[1], digest: match[3], ...(match[2] ? { tag: match[2] } : {}), roles: [] } : null;
}

export const releaseInputSchema = z.object({
  version: z.string().trim().refine((value) => cleanVersion(value) !== null, 'products.error.version'),
  kind: z.enum(RELEASE_KINDS),
  released: z.string().refine(isDay, 'products.error.releasedDay'),
  minFrom: z.string().trim().refine((value) => value === '' || cleanVersion(value) !== null, 'products.error.minFrom').default(''),
  requiredStop: z.boolean().default(false),
  reversible: z.boolean().default(true),
  downtimeMin: z.number().int().min(0, 'products.error.downtime').max(1440, 'products.error.downtime').nullable().default(null),
  deadline: z.string().refine((value) => value === '' || isDay(value), 'products.error.deadline').default(''),
  notes: z.object({ en: z.string().trim().max(NOTE_MAX, 'products.error.notes').default(''), tr: z.string().trim().max(NOTE_MAX, 'products.error.notes').default('') }),
  images: z.array(z.string().trim().max(600)).max(100, 'products.error.images').default([]),
  env: z.array(z.string().trim().max(640)).max(100, 'products.error.env').default([]),
});
export type ReleaseInput = z.infer<typeof releaseInputSchema>;

export function manifestFromInput(product: string, input: ReleaseInput): { manifest: ReleaseManifest } | { error: string; detail: string } {
  const version = cleanVersion(input.version) ?? '';
  const images: ReleaseImage[] = [];
  for (const line of input.images.filter(Boolean)) {
    const image = parseImageLine(line);
    if (!image) return { error: 'products.error.imageLine', detail: line.slice(0, 200) };
    images.push({ ...image, name: images.some((other) => other.name === image.name) ? `${image.name.slice(0, 36)}-${images.length + 1}` : image.name });
  }
  const env: Record<string, string> = {};
  for (const line of input.env.filter(Boolean)) {
    const at = line.indexOf('=');
    const name = at > 0 ? line.slice(0, at).trim() : '';
    const value = line.slice(at + 1).trim();
    if (!ENV_NAME.test(name) || !ENV_VALUE.test(value)) return { error: 'products.error.envLine', detail: line.slice(0, 200) };
    env[name] = value;
  }
  const from = input.minFrom ? cleanVersion(input.minFrom) : null;
  if (from && !isNewer(version, from)) return { error: 'products.error.minFromNewer', detail: from };
  const manifest: ReleaseManifest = {
    format: 1,
    product,
    version,
    kind: input.kind,
    released: input.released,
    ...(from ? { from } : {}),
    stop: input.requiredStop,
    reversible: input.reversible,
    ...(input.downtimeMin === null ? {} : { downtime: input.downtimeMin }),
    needs: {},
    images,
    env,
    steps: [],
    health: { seconds: 180 },
    keys: [],
    notes: { ...(input.notes.en ? { en: input.notes.en } : {}), ...(input.notes.tr ? { tr: input.notes.tr } : {}) },
  };
  return { manifest };
}

export function manifestText(manifest: ReleaseManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
