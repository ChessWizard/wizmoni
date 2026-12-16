import { Prisma } from '@prisma/client';
import type { X509Certificate } from 'node:crypto';
import type { RenewalRequest, RenewalState } from '@/core/certs/renewal';
import { readRenewal, renewalState } from '@/core/certs/renewal';
import type { CertificateCheck, CertificateFacts, ExpiryAlert } from '@/core/certs/types';
import { DAY_MS, readAlert } from '@/core/certs/types';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import type { ManagedCertificate } from './cert-manager';
import { statusOf } from './cert-manager';
import type { StoredMaterial } from './readings';
import { MAX_BLOCKS, MAX_PEM_BYTES, certificateBlocks, chainCheck, exportKey, factsOf, keyBlock, keyMatches, parseCertificates, readPrivateKey } from './x509';

export const UPLOAD_KINDS = ['server', 'client', 'ca', 'chain'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export function isUploadKind(value: unknown): value is UploadKind {
  return typeof value === 'string' && (UPLOAD_KINDS as readonly string[]).includes(value);
}

export interface UploadInput {
  name: string;
  kind: UploadKind;
  pem: string;
  key?: string;
  passphrase?: string;
}

export interface ParsedUpload {
  leaf: CertificateFacts;
  chain: CertificateFacts[];
  pem: string;
  key: string | null;
  warnings: string[];
}

export interface StoredFacts {
  leaf: CertificateFacts | null;
  chain: CertificateFacts[];
  pems?: string[];
  warnings?: string[];
}

export interface HistoryEntry {
  at: number;
  event: string;
  by?: string | null;
  fingerprint?: string | null;
  notAfter?: string | null;
}

export interface CertificateRow {
  id: string;
  source: 'discovered' | 'uploaded';
  kind: string;
  name: string;
  resourceId: string | null;
  resourceName: string | null;
  address: string | null;
  role: string | null;
  leaf: CertificateFacts | null;
  chain: CertificateFacts[];
  warnings: string[];
  hasKey: boolean;
  usage: { id: string; name: string }[];
  lastCheck: CertificateCheck | null;
  checkedAt: number | null;
  notAfter: number | null;
  daysLeft: number | null;
  alert: ExpiryAlert | null;
  history: HistoryEntry[];
  updatedAt: number;
}

function leafIndex(certificates: X509Certificate[]): number {
  const index = certificates.findIndex((certificate) => !certificate.ca);
  return index < 0 ? 0 : index;
}

export function readUpload(input: UploadInput): ParsedUpload | { error: string } {
  const name = input.name.trim();
  if (!name || name.length > 120) return { error: 'certs.error.name' };
  if (input.pem.length > MAX_PEM_BYTES || (input.key ?? '').length > MAX_PEM_BYTES) return { error: 'certs.error.tooLarge' };
  const blocks = certificateBlocks(input.pem);
  if (!blocks.length) return { error: 'certs.error.noCertificate' };
  if (blocks.length > MAX_BLOCKS) return { error: 'certs.error.tooLarge' };
  const certificates = parseCertificates(input.pem);
  if (certificates.length !== blocks.length) return { error: 'certs.error.certFormat' };
  const warnings: string[] = [];
  let ordered = certificates;
  if (input.kind === 'server' || input.kind === 'client') {
    const index = leafIndex(certificates);
    ordered = [certificates[index], ...certificates.filter((_, position) => position !== index)];
    if (certificates.every((certificate) => certificate.ca)) warnings.push('certs.warn.noLeaf');
    if (ordered.length > 1 && !chainCheck(ordered).ordered) warnings.push('certs.warn.chainOrder');
  } else {
    if (certificates.some((certificate) => !certificate.ca)) warnings.push('certs.warn.notCa');
    if (input.kind === 'chain' && certificates.length > 1 && !chainCheck(certificates).ordered) warnings.push('certs.warn.chainOrder');
  }
  const keyText = (input.key ?? '').trim();
  let key: string | null = null;
  if (input.kind === 'ca' || input.kind === 'chain') {
    if (keyText) return { error: 'certs.error.keyNotAllowed' };
  } else if (keyText) {
    const block = keyBlock(keyText);
    if (!block) return { error: 'certs.error.keyFormat' };
    const read = readPrivateKey(block, input.passphrase || undefined);
    if ('error' in read) return { error: read.error };
    if (!keyMatches(ordered[0], read.key)) return { error: 'certs.error.keyMismatch' };
    key = exportKey(read.key);
  } else if (input.kind === 'client') {
    return { error: 'certs.error.keyRequired' };
  }
  const facts = ordered.map((certificate) => factsOf(certificate));
  return { leaf: facts[0], chain: facts.slice(1), pem: ordered.map((certificate) => certificate.toString().trim()).join('\n') + '\n', key, warnings };
}

export function readFacts(value: unknown): StoredFacts {
  if (!value || typeof value !== 'object') return { leaf: null, chain: [] };
  const item = value as Partial<StoredFacts>;
  return { leaf: item.leaf ?? null, chain: Array.isArray(item.chain) ? item.chain : [], pems: Array.isArray(item.pems) ? item.pems : undefined, warnings: Array.isArray(item.warnings) ? item.warnings : [] };
}

function usageOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function historyOf(value: unknown): HistoryEntry[] {
  return Array.isArray(value) ? (value as HistoryEntry[]).filter((item) => item && typeof item === 'object' && typeof item.at === 'number') : [];
}

export function bundleExpiry(kind: string, facts: StoredFacts, used: Set<string>): string | null {
  const all = [facts.leaf, ...facts.chain].filter((item): item is CertificateFacts => item !== null);
  if (!all.length) return null;
  const earliest = (items: CertificateFacts[]) => items.reduce<string | null>((soonest, item) => (soonest === null || Date.parse(item.validTo) < Date.parse(soonest) ? item.validTo : soonest), null);
  if (kind === 'ca') {
    const inUse = all.filter((item) => used.has(item.fingerprint256));
    if (inUse.length) return earliest(inUse);
    return all.reduce<string | null>((latest, item) => (latest === null || Date.parse(item.validTo) > Date.parse(latest) ? item.validTo : latest), null);
  }
  const path = all.filter((item, index) => index === 0 || !item.selfSigned);
  return earliest(path);
}

export function usedAnchors(bundle: CertificateFacts[], presented: CertificateFacts[][]): Set<string> {
  const used = new Set<string>();
  for (const chain of presented) {
    if (!chain.length) continue;
    const top = chain[chain.length - 1];
    for (const anchor of bundle) {
      if (anchor.fingerprint256 === top.fingerprint256 || (anchor.subjectDn === top.issuerDn && anchor.subjectDn !== '')) used.add(anchor.fingerprint256);
    }
  }
  return used;
}

async function presentedChains(projectId: string, resourceIds: string[]): Promise<CertificateFacts[][]> {
  if (!resourceIds.length) return [];
  const rows = await prisma.certificate.findMany({ where: { projectId, source: 'discovered', resourceId: { in: resourceIds } }, select: { facts: true } });
  return rows
    .map((row) => readFacts(row.facts))
    .filter((facts) => facts.leaf)
    .map((facts) => [facts.leaf as CertificateFacts, ...facts.chain]);
}

export async function expiryOf(projectId: string, kind: string, facts: StoredFacts, usage: string[]): Promise<Date | null> {
  const used = kind === 'ca' ? usedAnchors([facts.leaf, ...facts.chain].filter((item): item is CertificateFacts => item !== null), await presentedChains(projectId, usage)) : new Set<string>();
  const at = bundleExpiry(kind, facts, used);
  return at ? new Date(at) : null;
}

export async function listCertificates(projectId: string, now = Date.now()): Promise<CertificateRow[]> {
  const [rows, resources] = await Promise.all([
    prisma.certificate.findMany({ where: { projectId, source: { in: ['discovered', 'uploaded'] } }, orderBy: [{ notAfter: 'asc' }, { name: 'asc' }] }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true } }),
  ]);
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return rows.map((row) => {
    const facts = readFacts(row.facts);
    const usage = row.source === 'discovered' && row.resourceId ? [row.resourceId] : usageOf(row.usage);
    const notAfter = row.notAfter?.getTime() ?? null;
    return {
      id: row.id,
      source: row.source === 'uploaded' ? 'uploaded' : 'discovered',
      kind: row.kind,
      name: row.name,
      resourceId: row.resourceId,
      resourceName: row.resourceId ? names.get(row.resourceId) ?? null : null,
      address: row.address,
      role: row.role,
      leaf: facts.leaf,
      chain: facts.chain,
      warnings: facts.warnings ?? [],
      hasKey: row.hasKey,
      usage: usage.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) as string })),
      lastCheck: row.lastCheck && typeof row.lastCheck === 'object' ? (row.lastCheck as unknown as CertificateCheck) : null,
      checkedAt: row.checkedAt?.getTime() ?? null,
      notAfter,
      daysLeft: notAfter === null ? null : Math.floor((notAfter - now) / DAY_MS),
      alert: readAlert(row.alerts),
      history: historyOf(row.history),
      updatedAt: row.updatedAt.getTime(),
    } satisfies CertificateRow;
  });
}

