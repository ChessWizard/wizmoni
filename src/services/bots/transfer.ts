import { Prisma } from '@prisma/client';
import { blocking, checkFlow, knownFlow } from '@/core/botflow/check';
import { shapeOf } from '@/core/botflow/model';
import { relink } from '@/core/botflow/plan';
import { timingOf } from '@/core/botflow/schedule';
import type { Grant } from '@/core/bots/model';
import { grantProblem, orderedScopes, roleOfScopes } from '@/core/bots/model';
import { nextSlot, sourceConfig, sourceSettings } from '@/core/bots/sources';
import type { SourceConfig } from '@/core/bots/sources';
import type { BotFile, BotPart, FileAccess, FileChannel, FileSource, ImportChoices } from '@/core/bots/transfer';
import { BOT_FILE, BOT_FILE_VERSION, MAX_FILE_PICTURES, MAX_FILE_PICTURE_CHARS, fileSecrets, freeName, matchProject, matchResources, needsToken, onlyParts, publishedOf } from '@/core/bots/transfer';
import { meetSettingsSchema } from '@/core/meet/model';
import { pictureRefsIn, withPictures } from '@/core/pictures/model';
import { slackStoredSchema } from '@/core/slack/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { randomToken } from '@/services/api/keys';
import { encryptJson, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { packPictures, unpackPictures } from '@/services/pictures/store';
import { channelSettings } from './channels';
import { checkContextOf, flowSetup } from './flow-views';
import { definitionOf, insertFlows, releaseFlow } from './flows';
import { sealMcpAuth } from './mcp';
import { botNameTaken, botRecord, botTextProblem } from './repo';

const IMPORT_TIMEOUT_MS = 60_000;

export class TransferProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransferProblem';
  }
}

export async function exportBot(botId: string, parts: readonly BotPart[], now = new Date()): Promise<BotFile | null> {
  const row = await prisma.bot.findUnique({
    where: { id: botId },
    include: {
      grants: { include: { project: { select: { id: true, slug: true, name: true } } } },
      knowledge: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      sources: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      flows: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      channels: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      testNumbers: { orderBy: [{ name: 'asc' }, { createdAt: 'asc' }] },
    },
  });
  if (!row) return null;
  const slack = row.channels.map((channel) => (channel.provider === 'slack' ? channelSettings(channel, slackStoredSchema) : null));
  const meet = row.channels.map((channel) => (channel.provider === 'meet' ? channelSettings(channel, meetSettingsSchema) : null));
  const [resources, users, credentials] = await Promise.all([
    prisma.resource.findMany({ where: { id: { in: row.grants.flatMap((grant) => grant.resources) } }, select: { id: true, name: true, kind: true } }),
    prisma.user.findMany({ where: { id: { in: slack.flatMap((settings) => settings?.userIds ?? []) } }, select: { id: true, email: true } }),
    prisma.credential.findMany({ where: { id: { in: meet.flatMap((settings) => (settings?.ttsCredentialId ? [settings.ttsCredentialId] : [])) } }, select: { id: true, name: true } }),
  ]);
  const slugOf = new Map(row.grants.map((grant) => [grant.projectId, grant.project.slug]));
  const project = (id: string | null) => (id ? (slugOf.get(id) ?? null) : null);

  const channels: FileChannel[] = [];
  row.channels.forEach((channel, index) => {
    const chat = slack[index];
    const room = meet[index];
    const number = channel.provider === 'whatsapp' ? channelSettings(channel, whatsappStoredSchema) : null;
    const site = channel.provider === 'web' ? channelSettings(channel, webSettingsSchema) : null;
    if (chat) {
      const { userIds, defaultProjectId, channelProjects, teamName, channels: rooms, allowDms, askers, ticketRoom } = chat;
      channels.push({
        provider: 'slack',
        label: teamName,
        enabled: channel.enabled,
        limited: userIds.length > 0,
        people: users.filter((user) => userIds.includes(user.id)).map((user) => user.email),
        defaultProject: project(defaultProjectId),
        channelProjects: Object.fromEntries(Object.entries(channelProjects).flatMap(([id, projectId]) => (slugOf.has(projectId) ? [[id, slugOf.get(projectId) as string]] : []))),
        settings: { channels: rooms, allowDms, askers, ticketRoom },
      });
    } else if (number) {
      const { via, phoneNumberId, phone, graphVersion, wabaId, contacts, allowList, webhookBase } = number;
      channels.push({ provider: 'whatsapp', label: numberLabel(number), enabled: channel.enabled, limited: contacts === 'list', defaultProject: project(number.defaultProjectId), settings: { via, phoneNumberId, phone, graphVersion, wabaId, contacts, allowList, webhookBase } });
    } else if (room) {
      const { ttsCredentialId, defaultProjectId, ...settings } = room;
      channels.push({ provider: 'meet', label: '', enabled: channel.enabled, limited: false, defaultProject: project(defaultProjectId), voiceCredential: credentials.find((credential) => credential.id === ttsCredentialId)?.name ?? '', settings });
    } else if (site) {
      const { defaultProjectId, ...settings } = site;
      channels.push({ provider: 'web', label: '', enabled: channel.enabled, limited: false, defaultProject: project(defaultProjectId), settings });
    }
  });

  const places = new Map(row.flows.map((flow, index) => [flow.id, `#${index + 1}`]));
  const { name, description, purpose, audience, enabled, config, storage } = botRecord(row);
  const file: BotFile = {
    kind: BOT_FILE,
    version: BOT_FILE_VERSION,
    exportedAt: now.toISOString(),
    bot: { name, description, purpose, audience, enabled, config },
    storage,
    knowledge: row.knowledge.map((entry) => ({ title: entry.title, content: entry.content, enabled: entry.enabled })),
    sources: row.sources.map((source) => {
      const { urls, include, exclude, maxPages, maxDepth, liveRead, refreshHours, auth, headerName, allowed } = sourceConfig(source.config);
      return { kind: source.kind as FileSource['kind'], name: source.name, url: source.url, enabled: source.enabled, urls, include, exclude, maxPages, maxDepth, liveRead, refreshHours, auth, headerName, allowed };
    }),
    flows: row.flows.flatMap((flow) => {
      const definition = definitionOf(flow.definition);
      if (!definition) return [];
      const live = flow.live === null ? null : definitionOf(flow.live);
      const published = live ? (shapeOf(live) === shapeOf(definition) ? true : relink(live, places)) : false;
      return [{ name: flow.name, description: flow.description, definition: relink(definition, places), published, enabled: flow.enabled, timing: { ...timingOf(flow.timing), pause: null } }];
    }),
    channels,
    access: row.grants
      .map((grant) => ({
        project: { slug: grant.project.slug, name: grant.project.name },
        scopes: orderedScopes(grant.scopes as FileAccess['scopes']),
        limited: grant.resources.length > 0,
        resources: resources.filter((resource) => grant.resources.includes(resource.id)).map((resource) => ({ name: resource.name, kind: resource.kind })),
      }))
      .sort((a, b) => a.project.name.localeCompare(b.project.name)),
    testNumbers: row.testNumbers.map((item) => ({ name: item.name, phone: item.phone })),
    pictures: parts.includes('channels') ? await packPictures(pictureRefsIn(channels), { count: MAX_FILE_PICTURES, chars: MAX_FILE_PICTURE_CHARS }) : [],
  };
  return onlyParts(file, parts);
}

