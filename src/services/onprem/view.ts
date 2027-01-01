import type { CustomerMail, InstallationServer, Licence, ProductKey, ProductRelease } from '@prisma/client';
import type { InstallAccess, UpgradeMode } from '@/core/onprem/access';
import { accessOf } from '@/core/onprem/access';
import type { Attention } from '@/core/onprem/attention';
import { attentionOf } from '@/core/onprem/attention';
import type { LicenceLimit, LicencePlan, LicenceState } from '@/core/onprem/licence';
import { plansOf } from '@/core/onprem/licence';
import type { MailKind } from '@/core/onprem/mail';
import type { Contact, CustomerLanguage, KeyPurpose, KeyState, RegistrySettings } from '@/core/onprem/model';
import { contactsOf, registryOf } from '@/core/onprem/model';
import type { Channel, Offer, ReleaseContent, ReleaseFacts, ReleaseKind, ReleaseState, ReleaseWarning, SupportState } from '@/core/onprem/release';
import { coversRelease, offerFor, offeredTo, parseManifest, releaseWarnings, supportOf } from '@/core/onprem/release';
import type { ServerFacts } from '@/core/onprem/report';
import { storedFacts, troubled } from '@/core/onprem/report';
import type { ChosenPlace, PlaceSettings } from '@/core/onprem/tool';
import { RELEASE_SCRIPT, chosenPlace } from '@/core/onprem/tool';
import type { StepRecord, UpgradeKind, UpgradeOrigin, UpgradeState } from '@/core/onprem/upgrade';
import { isOpenUpgrade, shownSteps } from '@/core/onprem/upgrade';
import { compareVersions, isNewer } from '@/core/onprem/version';
import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import type { Access } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { SignedInUser } from '@/services/auth/session';
import { projectAccesses } from '@/services/auth/claims';
import { prisma } from '@/services/db/client';
import { mailConfigured } from '@/services/mail/settings';
import { serverAddress } from './address';
import { fingerprintOf } from './crypto';
import type { InstallationWithProduct } from './installations';
import { licencesSignedBy } from './keys';
import type { CoveredMachine } from './licences';
import { entitlementFor, limitsOf, machinesOf, stateNow } from './licences';
import { recipientsOf } from './mails';
import { factsOfRelease, readContent, readNotes, stepNamesOf } from './releases';
import { placeFor, scriptFacts } from './tool';
import type { UpgradeRow } from './upgrades';
import { canGoBack, historyOf } from './upgrades';

const SHORT = 12;

export interface LicenceView {
  id: string;
  serial: string;
  state: LicenceState;
  plan: string;
  planName: string;
  contract: string;
  servers: number | null;
  machines: CoveredMachine[];
  limits: LicenceLimit[];
  features: string[];
  startsAt: number;
  expiresAt: number | null;
  updatesUntil: number | null;
  createdAt: number;
  createdBy: string | null;
  deliveredAt: number | null;
  installedAt: number | null;
  endedAt: number | null;
  reason: string | null;
}

export function licenceView(row: Licence, now = Date.now()): LicenceView {
  return {
    id: row.id,
    serial: row.serial,
    state: stateNow(row, now),
    plan: row.plan,
    planName: row.planName,
    contract: row.contract,
    servers: row.servers,
    machines: machinesOf(row.machines),
    limits: limitsOf(row.limits),
    features: row.features,
    startsAt: row.startsAt.getTime(),
    expiresAt: row.expiresAt?.getTime() ?? null,
    updatesUntil: row.updatesUntil?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
    createdBy: row.createdBy,
    deliveredAt: row.deliveredAt?.getTime() ?? null,
    installedAt: row.installedAt?.getTime() ?? null,
    endedAt: row.endedAt?.getTime() ?? null,
    reason: row.reason,
  };
}

export interface ServerView {
  id: string;
  name: string;
  role: string;
  position: number;
  connected: boolean;
  connectedAt: number | null;
  revokedAt: number | null;
  codeExpiresAt: number | null;
  prefix: string | null;
  version: string | null;
  licence: string | null;
  licenceCurrent: boolean;
  managed: boolean;
  machine: string | null;
  machineBefore: string | null;
  machineAt: number | null;
  lastSeenAt: number | null;
  lastSeenFrom: string | null;
  troubled: number;
  facts: ServerFacts;
}

