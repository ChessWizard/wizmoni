import type { SecurityKind } from '@/core/security/inventory';
import { bearerOf, credsJwt, jwtClaims } from '@/core/security/inventory';
import { decryptJson, decryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { isPem, pemFacts } from './certs';

export interface InventoryItem {
  key: string;
  kind: SecurityKind;
  name: string;
  account: string;
  resourceId: string | null;
  credentialId: string | null;
  detail: Record<string, unknown>;
  expiresAt: number | null;
}

interface ServiceAccountKeyFile {
  client_email?: string;
  private_key_id?: string;
  project_id?: string;
}

const TOKEN_FIELDS = ['token', 'monitorToken', 'kubeToken', 'creds'] as const;

function certItems(owner: { kind: 'resource' | 'credential'; id: string; name: string }, value: unknown, path: string): InventoryItem[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => certItems(owner, item, `${path}[${index}]`));
  if (!value || typeof value !== 'object') return [];
  const out: InventoryItem[] = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const field = path ? `${path}.${key}` : key;
    if ((key === 'cert' || key === 'ca') && isPem(item)) {
      const facts = pemFacts(item);
      if (!facts) continue;
      const kind: SecurityKind = key === 'cert' ? 'client-cert' : 'ca-cert';
      out.push({
        key: `${kind}:${owner.kind}:${owner.id}:${field}`,
        kind,
        name: `${owner.name} › ${field}`,
        account: owner.name,
        resourceId: owner.kind === 'resource' ? owner.id : null,
        credentialId: owner.kind === 'credential' ? owner.id : null,
        detail: { field, subject: facts.subject, issuer: facts.issuer, validFrom: facts.validFrom, fingerprint: facts.fingerprint, certificates: facts.count },
        expiresAt: facts.validTo,
      });
    } else if (item && typeof item === 'object') {
      out.push(...certItems(owner, item, field));
    }
  }
  return out;
}

function tokenItem(owner: { kind: 'resource' | 'credential'; id: string; name: string }, field: string, raw: string): InventoryItem | null {
  const jwt = field === 'creds' ? credsJwt(raw) : bearerOf(raw);
  if (!jwt) return null;
  const claims = jwtClaims(jwt);
  if (!claims) return null;
  return {
    key: `token:${owner.kind}:${owner.id}:${field}`,
    kind: 'token',
    name: `${owner.name} › ${field}`,
    account: owner.name,
    resourceId: owner.kind === 'resource' ? owner.id : null,
    credentialId: owner.kind === 'credential' ? owner.id : null,
    detail: { field, subject: claims.sub ?? claims.name ?? '', issuer: claims.iss ?? '', issuedAt: claims.iat ? claims.iat * 1000 : null, changedAt: claims.iat ? claims.iat * 1000 : null },
    expiresAt: claims.exp ? claims.exp * 1000 : null,
  };
}

export async function localInventory(projectId: string): Promise<InventoryItem[]> {
  const [credentials, resources, targets, tokens] = await Promise.all([
    prisma.credential.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    prisma.resource.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, config: true, secret: true, createdAt: true, secretChangedAt: true } }),
    prisma.backupTarget.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, secret: true, createdAt: true } }),
    prisma.ingestToken.findMany({ where: { projectId, revokedAt: null }, orderBy: { createdAt: 'asc' } }),
  ]);
  const items: InventoryItem[] = [];
  for (const credential of credentials) {
    const owner = { kind: 'credential' as const, id: credential.id, name: credential.name };
    const changedAt = (credential.secretChangedAt ?? credential.createdAt).getTime();
    const meta = (credential.meta ?? {}) as Record<string, unknown>;
    if (credential.kind === 'gcp-service-account') {
      const key = decryptJson<ServiceAccountKeyFile>(credential.secret);
      items.push({
        key: `sa-key:${credential.id}`,
        kind: 'sa-key',
        name: credential.name,
        account: key?.client_email ?? String(meta.label ?? ''),
        resourceId: null,
        credentialId: credential.id,
        detail: { email: key?.client_email ?? '', keyId: key?.private_key_id ?? '', project: key?.project_id ?? meta.project ?? null, source: 'stored', changedAt },
        expiresAt: null,
      });
    } else if (credential.kind === 'gcp-adc') {
      items.push({ key: `user-credential:${credential.id}`, kind: 'user-credential', name: credential.name, account: String(meta.label ?? ''), resourceId: null, credentialId: credential.id, detail: { quotaProject: meta.quotaProject ?? null, changedAt }, expiresAt: null });
    } else if (credential.kind === 'docker-engine' || credential.kind === 'kubernetes-cluster') {
      items.push(...certItems(owner, meta, ''));
      const secret = decryptSecret(credential.secret);
      if (secret) {
        const token = credential.kind === 'kubernetes-cluster' ? tokenItem(owner, 'token', secret) : null;
        if (token) items.push(token);
        items.push({ key: `secret-age:credential:${credential.id}`, kind: 'secret-age', name: credential.name, account: credential.kind, resourceId: null, credentialId: credential.id, detail: { fields: [credential.kind === 'docker-engine' ? 'key' : 'token'], changedAt }, expiresAt: null });
      }
    }
  }
  for (const resource of resources) {
    const owner = { kind: 'resource' as const, id: resource.id, name: resource.name };
    items.push(...certItems(owner, resource.config, ''));
    const secret = decryptJson<Record<string, string>>(resource.secret) ?? {};
    for (const field of TOKEN_FIELDS) {
      const value = secret[field];
      if (!value) continue;
      const token = tokenItem(owner, field, value);
      if (token) items.push(token);
    }
    const fields = Object.keys(secret).filter((field) => secret[field]);
    if (fields.length) {
      items.push({ key: `secret-age:resource:${resource.id}`, kind: 'secret-age', name: resource.name, account: resource.kind, resourceId: resource.id, credentialId: null, detail: { fields, changedAt: (resource.secretChangedAt ?? resource.createdAt).getTime() }, expiresAt: null });
    }
  }
  for (const target of targets) {
    if (!target.secret) continue;
    items.push({ key: `secret-age:backup:${target.id}`, kind: 'secret-age', name: target.name, account: target.kind, resourceId: null, credentialId: null, detail: { fields: ['backupTarget'], changedAt: target.createdAt.getTime() }, expiresAt: null });
  }
  for (const token of tokens) {
    items.push({
      key: `ingest-token:${token.id}`,
      kind: 'ingest-token',
      name: `${token.name} (${token.prefix}…)`,
      account: token.scopes.join(', '),
      resourceId: null,
      credentialId: null,
      detail: { tokenId: token.id, prefix: token.prefix, scopes: token.scopes, lastUsedAt: token.lastUsedAt?.getTime() ?? null, changedAt: token.createdAt.getTime() },
      expiresAt: token.expiresAt?.getTime() ?? null,
    });
  }
  return items;
}