export interface ImportPlan {
  name: string;
  projects: { slug: string; match: string | null }[];
  options: { id: string; slug: string; name: string }[];
}

export async function importPlan(name: string, wanted: readonly { slug: string; name: string }[], projects: readonly { id: string; slug: string; name: string }[]): Promise<ImportPlan> {
  const bots = await prisma.bot.findMany({ select: { name: true } });
  const used = new Set<string>();
  return {
    name: freeName(name, new Set(bots.map((bot) => bot.name.toLocaleLowerCase('en')))),
    projects: wanted.map((item) => {
      const match = matchProject(item, projects.filter((project) => !used.has(project.id)));
      if (match) used.add(match);
      return { slug: item.slug, match };
    }),
    options: projects.map((project) => ({ id: project.id, slug: project.slug, name: project.name })),
  };
}

export interface ImportNote {
  key: string;
  params: Record<string, string | number>;
  tab: 'channels' | 'sources' | 'flows' | 'access';
}

export interface ImportResult {
  id: string;
  name: string;
  notes: ImportNote[];
  sync: string[];
  counts: Record<BotPart, number>;
}

function sourceRow(source: FileSource, slots: (number | null)[]): Omit<Prisma.BotSourceUncheckedCreateInput, 'botId'> {
  const settings = sourceSettings({ ...source, urls: source.urls.join('\n'), include: source.include.join('\n'), exclude: source.exclude.join('\n'), token: '', headerValue: '' });
  if ('error' in settings) throw new TransferProblem(settings.error);
  const { url, urls, include, exclude } = settings.settings;
  const shared = { ...sourceConfig({}), maxPages: source.maxPages, maxDepth: source.maxDepth, liveRead: source.liveRead, refreshHours: source.refreshHours };
  const json = (config: SourceConfig) => config as unknown as Prisma.InputJsonObject;
  if (source.kind !== 'mcp') return { kind: source.kind, name: source.name, url, enabled: source.enabled, config: json({ ...shared, urls, include, exclude }), secret: null, status: 'pending' };
  const slot = nextSlot(slots);
  slots.push(slot);
  const closed = needsToken(source);
  return {
    kind: 'mcp',
    name: source.name,
    url,
    enabled: source.enabled && !closed,
    config: json({ ...shared, slot, auth: source.auth, headerName: source.auth === 'header' ? source.headerName : '', allowed: source.allowed }),
    secret: sealMcpAuth({ kind: 'none' }),
    status: 'pending',
  };
}