function serverView(row: InstallationServer, serial: string | null): ServerView {
  const facts = storedFacts(row.facts);
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    position: row.position,
    connected: row.connectedAt !== null,
    connectedAt: row.connectedAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
    codeExpiresAt: row.codeExpiresAt?.getTime() ?? null,
    prefix: row.prefix,
    version: row.version,
    licence: row.licence,
    licenceCurrent: serial !== null && row.licence === serial,
    managed: row.managed,
    machine: row.machine?.slice(0, SHORT) ?? null,
    machineBefore: row.machineBefore?.slice(0, SHORT) ?? null,
    machineAt: row.machineAt?.getTime() ?? null,
    lastSeenAt: row.lastSeenAt?.getTime() ?? null,
    lastSeenFrom: row.lastSeenFrom,
    troubled: troubled(facts.services).length,
    facts,
  };
}

export interface UpgradeView {
  id: string;
  kind: UpgradeKind;
  mode: UpgradeOrigin;
  from: string | null;
  to: string;
  state: UpgradeState;
  startsAt: number | null;
  endsAt: number | null;
  askedAt: number | null;
  approvedBy: string | null;
  approvedAt: number | null;
  note: string;
  error: string | null;
  createdBy: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  servers: { id: string; name: string; state: string; steps: StepRecord[]; error: string | null; startedAt: number | null; endedAt: number | null }[];
}

export function upgradeView(row: UpgradeRow): UpgradeView {
  return {
    id: row.id,
    kind: row.kind as UpgradeKind,
    mode: row.mode as UpgradeOrigin,
    from: row.fromVersion,
    to: row.toVersion,
    state: row.state as UpgradeState,
    startsAt: row.startsAt?.getTime() ?? null,
    endsAt: row.endsAt?.getTime() ?? null,
    askedAt: row.askedAt?.getTime() ?? null,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt?.getTime() ?? null,
    note: row.note,
    error: row.error,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    startedAt: row.startedAt?.getTime() ?? null,
    endedAt: row.endedAt?.getTime() ?? null,
    servers: [...row.servers]
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
      .map((server) => ({ id: server.id, name: server.name, state: server.state, steps: shownSteps((Array.isArray(server.steps) ? server.steps : []) as unknown as StepRecord[], server.state !== 'running' || !isOpenUpgrade(row.state)), error: server.error, startedAt: server.startedAt?.getTime() ?? null, endedAt: server.endedAt?.getTime() ?? null })),
  };
}

export interface ReleaseLine {
  id: string;
  version: string;
  kind: ReleaseKind;
  state: ReleaseState;
  releasedAt: number;
  minFrom: string | null;
  requiredStop: boolean;
  reversible: boolean;
  downtimeMin: number | null;
  deadline: number | null;
  signed: boolean;
  keyId: string | null;
  source: string;
  notes: { en: string; tr: string };
}

type ReleaseColumns = Omit<ProductRelease, 'manifest' | 'signature' | 'content'>;

function releaseLine(row: ReleaseColumns): ReleaseLine {
  return {
    id: row.id,
    version: row.version,
    kind: row.kind as ReleaseKind,
    state: row.state as ReleaseState,
    releasedAt: row.releasedAt.getTime(),
    minFrom: row.minFrom,
    requiredStop: row.requiredStop,
    reversible: row.reversible,
    downtimeMin: row.downtimeMin,
    deadline: row.deadline?.getTime() ?? null,
    signed: row.keyId !== null,
    keyId: row.keyId,
    source: row.source,
    notes: readNotes(row.notes),
  };
}

export interface MailView {
  id: string;
  kind: MailKind;
  subject: string;
  recipients: string[];
  error: string | null;
  sentBy: string | null;
  sentAt: number;
}

function mailView(row: CustomerMail): MailView {
  return { id: row.id, kind: row.kind as MailKind, subject: row.subject, recipients: Array.isArray(row.recipients) ? row.recipients : [], error: row.error, sentBy: row.sentBy, sentAt: row.sentAt.getTime() };
}

