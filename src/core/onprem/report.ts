import { z } from 'zod';
import { cleanFolder, cleanScript } from './tool';
import { cleanVersion } from './version';

const PLAIN = /^[^\u0000-\u001f\u007f<>]*$/;
const plain = (max: number) => z.string().max(max).regex(PLAIN);
const count = z.number().int().min(0).max(1_000_000_000).nullable().default(null);
const checked = (clean: (value: string) => string | null) => z.string().nullable().default(null).catch(null).transform((value) => (value === null ? '' : (clean(value) ?? '')));
const version = z
  .string()
  .max(60)
  .nullable()
  .default(null)
  .transform((value) => (value ? cleanVersion(value) : null));

export const SERVICE_STATES = ['running', 'exited', 'restarting', 'paused', 'created', 'dead', 'removing'] as const;
export const SERVICE_HEALTH = ['healthy', 'unhealthy', 'starting', 'none'] as const;

export const reportSchema = z.object({
  tool: plain(20).default(''),
  file: checked(cleanScript),
  folder: checked(cleanFolder),
  version,
  previous: version,
  machine: z.string().regex(/^[0-9a-f]{16,64}$/).nullable().default(null),
  licence: z.string().max(40).regex(/^[A-Z0-9-]*$/).nullable().default(null),
  managed: z.boolean().default(false),
  os: plain(120).default(''),
  arch: plain(40).default(''),
  docker: plain(40).default(''),
  compose: plain(40).default(''),
  diskFreeMb: count,
  memoryMb: count,
  answers: z.boolean().nullable().default(null).catch(null),
  services: z
    .array(z.object({ name: plain(80), state: z.enum(SERVICE_STATES).catch('dead'), health: z.enum(SERVICE_HEALTH).catch('none'), code: z.number().int().min(0).max(255).nullable().default(null) }))
    .max(200)
    .default([]),
});
export type ServerReport = z.infer<typeof reportSchema>;
export type ServiceReport = ServerReport['services'][number];

export interface ServerFacts {
  tool: string;
  file: string;
  folder: string;
  os: string;
  arch: string;
  docker: string;
  compose: string;
  diskFreeMb: number | null;
  memoryMb: number | null;
  answers: boolean | null;
  previous: string | null;
  services: ServiceReport[];
}

export function factsOf(report: ServerReport): ServerFacts {
  return { tool: report.tool, file: report.file, folder: report.folder, os: report.os, arch: report.arch, docker: report.docker, compose: report.compose, diskFreeMb: report.diskFreeMb, memoryMb: report.memoryMb, answers: report.answers, previous: report.previous, services: report.services };
}

export function storedFacts(value: unknown): ServerFacts {
  const parsed = reportSchema.safeParse(value ?? {});
  return factsOf(parsed.success ? parsed.data : reportSchema.parse({}));
}

export function troubled(services: readonly ServiceReport[]): ServiceReport[] {
  return services.filter((service) => service.health === 'unhealthy' || service.state === 'restarting' || service.state === 'dead' || (service.state === 'exited' && service.code !== 0));
}

export const reportFileSchema = reportSchema.extend({
  kind: z.string().regex(/^(?:[a-z0-9-]{1,40}-)?onprem-report$/),
  installation: z.string().max(40),
  server: z.string().max(40).default(''),
  at: z.string().max(40),
});
export type ReportFile = z.infer<typeof reportFileSchema>;

export function parseReportFile(text: string): ReportFile | null {
  try {
    const parsed = reportFileSchema.safeParse(JSON.parse(text));
    return parsed.success && Number.isFinite(Date.parse(parsed.data.at)) ? parsed.data : null;
  } catch {
    return null;
  }
}
