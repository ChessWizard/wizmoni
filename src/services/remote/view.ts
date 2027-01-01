import type { ResourceKind } from '@/core/resources/kinds';
import type { Grant, RemoteCommand, RemoteState, RemoteType } from '@/core/remote/model';
import { keepsContents, offersServices, readState, remoteKeysIn, remoteServicesIn, standingOfRemote } from '@/core/remote/model';
import type { RemoteStanding } from '@/core/remote/model';
import { MACHINE_SERVICE, draftOf, kindChoices, machineDraft, recognizeService, spotOf, spotsOf } from '@/core/remote/drafts';
import type { RecognitionReason } from '@/core/resources/recognize';
import { prisma } from '@/services/db/client';
import { remoteImages } from './images';
import { codeOfLink } from './links';
import { sessionForKey } from './tunnel';

export interface RemoteResource {
  id: string;
  name: string;
  kind: ResourceKind;
}

export interface RemoteSuggestion {
  kind: ResourceKind;
  choices: ResourceKind[];
  label: string | null;
  engine: string | null;
  framework: string | null;
  helper: boolean;
  sure: boolean;
  reason: RecognitionReason;
  clue: string;
  needsAddress: boolean;
}

export interface RemoteServiceView {
  name: string;
  title: string;
  type: RemoteType;
  container: string;
  state: string;
  copies: { up: number; total: number } | null;
  code: number | null;
  resource: RemoteResource | null;
  suggestion: RemoteSuggestion;
}

export interface RemoteLinkView {
  standing: RemoteStanding;
  code: string | null;
  openedAt: number;
  confirmedAt: number | null;
  confirmedBy: string | null;
  since: number | null;
  lastSeenAt: number | null;
  address: string | null;
  endedAt: number | null;
  endedBy: string | null;
  agent: string;
  allow: Grant[];
  until: number | null;
  console: number | null;
  machine: RemoteState['machine'];
  machineResource: RemoteResource | null;
  services: RemoteServiceView[];
  missing: string[];
  commands: RemoteCommand[];
  settings: number | null;
  problem: string | null;
}

export interface RemoteServerView {
  id: string;
  name: string;
  role: string;
  connected: boolean;
  link: RemoteLinkView | null;
}

export interface RemotePlace {
  server: string;
  standing: RemoteStanding;
  allow: Grant[];
  confirmed: boolean;
  shown: boolean;
  kept: boolean;
}

const time = (value: string | null) => (value ? Date.parse(value) : null);

function suggestionOf(service: RemoteState['services'][number], key: string, image: string | undefined): RemoteSuggestion {
  const { kind, label, engine, framework, helper, sure, reason, clue } = recognizeService(service, image);
  const address = draftOf(service, key, { kind: 'zitadel', image }).config.url;
  return { kind, choices: [...new Set([kind, ...kindChoices(service)])], label, engine, framework, helper, sure, reason, clue, needsAddress: !address };
}

export async function remotePlaceOf(projectId: string, config: unknown, now = Date.now()): Promise<RemotePlace | null> {
  const [key] = remoteKeysIn(config);
  const link = key ? await prisma.remoteLink.findFirst({ where: { key, server: { installation: { projectId } } }, select: { state: true, endedAt: true, confirmedAt: true, server: { select: { name: true } } } }) : null;
  if (!link) return null;
  const session = sessionForKey(key);
  const state = session?.state ?? readState(link.state);
  const services = remoteServicesIn(config);
  return { server: link.server.name, standing: standingOfRemote({ online: session !== null, endedAt: link.endedAt?.getTime() ?? null, state }, now), allow: state.allow, confirmed: link.confirmedAt !== null, shown: session === null || offersServices(state, services), kept: keepsContents(state, services) };
}

export async function remoteView(installationId: string, projectId: string, now = Date.now()): Promise<RemoteServerView[]> {
  const [servers, resources] = await Promise.all([
    prisma.installationServer.findMany({ where: { installationId }, orderBy: [{ position: 'asc' }, { name: 'asc' }], include: { remote: true } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true } }),
  ]);
  const spots = new Map<string, RemoteResource>();
  for (const { id, name, kind, config } of resources) {
    const spot = spotOf(kind as ResourceKind, config);
    if (spot && !spots.has(spot)) spots.set(spot, { id, name, kind: kind as ResourceKind });
  }
  return Promise.all(servers.map(async (server) => {
    const base = { id: server.id, name: server.name, role: server.role, connected: server.connectedAt !== null };
    const link = server.remote;
    if (!link) return { ...base, link: null };
    const session = sessionForKey(link.key);
    const state = session?.state ?? readState(link.state);
    const machine = spots.get(spotOf('machine', machineDraft(link.key).config) ?? '') ?? null;
    const images = link.endedAt ? new Map<string, string>() : await remoteImages(projectId, link.key, state);
    const found = new Map(state.services.map((service) => [service.name, spotsOf(service, link.key).flatMap((spot) => spots.get(spot) ?? [])[0] ?? null]));
    const endedAt = link.endedAt?.getTime() ?? null;
    return {
      ...base,
      link: {
        standing: standingOfRemote({ online: session !== null, endedAt, state }, now),
        code: endedAt === null && link.confirmedAt === null ? codeOfLink(link) : null,
        openedAt: link.createdAt.getTime(),
        confirmedAt: link.confirmedAt?.getTime() ?? null,
        confirmedBy: link.confirmedBy,
        since: session?.startedAt ?? null,
        lastSeenAt: session?.seenAt ?? link.lastSeenAt?.getTime() ?? null,
        address: session?.address ?? link.address,
        endedAt,
        endedBy: link.endedBy,
        agent: state.agent,
        allow: state.allow,
        until: time(state.until),
        console: session ? time(state.console) : null,
        machine: state.machine,
        machineResource: machine,
        services: state.services.map((service) => ({ name: service.name, title: service.title, type: service.type, container: service.container, state: service.state, copies: service.total ? { up: service.up ?? 0, total: service.total } : null, code: service.code ?? null, resource: found.get(service.name) ?? null, suggestion: suggestionOf(service, link.key, service.image || images.get(service.name.toLowerCase())) })),
        missing: [...(machine ? [] : [MACHINE_SERVICE]), ...[...found].filter(([, resource]) => resource === null).map(([name]) => name)],
        commands: state.commands,
        settings: state.settings?.count ?? null,
        problem: state.problem,
      },
    };
  }));
}