export interface InstallationView {
  id: string;
  customer: string;
  contacts: Contact[];
  language: CustomerLanguage;
  access: InstallAccess;
  mode: UpgradeMode;
  channel: Channel;
  autoMail: boolean;
  notes: string;
  version: string | null;
  versionAt: number | null;
  versionFrom: string | null;
  createdAt: number;
  product: { id: string; name: string; slug: string; supportedLines: number; plans: LicencePlan[]; registry: RegistrySettings['kind']; signs: boolean; verifies: boolean; releaseKeys: string[]; place: ChosenPlace };
  place: ChosenPlace;
  ownPlace: boolean;
  support: SupportState;
  offer: Offer;
  attention: Attention[];
  licence: LicenceView | null;
  withdrawnLicence: string | null;
  licences: LicenceView[];
  servers: ServerView[];
  open: UpgradeView | null;
  history: UpgradeView[];
  stepNames: Record<string, Record<string, string>>;
  releases: (ReleaseLine & { covered: boolean; newer: boolean; images: number })[];
  mails: MailView[];
  back: string | null;
}

export interface OnpremView {
  project: { id: string; slug: string; name: string };
  products: { id: string; name: string; lines: number }[];
  installation: InstallationView | null;
  address: string | null;
  mailReady: boolean;
  script: { sha256: string; version: string; size: number } | null;
}

function remoteNeed(link: { confirmedAt: Date | null; awayAt: Date | null; endedAt: Date | null } | null): 'waiting' | 'away' | null {
  if (!link || link.endedAt) return null;
  if (!link.confirmedAt) return 'waiting';
  return link.awayAt ? 'away' : null;
}

const LINES = { manifest: true, signature: true, content: true } as const;

