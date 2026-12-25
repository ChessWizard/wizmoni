import { createHash } from 'node:crypto';
import { mergeAttempts, problemsOf, statusOf } from '@/core/certs/problems';
import type { CertificateTarget } from '@/core/certs/targets';
import { addressOf, certificateTargets, identityOf } from '@/core/certs/targets';
import type { CertificateCheck, CheckFailureStage } from '@/core/certs/types';
import { daysLeft, isGoogleManaged, needsConfirmation, outcomeSignature } from '@/core/certs/types';
import { accessGap, classifyFailure } from '@/core/insights/reach';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource, rawSecretOf } from '@/services/resources/repo';
import { inProject } from '@/services/remote/context';
import type { PeerReading } from './probe';
import { probe } from './probe';
import type { Attempted, UploadedMaterial } from './readings';
import { persistReadings, storedChecks, uploadedMaterial } from './readings';
import { factsOf, pemOf } from './x509';

/**
 * Certificate checks: a TLS handshake with each TLS address of a resource, about once an hour.
 * The handshake never sends anything after it; wizmoni reads the certificate the server
 * presents, whether it verifies against the trust the resource was given, the protocol and
 * the cipher, and closes. Readings stay in memory: they are cheap to take again after a restart.
 */
const CHECK_EVERY_MS = 60 * 60_000;
const TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 5_000;
const SHARED_FOR_MS = 10 * 60_000;

export interface CheckMaterial extends UploadedMaterial {
  secret: Record<string, unknown>;
}

export interface CheckOptions {
  retryDelayMs?: number;
  timeoutMs?: number;
  natsInfoWaitMs?: number;
  closeWaitMs?: number;
  force?: boolean;
}

interface Cached {
  at: number;
  checks: CertificateCheck[];
  refreshing: Promise<CertificateCheck[]> | null;
}

const store = globalThis as typeof globalThis & { __wizmoniCerts?: Map<string, Cached>; __wizmoniCertProbes?: Map<string, { at: number; result: Promise<Attempted | null> }> };
const cache: Map<string, Cached> = store.__wizmoniCerts ?? new Map();
store.__wizmoniCerts = cache;
const shared: Map<string, { at: number; result: Promise<Attempted | null> }> = store.__wizmoniCertProbes ?? new Map();
store.__wizmoniCertProbes = shared;

function base(target: CertificateTarget, trusted: boolean, now: number): CertificateCheck {
  const identity = identityOf(target);
  return {
    address: addressOf(target),
    role: target.role,
    checkedAt: now,
    ok: false,
    status: 'unreachable',
    error: null,
    failure: null,
    problems: [],
    identity: identity.name,
    sni: identity.sni,
    verify: target.verify,
    trust: trusted ? 'configured' : 'system',
    attempts: 1,
    confirmed: false,
    streak: 0,
    recovered: null,
    subject: null,
    altNames: [],
    issuer: null,
    validFrom: null,
    validTo: null,
    daysLeft: null,
    serial: null,
    fingerprint256: null,
    keyType: null,
    keyBits: null,
    signatureAlgorithm: null,
    protocol: null,
    cipher: null,
    authorized: null,
    authorizationError: null,
    selfSigned: false,
    chain: [],
    ocsp: null,
    managedBy: isGoogleManaged(target.host) ? 'google' : null,
  };
}

function unreachable(target: CertificateTarget, trusted: boolean, stage: CheckFailureStage, code: string | null, message: string, now: number): CertificateCheck {
  return { ...base(target, trusted, now), error: message, failure: { stage, code } };
}