export async function findCertificate(projectId: string, id: string) {
  return prisma.certificate.findFirst({ where: { id, projectId } });
}

export async function projectResourceIds(projectId: string, ids: string[]): Promise<string[] | null> {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id))];
  if (!unique.length) return [];
  const found = await prisma.resource.findMany({ where: { projectId, id: { in: unique } }, select: { id: true } });
  return found.length === unique.length ? unique : null;
}

function entry(event: string, by: string | null, facts: StoredFacts | null, now: number): HistoryEntry {
  return { at: now, event, by, fingerprint: facts?.leaf?.fingerprint256 ?? null, notAfter: facts?.leaf?.validTo ?? null };
}

export async function saveUpload(projectId: string, input: UploadInput, usage: string[], by: string | null, id: string | null, now = Date.now()): Promise<{ id: string; warnings: string[] } | { error: string }> {
  const parsed = readUpload(input);
  if ('error' in parsed) return parsed;
  const previous = id ? await findCertificate(projectId, id) : null;
  if (id && (!previous || previous.source !== 'uploaded')) return { error: 'certs.error.missing' };
  const facts: StoredFacts = { leaf: parsed.leaf, chain: parsed.chain, warnings: parsed.warnings };
  const material: StoredMaterial = parsed.key ? { pem: parsed.pem, key: parsed.key } : { pem: parsed.pem };
  const notAfter = await expiryOf(projectId, input.kind, facts, usage);
  const data = {
    name: input.name.trim(),
    kind: input.kind,
    fingerprint: parsed.leaf.fingerprint256,
    facts: facts as unknown as Prisma.InputJsonValue,
    material: encryptJson(material),
    hasKey: parsed.key !== null,
    usage: usage as Prisma.InputJsonValue,
    notAfter,
  };
  if (previous) {
    const history = [entry('replaced', by, readFacts(previous.facts), now), ...historyOf(previous.history)].slice(0, 20);
    await prisma.certificate.update({ where: { id: previous.id }, data: { ...data, history: history as unknown as Prisma.InputJsonValue } });
    return { id: previous.id, warnings: parsed.warnings };
  }
  const created = await prisma.certificate.create({
    data: { ...data, projectId, key: `uploaded:${parsed.leaf.fingerprint256}:${now}`, source: 'uploaded', createdBy: by, history: [entry('uploaded', by, facts, now)] as unknown as Prisma.InputJsonValue },
  });
  return { id: created.id, warnings: parsed.warnings };
}