async function installationView(installation: InstallationWithProduct, now: number): Promise<InstallationView> {
  const [servers, licences, upgrades, releases, mails, keys, back] = await Promise.all([
    prisma.installationServer.findMany({ where: { installationId: installation.id }, orderBy: [{ position: 'asc' }, { name: 'asc' }], include: { remote: { select: { confirmedAt: true, awayAt: true, endedAt: true } } } }),
    prisma.licence.findMany({ where: { installationId: installation.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    historyOf(installation.id),
    prisma.productRelease.findMany({ where: { productId: installation.productId }, omit: { manifest: true, signature: true } }),
    prisma.customerMail.findMany({ where: { installationId: installation.id }, orderBy: { sentAt: 'desc' }, take: 30 }),
    prisma.productKey.findMany({ where: { productId: installation.productId, state: 'active' }, select: { purpose: true, publicKey: true }, orderBy: { createdAt: 'asc' } }),
    canGoBack(installation),
  ]);
  const named = await prisma.productRelease.findMany({ where: { productId: installation.productId, version: { in: [...new Set(upgrades.map((upgrade) => upgrade.toVersion))] } }, orderBy: { releasedAt: 'asc' }, select: { content: true } });
  const active = licences.find((licence) => licence.state === 'active') ?? null;
  const facts = releases.map(factsOfRelease);
  const entitlement = entitlementFor(active, now);
  const offer = offerFor(installation.version, installation.channel, entitlement, facts);
  const support = supportOf(installation.version, facts, installation.product.supportedLines);
  const rows = servers.map((server) => serverView(server, active?.serial ?? null));
  const history = upgrades.map(upgradeView);
  const open = history.find((upgrade) => isOpenUpgrade(upgrade.state)) ?? null;
  const last = history.find((upgrade) => !isOpenUpgrade(upgrade.state) && upgrade.state !== 'cancelled' && upgrade.state !== 'missed' && upgrade.state !== 'declined') ?? null;
  const licence = active ? licenceView(active, now) : null;
  const withdrawnLicence = !active && licences[0]?.state === 'withdrawn' ? licences[0].serial : null;
  const attention = attentionOf(
    {
      access: accessOf(installation.access),
      version: installation.version,
      withdrawn: facts.some((release) => release.version === installation.version && release.state === 'withdrawn'),
      support,
      offer,
      licence: licence ? { serial: licence.serial, state: licence.state, startsAt: licence.startsAt, expiresAt: licence.expiresAt, updatesUntil: licence.updatesUntil, servers: licence.servers, machines: licence.machines.map((item) => item.machine) } : null,
      withdrawnLicence,
      servers: servers.map((server, index) => ({ name: server.name, connected: rows[index].connected, lastSeenAt: rows[index].lastSeenAt, version: server.version, licence: server.licence, machine: server.machine, machineChanged: server.machineBefore !== null, troubled: rows[index].troubled, answers: rows[index].facts.answers, remote: remoteNeed(server.remote) })),
      approval: open?.state === 'planned' ? { version: open.to } : null,
      failed: last && (last.state === 'failed' || last.state === 'rolledback') ? { version: last.to, state: last.state } : null,
    },
    now,
  );
  return {
    id: installation.id,
    customer: installation.customer,
    contacts: contactsOf(installation.contacts),
    language: installation.language as CustomerLanguage,
    access: accessOf(installation.access),
    mode: installation.mode as UpgradeMode,
    channel: installation.channel as Channel,
    autoMail: installation.autoMail,
    notes: installation.notes,
    version: installation.version,
    versionAt: installation.versionAt?.getTime() ?? null,
    versionFrom: installation.versionFrom,
    createdAt: installation.createdAt.getTime(),
    product: {
      id: installation.product.id,
      name: installation.product.name,
      slug: installation.product.slug,
      supportedLines: installation.product.supportedLines,
      plans: plansOf(installation.product.plans),
      registry: registryOf(installation.product.registry).kind,
      signs: keys.some((key) => key.purpose === 'licence'),
      verifies: keys.some((key) => key.purpose === 'release'),
      releaseKeys: keys.flatMap((key) => (key.purpose === 'release' ? [fingerprintOf(key.publicKey)] : [])),
      place: chosenPlace(installation.product.slug, installation.product),
    },
    place: placeFor(installation),
    ownPlace: installation.place !== null,
    support,
    offer,
    attention,
    licence,
    withdrawnLicence,
    licences: licences.map((row) => licenceView(row, now)),
    servers: rows,
    open,
    history,
    stepNames: stepNamesOf(named.map((release) => release.content)),
    releases: releases
      .filter((release) => offeredTo(installation.channel, release.state as ReleaseState) || release.version === installation.version)
      .sort((a, b) => compareVersions(b.version, a.version))
      .slice(0, 60)
      .map((release) => ({ ...releaseLine(release), covered: coversRelease(entitlement, release.releasedAt.getTime()), newer: !installation.version || isNewer(release.version, installation.version), images: readContent(release.content).images.length })),
    mails: mails.map(mailView),
    back,
  };
}

export async function onpremView(project: { id: string; slug: string; name: string }, now = Date.now()): Promise<OnpremView> {
  const [installation, products, address, mailReady, script] = await Promise.all([
    prisma.installation.findUnique({ where: { projectId: project.id }, include: { product: true } }),
    prisma.product.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, supportedLines: true } }),
    serverAddress(),
    mailConfigured(),
    scriptFacts(),
  ]);
  return {
    project,
    products: products.map((product) => ({ id: product.id, name: product.name, lines: product.supportedLines })),
    installation: installation ? await installationView(installation, now) : null,
    address: address.address,
    mailReady,
    script,
  };
}

export interface InstallationSummary {
  customer: string;
  product: string;
  access: InstallAccess;
  version: string | null;
  support: SupportState;
  newest: string | null;
  licence: { state: LicenceState; expiresAt: number | null } | null;
  servers: { total: number; connected: number };
  lastSeenAt: number | null;
  attention: Attention[];
}

export async function installationSummary(projectId: string, now = Date.now()): Promise<InstallationSummary | null> {
  const row = await prisma.installation.findUnique({ where: { projectId }, include: { product: true } });
  if (!row) return null;
  const view = await installationView(row, now);
  const seen = view.servers.flatMap((server) => (server.connected && server.lastSeenAt !== null ? [server.lastSeenAt] : []));
  return {
    customer: view.customer,
    product: view.product.name,
    access: view.access,
    version: view.version,
    support: view.support,
    newest: view.offer.newest,
    licence: view.licence ? { state: view.licence.state, expiresAt: view.licence.expiresAt } : null,
    servers: { total: view.servers.length, connected: view.servers.filter((server) => server.connected).length },
    lastSeenAt: seen.length ? Math.min(...seen) : null,
    attention: view.attention.slice(0, 3),
  };
}

