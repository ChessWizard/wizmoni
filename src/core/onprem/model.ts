import { z } from 'zod';
import { AWS_REGION, AWS_ROLE } from '../aws/places';
import type { CloudId } from '../providers/registry';
import { isCloudId } from '../providers/registry';
import { INSTALL_ACCESS, UPGRADE_MODES } from './access';
import { CHANNELS, ROLE } from './release';
import type { PlaceSettings } from './tool';
import { DEFAULT_SCRIPT, SERVICE_KINDS, cleanFolder, cleanScript, cleanServices } from './tool';
import { cleanVersion } from './version';

export const LANGUAGES = ['en', 'tr'] as const;
export type CustomerLanguage = (typeof LANGUAGES)[number];

export const contactSchema = z.object({ name: z.string().trim().max(80, 'onprem.error.contactName').default(''), email: z.email('onprem.error.contactEmail').max(200, 'onprem.error.contactEmail') });
export type Contact = z.infer<typeof contactSchema>;
const contacts = z.array(contactSchema).max(10, 'onprem.error.contactCount').default([]);

export function contactsOf(value: unknown): Contact[] {
  const parsed = contacts.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function versionOrNull(value: string): string | null {
  return value.trim() ? cleanVersion(value) : null;
}

const typedVersion = z.string().trim().max(60).refine((value) => value === '' || cleanVersion(value) !== null, 'onprem.error.version').default('');

export const installationSchema = z.object({
  productId: z.string().min(1, 'onprem.error.product').max(40),
  customer: z.string().trim().min(1, 'onprem.error.customer').max(120, 'onprem.error.customer'),
  contacts,
  language: z.enum(LANGUAGES),
  access: z.enum(INSTALL_ACCESS),
  mode: z.enum(UPGRADE_MODES),
  channel: z.enum(CHANNELS),
  autoMail: z.boolean().default(false),
  notes: z.string().trim().max(4000, 'onprem.error.notes').default(''),
  version: typedVersion,
});
export type InstallationInput = z.infer<typeof installationSchema>;

export const serverSchema = z.object({
  name: z.string().trim().min(1, 'onprem.error.serverName').max(80, 'onprem.error.serverName'),
  role: z.string().trim().toLowerCase().refine((value) => value === '' || ROLE.test(value), 'onprem.error.serverRole').default(''),
  position: z.number('onprem.error.position').int('onprem.error.position').min(0, 'onprem.error.position').max(999, 'onprem.error.position').default(0),
  version: typedVersion,
});
export type ServerInput = z.infer<typeof serverSchema>;

export const REGISTRY_KINDS = ['none', 'gcp', 'aws', 'azure', 'login'] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

/** The cloud whose connection makes the login: one that ends by itself, unlike a fixed one. */
export const registryCloud = (kind: RegistryKind): CloudId | null => (isCloudId(kind) ? kind : null);

const HOST = /^[a-z0-9][a-z0-9.-]*(?::\d{2,5})?$/;
const ECR = /^\d{12}\.dkr[.-]ecr(?:-fips)?\.([a-z0-9-]+)\.(?:amazonaws\.com(?:\.cn)?|on\.aws|on\.amazonwebservices\.com\.cn)$/;
const ACR = /^[a-z0-9][a-z0-9-]{3,}\.azurecr\.(?:io|us|cn)$/;

/** The region an Amazon registry lives in, from its address. */
export function ecrRegion(host: string): string | null {
  const region = ECR.exec(host)?.[1] ?? '';
  return AWS_REGION.test(region) ? region : null;
}

export const registrySchema = z
  .object({
    kind: z.enum(REGISTRY_KINDS).default('none'),
    host: z.string().trim().toLowerCase().max(200).default(''),
    account: z.string().trim().max(200).default(''),
    username: z.string().trim().max(200).default(''),
  })
  .refine((value) => value.kind === 'none' || HOST.test(value.host), { error: 'products.error.registryHost', path: ['host'] })
  .refine((value) => value.kind !== 'aws' || ecrRegion(value.host) !== null, { error: 'products.error.registryEcr', path: ['host'] })
  .refine((value) => value.kind !== 'azure' || ACR.test(value.host), { error: 'products.error.registryAcr', path: ['host'] })
  .refine((value) => value.kind !== 'gcp' || /^[^@\s]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(value.account), { error: 'products.error.registryAccount', path: ['account'] })
  .refine((value) => value.kind !== 'aws' || AWS_ROLE.test(value.account), { error: 'products.error.registryRole', path: ['account'] })
  .refine((value) => value.kind !== 'login' || value.username.length > 0, { error: 'products.error.registryUser', path: ['username'] });
export type RegistrySettings = z.infer<typeof registrySchema>;

export function registryOf(value: unknown): RegistrySettings {
  const parsed = registrySchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : { kind: 'none', host: '', account: '', username: '' };
}

export const productSchema = z.object({
  name: z.string().trim().min(1, 'products.error.name').max(80, 'products.error.name'),
  description: z.string().trim().max(500, 'products.error.description').default(''),
  supportedLines: z.number('products.error.lines').int('products.error.lines').min(1, 'products.error.lines').max(20, 'products.error.lines').default(3),
});
export type ProductInput = z.infer<typeof productSchema>;

const cleaned = (clean: (value: string) => string | null, error: string, empty: string) =>
  z
    .string()
    .default('')
    .transform((value, context) => {
      const kept = value.trim() ? clean(value) : empty;
      if (kept === null) context.addIssue({ code: 'custom', message: error });
      return kept ?? empty;
    });

export const placeSchema = z.object({
  script: cleaned(cleanScript, 'products.error.script', DEFAULT_SCRIPT),
  folder: cleaned(cleanFolder, 'products.error.folder', ''),
  services: z
    .array(z.object({ kind: z.enum(SERVICE_KINDS), name: z.string().max(300) }))
    .max(200)
    .default([])
    .transform((value, context) => {
      const kept = cleanServices(value);
      if (kept === null) context.addIssue({ code: 'custom', message: 'products.error.services' });
      return kept ?? [];
    }),
});
export type PlaceInput = z.input<typeof placeSchema>;

const ownPlaceSchema = z.object({ script: z.string(), folder: z.string(), services: z.array(z.string()) });

export function ownPlaceOf(value: unknown): PlaceSettings | null {
  const parsed = ownPlaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const KEY_PURPOSES = ['licence', 'release'] as const;
export type KeyPurpose = (typeof KEY_PURPOSES)[number];
export const KEY_STATES = ['next', 'active', 'accepted', 'retired'] as const;
export type KeyState = (typeof KEY_STATES)[number];

export function looksPrivate(text: string): boolean {
  return /PRIVATE KEY/.test(text);
}

export const PUBLISH_PREFIX = 'wzr_';
export const SERVER_PREFIX = 'wzs_';

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 16;
export const CODE_HOURS = [24, 72, 168] as const;

export function formatCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

export function normaliseCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}