export async function importBot(raw: BotFile, choices: ImportChoices, actorId: string, may: { publish: boolean; secrets: boolean }): Promise<ImportResult> {
  const file = onlyParts(raw, choices.parts);
  const notes: ImportNote[] = [];
  const note = (tab: ImportNote['tab'], key: string, params: ImportNote['params'] = {}) => notes.push({ tab, key: `bots.transfer.note.${key}`, params });
  if (await botNameTaken(choices.name, null)) throw new TransferProblem('bots.error.nameTaken');

  const chosen = file.access.flatMap((entry) => (choices.projects[entry.project.slug] ? [{ entry, projectId: choices.projects[entry.project.slug] }] : []));
  if (new Set(chosen.map((item) => item.projectId)).size !== chosen.length) throw new TransferProblem('bots.error.duplicateProject');
  const projects = await prisma.project.findMany({ where: { id: { in: chosen.map((item) => item.projectId) } }, select: { id: true, name: true, resources: { select: { id: true, name: true, kind: true } } } });
  if (projects.length !== chosen.length) throw new TransferProblem('bots.error.projectMissing');
  const grants: Grant[] = [];
  for (const { entry, projectId } of chosen) {
    const project = projects.find((item) => item.id === projectId) as (typeof projects)[number];
    const found = entry.limited ? matchResources(entry.resources, project.resources) : { ids: [], missing: [] };
    if (entry.limited && !found.ids.length) {
      note('access', 'accessSkipped', { project: project.name });
      continue;
    }
    if (found.missing.length) note('access', 'resources', { project: project.name, names: found.missing.join(', ') });
    grants.push({ projectId, role: roleOfScopes(entry.scopes), scopes: orderedScopes(entry.scopes), resources: found.ids });
  }
  const problem = grantProblem(file.bot.audience, grants);
  if (problem) throw new TransferProblem(problem);
  const granted = new Map(file.access.flatMap((entry) => (grants.some((grant) => grant.projectId === choices.projects[entry.project.slug]) ? [[entry.project.slug, choices.projects[entry.project.slug]] as const] : [])));
  const projectOf = (slug: string | null) => (slug ? (granted.get(slug) ?? null) : null);

  const emails = file.channels.flatMap((channel) => (channel.provider === 'slack' ? channel.people : []));
  const voices = file.channels.flatMap((channel) => (channel.provider === 'meet' && channel.voiceCredential ? [channel.voiceCredential] : []));
  const [users, credentials] = await Promise.all([
    emails.length ? prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' } }, select: { id: true, email: true } }) : [],
    voices.length ? prisma.credential.findMany({ where: { name: { in: voices }, kind: { in: [...GCP_CREDENTIAL_KINDS] } }, select: { id: true, name: true } }) : [],
  ]);
  const sites = file.channels.filter((channel) => channel.provider === 'web');
  const pictures = await unpackPictures(file.pictures, actorId);
  const lost = pictureRefsIn(sites[0]?.settings).filter((ref) => !pictures.has(ref));
  if (lost.length) note('channels', 'pictures', { count: lost.length });
  const channels = file.channels.filter((channel) => channel.provider !== 'web' || channel === sites[0]).map((channel) => {
    const defaultProjectId = projectOf(channel.defaultProject);
    if (channel.provider === 'web') return { provider: channel.provider, config: { ...withPictures(channel.settings, (ref) => pictures.get(ref) ?? ''), visitors: file.bot.audience === 'internal' ? ('signed' as const) : channel.settings.visitors, tickets: channel.settings.tickets && file.channels.some((other) => other.provider === 'slack' && other.settings.ticketRoom), defaultProjectId } };
    if (channel.provider === 'slack') {
      const wanted = new Set(channel.people.map((email) => email.toLowerCase()));
      const userIds = users.filter((user) => wanted.has(user.email.toLowerCase())).map((user) => user.id);
      if (channel.limited && userIds.length < Math.max(1, wanted.size)) note('channels', userIds.length ? 'slackSome' : 'slackPeople', { count: wanted.size - userIds.length });
      const channelProjects = Object.fromEntries(Object.entries(channel.channelProjects).flatMap(([id, slug]) => (granted.has(slug) ? [[id, granted.get(slug) as string]] : [])));
      return { provider: channel.provider, config: { ...channel.settings, userIds, defaultProjectId, channelProjects } };
    }
    if (channel.provider === 'whatsapp') {
      const contacts = file.bot.audience === 'internal' ? 'list' : channel.settings.contacts;
      if (contacts === 'list' && !channel.settings.allowList.length) note('channels', 'allowList', {});
      return { provider: channel.provider, config: { ...channel.settings, contacts, defaultProjectId } };
    }
    const voice = credentials.filter((credential) => credential.name === channel.voiceCredential);
    if (channel.voiceCredential && voice.length !== 1) note('channels', 'voice', { name: channel.voiceCredential });
    return { provider: channel.provider, config: { ...channel.settings, defaultProjectId, ttsCredentialId: voice.length === 1 ? voice[0].id : null } };
  });
  const keyless = channels.filter((channel) => channel.provider !== 'web').length;
  if (keyless) note('channels', 'channels', { count: keyless });
  if (keyless < channels.length) note('channels', 'web', {});

  const slots: (number | null)[] = [];
  const sources = file.sources.map((source) => sourceRow(source, slots));
  for (const source of file.sources) if (needsToken(source)) note('sources', 'sourceToken', { name: source.name });

  const oversize = await botTextProblem(file.bot.config, file.knowledge);
  if (oversize) throw new TransferProblem(oversize);

  const names = fileSecrets(file.flows);
  const secrets = may.secrets ? names.flatMap((name) => (choices.secrets[name]?.trim() ? [{ name, value: encryptSecret(choices.secrets[name].trim()) }] : [])) : [];
  const missing = names.filter((name) => !secrets.some((secret) => secret.name === name));
  if (missing.length) note('flows', 'secrets', { names: missing.join(', ') });

  const made = await prisma
    .$transaction(
      async (tx) => {
        const { description, purpose, audience, config } = file.bot;
        const bot = await tx.bot.create({ data: { name: choices.name, description, purpose, audience, enabled: false, config: config as object, ...(file.storage ? { storage: file.storage } : {}), createdById: actorId } });
        if (grants.length) await tx.botGrant.createMany({ data: grants.map((grant) => ({ ...grant, botId: bot.id })) });
        if (file.knowledge.length) await tx.botKnowledge.createMany({ data: file.knowledge.map((entry, position) => ({ ...entry, botId: bot.id, position })) });
        if (secrets.length) await tx.botFlowSecret.createMany({ data: secrets.map((secret) => ({ ...secret, botId: bot.id })) });
        if (file.testNumbers.length) await tx.botTestNumber.createMany({ data: file.testNumbers.map((item) => ({ ...item, botId: bot.id })), skipDuplicates: true });
        for (const channel of channels) {
          const own = channel.provider === 'web' ? { secret: encryptJson({ seed: randomToken('') }), externalId: `web:${bot.id}` } : { secret: '' };
          await tx.botChannel.create({ data: { botId: bot.id, provider: channel.provider, enabled: false, config: channel.config, ...own } });
        }
        const sync: string[] = [];
        for (const source of sources) {
          const saved = await tx.botSource.create({ data: { ...source, botId: bot.id } });
          if (saved.enabled) sync.push(saved.id);
        }
        const flows = await insertFlows(tx, bot.id, file.flows, actorId);
        return { bot, flows, sync };
      },
      { timeout: IMPORT_TIMEOUT_MS, maxWait: 10_000 },
    )
    .catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new TransferProblem('bots.error.nameTaken');
      throw error;
    });

  if (choices.publish && may.publish) {
    const places = new Map(made.flows.map((id, index) => [`#${index + 1}`, id]));
    const setup = await flowSetup(made.bot.id);
    const ready = file.flows.map((flow, index) => {
      const published = publishedOf(flow);
      const definition = relink(published ?? flow.definition, places);
      return { id: made.flows[index], name: flow.name, description: flow.description, enabled: flow.enabled, published: Boolean(published), definition };
    });
    const known = ready.map((flow) => ({ id: flow.id, description: flow.description, ...knownFlow(flow, flow.enabled && flow.published) }));
    for (const flow of ready.filter((item) => item.published)) {
      const context = checkContextOf(flow.id, setup, known.filter((item) => item.id !== flow.id), secrets.map((secret) => secret.name));
      const issues = blocking(checkFlow(flow.definition, context));
      if (issues.length) note('flows', 'flowDraft', { flow: flow.name, count: issues.length });
      else await releaseFlow(made.bot.id, flow.id, flow.definition, flow.enabled);
    }
  }
  return {
    id: made.bot.id,
    name: made.bot.name,
    notes,
    sync: made.sync,
    counts: { knowledge: file.knowledge.length, sources: sources.length, flows: file.flows.length, channels: channels.length, access: grants.length, people: file.testNumbers.length },
  };
}