export interface FleetRow {
  id: string;
  project: { name: string; slug: string };
  product: { id: string; name: string };
  customer: string;
  access: InstallAccess;
  channel: Channel;
  version: string | null;
  support: SupportState;
  newest: string | null;
  security: string | null;
  licence: { state: LicenceState; expiresAt: number | null; planName: string } | null;
  servers: { total: number; connected: number };
  lastSeenAt: number | null;
  open: { state: UpgradeState; to: string } | null;
}

async function projectsWhere(user: SignedInUser, may: (access: Access) => boolean): Promise<string[]> {
  return [...(await projectAccesses(user))].flatMap(([id, access]) => (may(access) ? [id] : []));
}

export interface PlaceChoice {
  id: string;
  name: string;
  project: string;
}

export async function storeChoices(user: SignedInUser): Promise<PlaceChoice[]> {
  const rows = await prisma.secretStore.findMany({ where: { projectId: { in: await projectsWhere(user, (access) => allows(access, 'secrets.stores')) } }, orderBy: { name: 'asc' }, select: { id: true, name: true, project: { select: { name: true } } } });
  return rows.map((row) => ({ id: row.id, name: row.name, project: row.project.name }));
}

export interface CloudChoice extends PlaceChoice {
  cloud: CloudId;
}

export async function credentialChoices(user: SignedInUser): Promise<CloudChoice[]> {
  const rows = await prisma.credential.findMany({ where: { projectId: { in: await projectsWhere(user, (access) => allows(access, 'settings.credentials')) } }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, project: { select: { name: true } } } });
  return rows.flatMap((row) => {
    const cloud = cloudOfConnection(row.kind);
    return cloud ? [{ id: row.id, name: row.name, project: row.project.name, cloud }] : [];
  });
}

export async function fleet(user: SignedInUser, productId: string | null = null, now = Date.now()): Promise<{ rows: FleetRow[]; hidden: number }> {
  const visible = await projectsWhere(user, (access) => permits(access, 'onprem', 'view'));
  const where = productId ? { productId } : {};
  const [rows, total] = await Promise.all([
    prisma.installation.findMany({
      where: { ...where, projectId: { in: visible } },
      orderBy: { customer: 'asc' },
      include: {
        project: { select: { name: true, slug: true } },
        product: { select: { id: true, name: true, supportedLines: true } },
        servers: { select: { connectedAt: true, lastSeenAt: true } },
        licences: { where: { state: 'active' }, orderBy: { createdAt: 'desc' }, take: 1 },
        upgrades: { where: { state: { in: ['planned', 'approved', 'running'] } }, orderBy: { createdAt: 'desc' }, take: 1, select: { state: true, toVersion: true } },
      },
    }),
    prisma.installation.count({ where }),
  ]);
  const releases = await prisma.productRelease.findMany({ where: { productId: { in: [...new Set(rows.map((row) => row.productId))] } }, omit: LINES });
  return {
    hidden: total - rows.length,
    rows: rows.map((row) => {
      const facts = releases.filter((release) => release.productId === row.productId).map(factsOfRelease);
      const licence = row.licences[0] ?? null;
      const offer = offerFor(row.version, row.channel, entitlementFor(licence, now), facts);
      const seen = row.servers.flatMap((server) => (server.lastSeenAt ? [server.lastSeenAt.getTime()] : []));
      return {
        id: row.id,
        project: row.project,
        product: { id: row.product.id, name: row.product.name },
        customer: row.customer,
        access: accessOf(row.access),
        channel: row.channel as Channel,
        version: row.version,
        support: supportOf(row.version, facts, row.product.supportedLines),
        newest: offer.newest,
        security: offer.security,
        licence: licence ? { state: stateNow(licence, now), expiresAt: licence.expiresAt?.getTime() ?? null, planName: licence.planName } : null,
        servers: { total: row.servers.length, connected: row.servers.filter((server) => server.connectedAt).length },
        lastSeenAt: seen.length ? Math.min(...seen) : null,
        open: row.upgrades[0] ? { state: row.upgrades[0].state as UpgradeState, to: row.upgrades[0].toVersion } : null,
      };
    }),
  };
}