function readingOf(target: CertificateTarget, trusted: boolean, peer: PeerReading, now: number): Attempted {
  const leaf = factsOf(peer.leaf);
  const chain = peer.chain.map((item) => factsOf(item));
  const problems = problemsOf(
    {
      validFrom: leaf.validFrom,
      validTo: leaf.validTo,
      verify: target.verify,
      authorizationError: peer.authorizationError,
      identityError: peer.identityError,
      keyType: leaf.keyType,
      keyBits: leaf.keyBits,
      signatureAlgorithm: leaf.signatureAlgorithm,
      chainSignatures: chain.map((link) => ({ subject: link.subject, algorithm: link.signatureAlgorithm, selfSigned: link.selfSigned })),
      protocol: peer.protocol,
      ocsp: peer.ocsp,
    },
    now,
  );
  const check: CertificateCheck = {
    ...base(target, trusted, now),
    ok: true,
    status: statusOf(problems),
    error: peer.clientCertNote,
    problems,
    subject: leaf.subject || null,
    altNames: [...leaf.dnsNames, ...leaf.ipAddresses],
    issuer: leaf.issuer || null,
    validFrom: leaf.validFrom,
    validTo: leaf.validTo,
    daysLeft: daysLeft(leaf.validTo, now),
    serial: leaf.serial,
    fingerprint256: leaf.fingerprint256,
    keyType: leaf.keyType,
    keyBits: leaf.keyBits,
    signatureAlgorithm: leaf.signatureAlgorithm,
    protocol: peer.protocol,
    cipher: peer.cipher,
    authorized: target.verify ? peer.authorized && !peer.identityError : null,
    authorizationError: target.verify ? peer.authorizationError ?? (peer.identityError ? `ERR_TLS_CERT_ALTNAME_INVALID: ${peer.identityError}` : null) : null,
    selfSigned: leaf.selfSigned,
    chain: chain.map((link) => ({ subject: link.subject, issuer: link.issuer, validTo: link.validTo, fingerprint256: link.fingerprint256, selfSigned: link.selfSigned })),
    ocsp: peer.ocsp?.status ?? null,
  };
  return { check, facts: { leaf, chain, pems: [pemOf(peer.leaf.raw), ...peer.chain.map((item) => pemOf(item.raw))] } };
}

function materialFor(target: CertificateTarget, material: CheckMaterial): { ca: string[]; cert?: string; key?: string } {
  const ca = [target.tls.ca, ...material.trust].filter((pem) => typeof pem === 'string' && pem.trim().length > 0);
  const ownKey = material.secret[target.keyField];
  if (target.tls.cert) return { ca, cert: target.tls.cert, key: typeof ownKey === 'string' && ownKey ? ownKey : undefined };
  if (material.client) return { ca, cert: material.client.cert, key: material.client.key };
  return { ca };
}

