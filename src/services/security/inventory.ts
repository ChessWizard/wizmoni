import { sshKeyFacts, tokenFacts, weakSshKey } from '@/core/certs/keys';
import type { CertificateFacts } from '@/core/certs/types';
import type { SecurityKind } from '@/core/security/inventory';
import { decryptJson, decryptSecret } from '@/services/auth/crypto';
import { readFacts } from '@/services/certs/store';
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

interface CloudSignIn {
  accessKeyId?: string | null;
  clientId?: string | null;
  certificate?: string | null;
}

const TOKEN_FIELDS = ['token', 'monitorToken', 'kubeToken', 'creds'] as const;

const PROVIDER_TOKEN_KINDS = new Set(['github', 'gitlab', 'argocd']);

function certItems(owner: { kind: 'resource' | 'credential'; id: string; name: string }, value: unknown, path: string, presented: CertificateFacts[][] = []): InventoryItem[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => certItems(owner, item, `${path}[${index}]`, presented));
  if (!value || typeof value !== 'object') return [];
  const out: InventoryItem[] = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const field = path ? `${path}.${key}` : key;
    if ((key === 'cert' || key === 'ca') && isPem(item)) {
      const facts = pemFacts(item, key === 'cert' ? 'cert' : 'ca', presented);
      if (!facts) continue;
      const kind: SecurityKind = key === 'cert' ? 'client-cert' : 'ca-cert';
      out.push({
        key: `${kind}:${owner.kind}:${owner.id}:${field}`,
        kind,
        name: `${owner.name} › ${field}`,
        account: owner.name,
        resourceId: owner.kind === 'resource' ? owner.id : null,
        credentialId: owner.kind === 'credential' ? owner.id : null,
        detail: { field, subject: facts.subject, issuer: facts.issuer, validFrom: facts.validFrom, fingerprint: facts.fingerprint, fingerprints: facts.fingerprints, certificates: facts.count, basis: facts.basis },
        expiresAt: facts.validTo,
      });
    } else if (item && typeof item === 'object') {
      out.push(...certItems(owner, item, field, presented));
    }
  }
  return out;
}

function tokenItem(owner: { kind: 'resource' | 'credential'; id: string; name: string }, field: string, raw: string): InventoryItem | null {
  const facts = tokenFacts(raw, field);
  if (facts.format === 'opaque') return null;
  return {
    key: `token:${owner.kind}:${owner.id}:${field}`,
    kind: 'token',
    name: `${owner.name} › ${field}`,
    account: owner.name,
    resourceId: owner.kind === 'resource' ? owner.id : null,
    credentialId: owner.kind === 'credential' ? owner.id : null,
    detail: {
      field,
      format: facts.format,
      subject: facts.subject ?? '',
      issuer: facts.issuer ?? '',
      audience: facts.audience,
      permissions: facts.permissions,
      notBefore: facts.notBefore,
      issuedAt: facts.issuedAt,
      changedAt: facts.issuedAt,
      note: facts.note,
    },
    expiresAt: facts.expiresAt,
  };
}

function sshDetail(secret: string | null): Record<string, unknown> {
  const value = decryptJson<{ privateKey?: unknown }>(secret);
  if (!value || typeof value.privateKey !== 'string' || !value.privateKey.trim()) return {};
  const facts = sshKeyFacts(value.privateKey);
  return { ssh: { format: facts.format, keyType: facts.keyType, bits: facts.bits, encrypted: facts.encrypted, weak: weakSshKey(facts.keyType, facts.bits), note: facts.note } };
}

async function presentedByResource(projectId: string): Promise<Map<string, CertificateFacts[][]>> {
  const rows = await prisma.certificate.findMany({ where: { projectId, source: 'discovered' }, select: { resourceId: true, facts: true } });
  const out = new Map<string, CertificateFacts[][]>();
  for (const row of rows) {
    if (!row.resourceId) continue;
    const facts = readFacts(row.facts);
    if (!facts.leaf) continue;
    out.set(row.resourceId, [...(out.get(row.resourceId) ?? []), [facts.leaf, ...facts.chain]]);
  }
  return out;
}