export async function setUsage(projectId: string, id: string, usage: string[]): Promise<boolean> {
  const row = await findCertificate(projectId, id);
  if (!row || row.source !== 'uploaded') return false;
  const notAfter = await expiryOf(projectId, row.kind, readFacts(row.facts), usage);
  await prisma.certificate.update({ where: { id }, data: { usage: usage as Prisma.InputJsonValue, notAfter } });
  return true;
}

export async function removeUpload(projectId: string, id: string): Promise<{ name: string; usage: string[] } | null> {
  const row = await findCertificate(projectId, id);
  if (!row || row.source !== 'uploaded') return null;
  await prisma.certificate.delete({ where: { id } });
  return { name: row.name, usage: usageOf(row.usage) };
}

export async function publicPem(projectId: string, id: string): Promise<{ name: string; pem: string } | null> {
  const row = await findCertificate(projectId, id);
  if (!row) return null;
  if (row.source === 'uploaded') {
    const material = decryptJson<StoredMaterial>(row.material);
    if (!material?.pem) return null;
    return { name: row.name, pem: certificateBlocks(material.pem).join('\n') + '\n' };
  }
  const pems = readFacts(row.facts).pems ?? [];
  return pems.length ? { name: row.name, pem: pems.map((pem) => pem.trim()).join('\n') + '\n' } : null;
}