export interface ProductCard {
  id: string;
  name: string;
  slug: string;
  description: string;
  newest: string | null;
  drafts: number;
  installations: number;
  signs: boolean;
  verifies: boolean;
}

export async function productCards(): Promise<ProductCard[]> {
  const rows = await prisma.product.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { installations: true } }, keys: { where: { state: 'active' }, select: { purpose: true } }, releases: { select: { version: true, state: true } } } });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    newest: row.releases.filter((release) => release.state === 'stable').sort((a, b) => compareVersions(b.version, a.version))[0]?.version ?? null,
    drafts: row.releases.filter((release) => release.state === 'draft').length,
    installations: row._count.installations,
    signs: row.keys.some((key) => key.purpose === 'licence'),
    verifies: row.keys.some((key) => key.purpose === 'release'),
  }));
}

export interface KeyView {
  id: string;
  purpose: KeyPurpose;
  kid: string;
  publicKey: string;
  fingerprint: string;
  state: KeyState;
  place: string;
  external: boolean;
  createdBy: string | null;
  createdAt: number;
  activatedAt: number | null;
  retiredAt: number | null;
  uses: number;
}

async function keyView(row: ProductKey): Promise<KeyView> {
  const uses = row.purpose === 'licence' ? await licencesSignedBy(row.productId, row.kid) : await prisma.productRelease.count({ where: { productId: row.productId, keyId: row.kid } });
  return {
    id: row.id,
    purpose: row.purpose as KeyPurpose,
    kid: row.kid,
    publicKey: row.publicKey,
    fingerprint: fingerprintOf(row.publicKey),
    state: row.state as KeyState,
    place: row.place,
    external: row.reference !== null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    activatedAt: row.activatedAt?.getTime() ?? null,
    retiredAt: row.retiredAt?.getTime() ?? null,
    uses,
  };
}

export interface ProductView {
  id: string;
  slug: string;
  name: string;
  description: string;
  supportedLines: number;
  place: PlaceSettings;
  plans: LicencePlan[];
  registry: RegistrySettings;
  registryCredential: { id: string; name: string } | null;
  hasRegistrySecret: boolean;
  publish: { prefix: string; usedAt: number | null } | null;
  installations: number;
  newest: string | null;
  releases: (ReleaseLine & { support: SupportState; installed: number })[];
  keys: KeyView[];
  address: string | null;
  ownAddress: string;
  tool: string;
}

export async function productView(id: string): Promise<ProductView | null> {
  const product = await prisma.product.findUnique({ where: { id }, include: { credential: { select: { id: true, name: true } }, _count: { select: { installations: true } } } });
  if (!product) return null;
  const [releases, keys, installed, address] = await Promise.all([
    prisma.productRelease.findMany({ where: { productId: id }, omit: LINES }),
    prisma.productKey.findMany({ where: { productId: id }, orderBy: [{ createdAt: 'desc' }] }),
    prisma.installation.groupBy({ by: ['version'], where: { productId: id }, _count: { _all: true } }),
    serverAddress(),
  ]);
  const facts = releases.map(factsOfRelease);
  const sorted = [...releases].sort((a, b) => compareVersions(b.version, a.version));
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: product.description,
    supportedLines: product.supportedLines,
    place: { script: product.script, folder: product.folder, services: product.services },
    plans: plansOf(product.plans),
    registry: registryOf(product.registry),
    registryCredential: product.credential,
    hasRegistrySecret: product.registrySecret !== null,
    publish: product.publishHash ? { prefix: product.publishPrefix ?? '', usedAt: product.publishUsedAt?.getTime() ?? null } : null,
    installations: product._count.installations,
    newest: sorted.find((release) => release.state === 'stable')?.version ?? null,
    releases: sorted.map((release) => ({ ...releaseLine(release), support: supportOf(release.version, facts, product.supportedLines), installed: installed.find((row) => row.version === release.version)?._count._all ?? 0 })),
    keys: await Promise.all(keys.map(keyView)),
    address: address.address,
    ownAddress: address.own,
    tool: RELEASE_SCRIPT,
  };
}