export async function localInventory(projectId: string): Promise<InventoryItem[]> {
  const [credentials, resources, targets, tokens, presented, entries, envTokens, servers] = await Promise.all([
    prisma.credential.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    prisma.resource.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, config: true, secret: true, createdAt: true, secretChangedAt: true } }),
    prisma.backupTarget.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, secret: true, createdAt: true } }),
    prisma.ingestToken.findMany({ where: { projectId, revokedAt: null }, orderBy: { createdAt: 'asc' } }),
    presentedByResource(projectId),
    prisma.envEntry.findMany({ where: { projectId, kind: 'secret', version: { gt: 0 } }, orderBy: { key: 'asc' }, include: { environment: { select: { key: true, name: true } } } }),
    prisma.envToken.findMany({ where: { projectId, revokedAt: null }, orderBy: { createdAt: 'asc' }, include: { environment: { select: { key: true, name: true } } } }),
    prisma.installationServer.findMany({ where: { installation: { projectId }, tokenHash: { not: null } }, orderBy: { position: 'asc' }, include: { installation: { select: { customer: true } }, remote: { select: { id: true, lastSeenAt: true, createdAt: true, endedAt: true } } } }),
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
    } else if (credential.kind === 'aws-access-key' || credential.kind === 'azure-service-principal') {
      const { accessKeyId, clientId, certificate } = { ...(meta.aws as CloudSignIn | undefined), ...(meta.azure as CloudSignIn | undefined) };
      if (certificate) items.push(...certItems(owner, { azure: { cert: certificate } }, ''));
      if (decryptSecret(credential.secret)) items.push({ key: `secret-age:credential:${credential.id}`, kind: 'secret-age', name: credential.name, account: accessKeyId ?? clientId ?? credential.kind, resourceId: null, credentialId: credential.id, detail: { fields: [accessKeyId ? 'secretAccessKey' : certificate ? 'key' : 'clientSecret'], changedAt }, expiresAt: null });
    } else if (PROVIDER_TOKEN_KINDS.has(credential.kind)) {
      const expires = typeof meta.expiresAt === 'string' ? Date.parse(meta.expiresAt) : Number.NaN;
      items.push({
        key: `token:credential:${credential.id}:token`,
        kind: 'token',
        name: `${credential.name} › token`,
        account: String(meta.login ?? meta.username ?? meta.label ?? credential.kind),
        resourceId: null,
        credentialId: credential.id,
        detail: { field: 'token', format: 'provider', provider: credential.kind, changedAt },
        expiresAt: Number.isFinite(expires) ? expires : null,
      });
    }
  }
  for (const resource of resources) {
    const owner = { kind: 'resource' as const, id: resource.id, name: resource.name };
    items.push(...certItems(owner, resource.config, '', presented.get(resource.id) ?? []));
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
    items.push({ key: `secret-age:backup:${target.id}`, kind: 'secret-age', name: target.name, account: target.kind, resourceId: null, credentialId: null, detail: { fields: ['backupTarget'], changedAt: target.createdAt.getTime(), ...(target.kind === 'sftp' ? sshDetail(target.secret) : {}) }, expiresAt: null });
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
  for (const entry of entries) {
    items.push({
      key: `secret-age:environment:${entry.id}`,
      kind: 'secret-age',
      name: `${entry.environment.name} › ${entry.key}`,
      account: entry.environment.name,
      resourceId: null,
      credentialId: null,
      detail: { fields: [entry.key], environment: entry.environment.key, limitDays: entry.rotateDays, changedAt: entry.changedAt.getTime() },
      expiresAt: entry.expiresAt?.getTime() ?? null,
    });
  }
  for (const token of envTokens) {
    items.push({
      key: `token:environment:${token.id}`,
      kind: 'token',
      name: `${token.name} (${token.prefix}…)`,
      account: token.environment.name,
      resourceId: null,
      credentialId: null,
      detail: { field: 'token', format: 'provider', provider: 'wizmoni', environment: token.environment.key, lastUsedAt: token.lastUsedAt?.getTime() ?? null, changedAt: token.createdAt.getTime() },
      expiresAt: token.expiresAt?.getTime() ?? null,
    });
  }
  for (const server of servers) {
    items.push({
      key: `token:onprem:${server.id}`,
      kind: 'token',
      name: `${server.name} (${server.prefix ?? ''}…)`,
      account: server.installation.customer,
      resourceId: null,
      credentialId: null,
      detail: { field: 'token', format: 'onprem', lastUsedAt: server.lastSeenAt?.getTime() ?? null, changedAt: (server.connectedAt ?? server.createdAt).getTime() },
      expiresAt: null,
    });
    if (!server.remote || server.remote.endedAt) continue;
    items.push({
      key: `token:remote:${server.remote.id}`,
      kind: 'token',
      name: server.name,
      account: server.installation.customer,
      resourceId: null,
      credentialId: null,
      detail: { field: 'key', format: 'remote', lastUsedAt: server.remote.lastSeenAt?.getTime() ?? null, changedAt: server.remote.createdAt.getTime() },
      expiresAt: null,
    });
  }
  return items;
}