export async function checkKey(projectId: string, id: string, keyText: string, passphrase: string): Promise<{ matches: boolean } | { error: string }> {
  const row = await findCertificate(projectId, id);
  if (!row) return { error: 'certs.error.missing' };
  const pem = row.source === 'uploaded' ? decryptJson<StoredMaterial>(row.material)?.pem ?? '' : (readFacts(row.facts).pems ?? [])[0] ?? '';
  const certificates = parseCertificates(pem);
  if (!certificates.length) return { error: 'certs.error.noCertificate' };
  if (keyText.length > MAX_PEM_BYTES) return { error: 'certs.error.tooLarge' };
  const block = keyBlock(keyText);
  if (!block) return { error: 'certs.error.keyFormat' };
  const read = readPrivateKey(block, passphrase || undefined);
  if ('error' in read) return read;
  const leaf = certificates[leafIndex(certificates)];
  return { matches: keyMatches(leaf, read.key) };
}

export async function setAlert(projectId: string, id: string, alert: ExpiryAlert | null): Promise<{ resourceId: string | null; address: string | null; name: string } | null> {
  const row = await findCertificate(projectId, id);
  if (!row) return null;
  await prisma.certificate.update({ where: { id }, data: { alerts: alert === null ? Prisma.DbNull : (alert as unknown as Prisma.InputJsonValue) } });
  return { resourceId: row.resourceId, address: row.address, name: row.name };
}

export interface UploadedExpiry {
  id: string;
  name: string;
  kind: string;
  fingerprint: string | null;
  subject: string | null;
  issuer: string | null;
  validTo: string | null;
  usage: string[];
  alert: ExpiryAlert | null;
}

export async function uploadedExpiries(projectId: string): Promise<UploadedExpiry[]> {
  const rows = await prisma.certificate.findMany({ where: { projectId, source: 'uploaded' } });
  return rows.map((row) => {
    const facts = readFacts(row.facts);
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      fingerprint: row.fingerprint,
      subject: facts.leaf?.subject ?? null,
      issuer: facts.leaf?.issuer ?? null,
      validTo: row.notAfter?.toISOString() ?? null,
      usage: usageOf(row.usage),
      alert: readAlert(row.alerts),
    };
  });
}

export async function refreshUploadedExpiry(projectId: string): Promise<void> {
  const rows = await prisma.certificate.findMany({ where: { projectId, source: 'uploaded', kind: 'ca' } });
  for (const row of rows) {
    const notAfter = await expiryOf(projectId, row.kind, readFacts(row.facts), usageOf(row.usage));
    if ((notAfter?.getTime() ?? null) !== (row.notAfter?.getTime() ?? null)) await prisma.certificate.update({ where: { id: row.id }, data: { notAfter } });
  }
}

export function managedKey(resourceId: string, name: string): string {
  return `cert-manager:${resourceId}:${name}`;
}

export async function recordRenewal(projectId: string, resourceId: string, request: RenewalRequest): Promise<void> {
  const key = managedKey(resourceId, request.name);
  const renewal = request as unknown as Prisma.InputJsonValue;
  await prisma.certificate.upsert({
    where: { projectId_key: { projectId, key } },
    create: { projectId, key, source: 'cert-manager', kind: 'server', name: request.name, resourceId, renewal, notAfter: request.previousNotAfter ? new Date(request.previousNotAfter) : null },
    update: { renewal },
  });
}

export async function renewalsOf(resourceId: string): Promise<Map<string, RenewalRequest>> {
  const rows = await prisma.certificate.findMany({ where: { resourceId, source: 'cert-manager' }, select: { name: true, renewal: true } });
  const out = new Map<string, RenewalRequest>();
  for (const row of rows) {
    const request = readRenewal(row.renewal);
    if (request) out.set(row.name, request);
  }
  return out;
}

export async function renewalViews(resourceId: string, managed: ManagedCertificate[], now = Date.now()): Promise<Record<string, { state: RenewalState; message: string | null; requestedAt: number; by: string }>> {
  const requests = await renewalsOf(resourceId);
  return Object.fromEntries(
    [...requests].map(([name, request]) => {
      const current = managed.find((item) => item.name === name) ?? null;
      return [name, { ...renewalState(request, current ? statusOf(current) : null, now), requestedAt: request.requestedAt, by: request.by }];
    }),
  );
}

export type { RenewalState };
