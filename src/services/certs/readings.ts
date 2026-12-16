import type { Prisma } from '@prisma/client';
import type { CertificateCheck, CertificateFacts, ExpiryAlert } from '@/core/certs/types';
import { readAlert } from '@/core/certs/types';
import { decryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';

export interface DiscoveredFacts {
  leaf: CertificateFacts | null;
  chain: CertificateFacts[];
  pems: string[];
}

export interface Attempted {
  check: CertificateCheck;
  facts: DiscoveredFacts | null;
}

export interface UploadedMaterial {
  trust: string[];
  client: { cert: string; key: string } | null;
}

export interface StoredMaterial {
  pem: string;
  key?: string;
}

const HISTORY_LIMIT = 12;

export function discoveredKey(resourceId: string, address: string): string {
  return `discovered:${resourceId}:${address}`;
}

function usageIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export async function uploadedMaterial(projectId: string, resourceId: string, clusterId: string | null = null): Promise<UploadedMaterial> {
  const rows = await prisma.certificate.findMany({ where: { projectId, source: 'uploaded' }, select: { kind: true, usage: true, material: true } });
  const out: UploadedMaterial = { trust: [], client: null };
  for (const row of rows) {
    const usage = usageIds(row.usage);
    if (!usage.includes(resourceId) && !(clusterId && usage.includes(clusterId))) continue;
    const material = decryptJson<StoredMaterial>(row.material);
    if (!material?.pem) continue;
    if (row.kind === 'ca' || row.kind === 'chain') out.trust.push(material.pem);
    else if (row.kind === 'client' && material.key && !out.client) out.client = { cert: material.pem, key: material.key };
  }
  return out;
}

export async function storedChecks(resourceId: string): Promise<CertificateCheck[]> {
  const rows = await prisma.certificate.findMany({ where: { resourceId, source: 'discovered' }, select: { lastCheck: true, alerts: true } });
  return rows
    .filter((row) => row.lastCheck && typeof row.lastCheck === 'object')
    .map((row) => ({ ...(row.lastCheck as unknown as CertificateCheck), alert: readAlert(row.alerts) }));
}

export async function persistReadings(resource: { id: string; projectId: string }, results: Attempted[], now = Date.now()): Promise<Map<string, ExpiryAlert | null>> {
  const existing = await prisma.certificate.findMany({ where: { resourceId: resource.id, source: 'discovered' } });
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const alerts = new Map<string, ExpiryAlert | null>();
  const keep = new Set<string>();
  for (const { check, facts } of results) {
    const key = discoveredKey(resource.id, check.address);
    keep.add(key);
    const previous = byKey.get(key);
    alerts.set(check.address, readAlert(previous?.alerts));
    const { alert: _alert, ...stored } = check;
    void _alert;
    const lastCheck = stored as unknown as Prisma.InputJsonValue;
    const known = facts?.leaf ? facts : null;
    let history = Array.isArray(previous?.history) ? (previous.history as Prisma.JsonArray) : [];
    if (known && previous?.fingerprint && previous.fingerprint !== known.leaf?.fingerprint256) {
      history = [{ at: now, event: 'replaced', fingerprint: previous.fingerprint, notAfter: previous.notAfter?.toISOString() ?? null }, ...history].slice(0, HISTORY_LIMIT) as Prisma.JsonArray;
    }
    const data = {
      name: check.address,
      address: check.address,
      role: check.role,
      lastCheck,
      checkedAt: new Date(check.checkedAt),
      history,
      ...(known?.leaf
        ? { fingerprint: known.leaf.fingerprint256, facts: known as unknown as Prisma.InputJsonValue, notAfter: new Date(known.leaf.validTo) }
        : {}),
    };
    if (previous) await prisma.certificate.update({ where: { id: previous.id }, data });
    else await prisma.certificate.create({ data: { ...data, projectId: resource.projectId, key, source: 'discovered', kind: 'server', resourceId: resource.id } });
  }
  const stale = existing.filter((row) => !keep.has(row.key)).map((row) => row.id);
  if (stale.length) await prisma.certificate.deleteMany({ where: { id: { in: stale } } });
  return alerts;
}
