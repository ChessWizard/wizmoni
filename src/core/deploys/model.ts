import { z } from 'zod';

export const DEPLOY_SOURCES = ['platform', 'api', 'manual', 'github'] as const;
export type DeploySource = (typeof DEPLOY_SOURCES)[number];
export const SUSPECT_BEFORE_MS = 30 * 60_000;
export const SUSPECT_AFTER_MS = 2 * 60_000;
export const CHANGES_BEFORE_MS = 2 * 3_600_000;

export interface VersionInfo {
  revision: string | null;
  image: string | null;
}

export function versionChanged(previous: VersionInfo, next: VersionInfo): boolean {
  const revision = Boolean(previous.revision && next.revision && previous.revision !== next.revision);
  const image = Boolean(previous.image && next.image && previous.image !== next.image);
  return revision || image;
}

export function shortImage(image: string | null | undefined): string {
  if (!image) return '';
  const [path, digest] = image.split('@');
  const name = path.split('/').pop() ?? path;
  return digest ? `${name}@${digest.replace(/^sha256:/, '').slice(0, 12)}` : name;
}

const RUNTIME = /^(?:nodejs|python|java|dotnet|ruby|go|provided)[\d.]*(?:x|\.al\d+)?$|^(?!docker\|)[^|/:]+\|/i;

/** Lambda and App Service run code as well as images, and then name the language they run it with. */
export function isRuntime(image: string | null | undefined): boolean {
  return RUNTIME.test(image ?? '');
}

export const deployInputSchema = z.object({
  resource: z.string().trim().max(200).optional(),
  version: z.string().trim().max(200).optional(),
  revision: z.string().trim().max(300).optional(),
  image: z.string().trim().max(500).optional(),
  description: z.string().trim().max(2000).optional(),
  link: z
    .string()
    .trim()
    .max(1000)
    .refine((value) => /^https?:\/\//i.test(value), 'deploy.error.link')
    .optional(),
  author: z.string().trim().max(200).optional(),
  at: z
    .string()
    .trim()
    .refine((value) => Number.isFinite(Date.parse(value)), 'deploy.error.at')
    .optional(),
});
export type DeployInput = z.infer<typeof deployInputSchema>;

export const manualDeploySchema = z.object({
  resourceId: z.string().trim().min(1).nullable().default(null),
  version: z.string().trim().max(200).default(''),
  description: z.string().trim().min(1, 'deploy.error.description').max(2000),
  link: z
    .string()
    .trim()
    .max(1000)
    .refine((value) => value === '' || /^https?:\/\//i.test(value), 'deploy.error.link')
    .default(''),
  at: z.number().int().positive().optional(),
});
export type ManualDeployInput = z.infer<typeof manualDeploySchema>;

export interface DeployView {
  id: string;
  at: number;
  resourceId: string | null;
  resourceName: string | null;
  source: string;
  revision: string | null;
  previousRevision: string | null;
  image: string | null;
  previousImage: string | null;
  version: string | null;
  description: string | null;
  link: string | null;
  author: string | null;
}

export function deployLabel(deploy: Pick<DeployView, 'version' | 'revision' | 'image' | 'description'>): string {
  return deploy.version || deploy.revision || shortImage(deploy.image) || deploy.description || 'deploy';
}

export interface Suspect<T> {
  deploy: T;
  minutesBefore: number;
}

export function suspects<T extends { at: number }>(deploys: T[], startedAt: number): Suspect<T>[] {
  return deploys
    .filter((deploy) => deploy.at >= startedAt - SUSPECT_BEFORE_MS && deploy.at <= startedAt + SUSPECT_AFTER_MS)
    .map((deploy) => ({ deploy, minutesBefore: Math.round((startedAt - deploy.at) / 60_000) }))
    .sort((a, b) => Math.abs(a.minutesBefore) - Math.abs(b.minutesBefore));
}

export function graceUntil(deployAt: number, graceMin: number): number {
  return deployAt + graceMin * 60_000;
}