async function attempt(target: CertificateTarget, material: CheckMaterial, options: CheckOptions, infoWaitMs: number): Promise<Attempted | null> {
  const identity = identityOf(target);
  const tls = materialFor(target, material);
  const trusted = tls.ca.length > 0;
  const result = await probe({
    host: target.host,
    port: target.port,
    protocol: target.protocol,
    identity: identity.name,
    sni: identity.sni,
    ca: tls.ca,
    cert: tls.cert,
    key: tls.key,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    natsInfoWaitMs: infoWaitMs,
    closeWaitMs: options.closeWaitMs,
  });
  const now = Date.now();
  if (result.kind === 'no-tls') return target.required ? { check: unreachable(target, trusted, 'no-tls', null, result.detail, now), facts: null } : null;
  if (result.kind === 'failed') return { check: unreachable(target, trusted, result.stage, result.code, result.message, now), facts: null };
  return readingOf(target, trusted, result.peer, now);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function confirmedAttempt(target: CertificateTarget, material: CheckMaterial, options: CheckOptions): Promise<Attempted | null> {
  const wait = options.natsInfoWaitMs ?? 1_500;
  const first = await attempt(target, material, options, wait);
  if (!first) return null;
  if (first.check.status === 'valid' && !needsConfirmation(first.check.problems)) return first;
  await sleep(options.retryDelayMs ?? RETRY_DELAY_MS);
  const second = await attempt(target, material, options, wait * 3);
  if (!second) return { ...first, check: { ...first.check, confirmed: false } };
  return { check: mergeAttempts(first.check, second.check, outcomeSignature), facts: second.facts ?? first.facts };
}

function sharedKey(target: CertificateTarget, material: CheckMaterial): string {
  const tls = materialFor(target, material);
  const identity = identityOf(target);
  return createHash('sha256')
    .update(JSON.stringify([target.protocol, target.host, target.port, identity.name, target.verify, target.required, tls.ca, tls.cert ?? '', tls.key ? createHash('sha256').update(tls.key).digest('hex') : '']))
    .digest('hex');
}

function withStreak(check: CertificateCheck, before: CertificateCheck | undefined): CertificateCheck {
  const signature = outcomeSignature(check);
  if (signature === 'valid') return { ...check, streak: 0 };
  const prior = before && typeof before.streak === 'number' && outcomeSignature({ status: before.status ?? (before.ok ? 'valid' : 'unreachable'), problems: before.problems ?? [], failure: before.failure ?? null }) === signature ? before.streak : 0;
  return { ...check, streak: prior + 1 };
}

export async function checkTargets(targets: CertificateTarget[], material: CheckMaterial, previous: CertificateCheck[], options: CheckOptions = {}): Promise<Attempted[]> {
  const now = Date.now();
  for (const [key, entry] of shared) if (now - entry.at > SHARED_FOR_MS) shared.delete(key);
  const results = await Promise.all(
    targets.map(async (target) => {
      const key = sharedKey(target, material);
      const reuse = options.force ? undefined : shared.get(key);
      let pending = reuse?.result;
      if (!pending) {
        pending = confirmedAttempt(target, material, options).catch((error: unknown) => ({
          check: unreachable(target, false, 'tls', null, error instanceof Error ? error.message : String(error), Date.now()),
          facts: null,
        }));
        shared.set(key, { at: now, result: pending });
      }
      const outcome = await pending;
      if (!outcome) return null;
      const before = previous.find((item) => item.address === outcome.check.address && item.role === outcome.check.role);
      if (before && accessGap(classifyFailure(outcome.check.error))) return { check: before, facts: null };
      return { ...outcome, check: withStreak(outcome.check, before) };
    }),
  );
  return results.filter((item): item is Attempted => item !== null);
}

/** Check every TLS address of the resource now. */
export async function checkResourceCertificates(resource: ResourceRecord, options: CheckOptions = {}): Promise<CertificateCheck[]> {
  const targets = certificateTargets(resource.kind, resource.config);
  const previous = cache.get(resource.id)?.checks ?? (await storedChecks(resource.id).catch(() => []));
  if (!targets.length) {
    await persistReadings(resource, []).catch(() => undefined);
    return [];
  }
  const secret: Record<string, unknown> = await rawSecretOf(resource.id).catch(() => ({}));
  const uploads = await uploadedMaterial(resource.projectId, resource.id, resource.clusterId ?? null).catch(() => ({ trust: [], client: null }));
  const results = await inProject(resource.projectId, () => checkTargets(targets, { secret, ...uploads }, previous, options));
  const alerts = await persistReadings(resource, results).catch(() => new Map<string, CertificateCheck['alert']>());
  return results.map((result) => ({ ...result.check, alert: alerts.get(result.check.address) ?? previous.find((item) => item.address === result.check.address)?.alert ?? null }));
}

/** Check now and keep the result; at most one check per resource runs at a time. */
export async function refreshCertificates(resourceId: string, options: CheckOptions = {}): Promise<CertificateCheck[]> {
  const cached = cache.get(resourceId) ?? { at: 0, checks: [], refreshing: null };
  cache.set(resourceId, cached);
  if (cached.refreshing) return cached.refreshing;
  cached.refreshing = (async () => {
    const resource = await getResource(resourceId);
    if (!resource) return [];
    const checks = await checkResourceCertificates(resource, options);
    cached.at = Date.now();
    cached.checks = checks;
    return checks;
  })().finally(() => {
    cached.refreshing = null;
  });
  return cached.refreshing;
}

const loading = new Map<string, Promise<void>>();

async function seed(resourceId: string): Promise<void> {
  const pending = loading.get(resourceId) ?? (async () => {
    const stored = await storedChecks(resourceId).catch(() => []);
    if (!cache.has(resourceId)) {
      const at = stored.reduce((latest, check) => Math.max(latest, check.checkedAt ?? 0), 0);
      cache.set(resourceId, { at, checks: stored, refreshing: null });
    }
  })().finally(() => loading.delete(resourceId));
  loading.set(resourceId, pending);
  await pending;
}

/**
 * The latest readings, at once. When they are older than an hour a new check starts in the
 * background and the next collection sees its result; the first call after a start returns
 * nothing while the first check runs.
 */
export async function latestCertificates(resourceId: string): Promise<CertificateCheck[]> {
  if (!cache.has(resourceId)) await seed(resourceId);
  const cached = cache.get(resourceId);
  if (!cached || (!cached.refreshing && Date.now() - cached.at >= CHECK_EVERY_MS)) {
    void refreshCertificates(resourceId).catch(() => undefined);
  }
  return cached?.checks ?? [];
}

export function certificatesCheckedAt(resourceId: string): number | null {
  return cache.get(resourceId)?.at || null;
}

export function forgetCertificates(resourceId: string): void {
  const cached = cache.get(resourceId);
  if (cached) cached.at = 0;
  void refreshCertificates(resourceId, { force: true }).catch(() => undefined);
}

export function applyAlert(resourceId: string, address: string, alert: CertificateCheck['alert']): void {
  const cached = cache.get(resourceId);
  if (!cached) return;
  cached.checks = cached.checks.map((check) => (check.address === address ? { ...check, alert } : check));
}