export interface ReleaseView extends ReleaseLine {
  product: { id: string; name: string; slug: string };
  content: ReleaseContent;
  warnings: ReleaseWarning[];
  problem: string | null;
  bundle: { size: number; sha256: string } | null;
  signedBy: string | null;
  createdBy: string | null;
  createdAt: number;
  pilotAt: number | null;
  stableAt: number | null;
  withdrawnAt: number | null;
  withdrawnFor: string | null;
  support: SupportState;
  others: ReleaseFacts[];
}

export async function releaseView(productId: string, id: string): Promise<ReleaseView | null> {
  const row = await prisma.productRelease.findFirst({ where: { id, productId }, include: { product: true, bundle: { select: { size: true, sha256: true } } } });
  if (!row) return null;
  const others = (await prisma.productRelease.findMany({ where: { productId }, omit: LINES })).map(factsOfRelease);
  const parsed = row.manifest ? parseManifest(row.manifest) : null;
  return {
    ...releaseLine(row),
    product: { id: row.product.id, name: row.product.name, slug: row.product.slug },
    content: readContent(row.content),
    warnings: parsed && 'manifest' in parsed ? releaseWarnings(parsed.manifest, others.filter((release) => release.version !== row.version)) : [],
    problem: parsed && 'problem' in parsed ? parsed.problem : null,
    bundle: row.bundle,
    signedBy: row.keyId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    pilotAt: row.pilotAt?.getTime() ?? null,
    stableAt: row.stableAt?.getTime() ?? null,
    withdrawnAt: row.withdrawnAt?.getTime() ?? null,
    withdrawnFor: row.withdrawnFor,
    support: supportOf(row.version, others, row.product.supportedLines),
    others,
  };
}

export interface ReleaseAudience {
  id: string;
  projectId: string;
  project: { name: string; slug: string };
  customer: string;
  version: string | null;
  channel: Channel;
  covered: boolean;
  offered: boolean;
  autoMail: boolean;
  recipients: string[];
  mailedAt: number | null;
  mayTell: boolean;
}

export async function releaseAudience(user: SignedInUser, release: Pick<ReleaseView, 'version' | 'state' | 'releasedAt'> & { product: { id: string } }, now = Date.now()): Promise<{ rows: ReleaseAudience[]; hidden: number }> {
  const accesses = await projectAccesses(user);
  const seenBy = (projectId: string) => {
    const access = accesses.get(projectId);
    return access !== undefined && permits(access, 'onprem', 'view');
  };
  const mailedBy = (projectId: string) => {
    const access = accesses.get(projectId);
    return access !== undefined && allows(access, 'onprem.mail');
  };
  const rows = await prisma.installation.findMany({
    where: { productId: release.product.id },
    orderBy: { customer: 'asc' },
    include: { project: { select: { name: true, slug: true } }, licences: { where: { state: 'active' }, orderBy: { createdAt: 'desc' }, take: 1 }, mails: { where: { kind: 'release', about: release.version, error: null }, orderBy: { sentAt: 'desc' }, take: 1, select: { sentAt: true } } },
  });
  const older = rows.filter((row) => !row.version || isNewer(release.version, row.version));
  const seen = older.filter((row) => seenBy(row.projectId));
  return {
    hidden: older.length - seen.length,
    rows: seen.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      project: row.project,
      customer: row.customer,
      version: row.version,
      channel: row.channel as Channel,
      covered: coversRelease(entitlementFor(row.licences[0] ?? null, now), release.releasedAt),
      offered: offeredTo(row.channel, release.state),
      autoMail: row.autoMail,
      recipients: recipientsOf(row.contacts),
      mailedAt: row.mails[0]?.sentAt.getTime() ?? null,
      mayTell: mailedBy(row.projectId),
    })),
  };
}
