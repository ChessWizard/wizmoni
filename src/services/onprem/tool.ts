import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ownPlaceOf } from '@/core/onprem/model';
import { storedFacts } from '@/core/onprem/report';
import type { ChosenPlace, ScriptKind, ServerPlace } from '@/core/onprem/tool';
import { AGENT_FILE, FORMER_SCRIPTS, SCRIPT_KINDS, SCRIPT_SOURCES, chosenPlace, cleanScript, placesOf } from '@/core/onprem/tool';
import { prisma } from '@/services/db/client';
import { sha256Hex } from './crypto';
import type { InstallationWithProduct } from './installations';

interface PublicFile {
  data: Uint8Array<ArrayBuffer>;
  sha256: string;
}

export interface ToolFile extends PublicFile {
  name: string;
}

async function readPublic(name: string): Promise<PublicFile | null> {
  try {
    const data = new Uint8Array(await readFile(/*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ process.cwd(), 'public', name)));
    return { data, sha256: sha256Hex(data) };
  } catch {
    return null;
  }
}

export function readScript(kind: ScriptKind): Promise<PublicFile | null> {
  return readPublic(SCRIPT_SOURCES[kind]);
}

function kindOf(name: string, file: string | null): ScriptKind | null {
  if (file === null) return Object.hasOwn(FORMER_SCRIPTS, name) ? FORMER_SCRIPTS[name] : null;
  return (!file.includes('/') && cleanScript(file) === file && SCRIPT_KINDS.find((item) => item === name)) || null;
}

export async function toolFile(name: string, file: string | null = null): Promise<ToolFile | null> {
  const kind = kindOf(name, file);
  const found = kind ? await readScript(kind) : name === AGENT_FILE && file === null ? await readPublic(AGENT_FILE) : null;
  return found && { ...found, name: file ?? name };
}

export async function scriptFacts(): Promise<{ sha256: string; version: string; size: number } | null> {
  const script = await readScript('server');
  if (!script) return null;
  return { sha256: script.sha256, version: /^TOOL_VERSION=(\S+)$/m.exec(Buffer.from(script.data).toString('utf8'))?.[1] ?? '', size: script.data.byteLength };
}

export interface ScriptText {
  text: string;
  packed: string;
  sha256: string;
}

export async function scriptText(): Promise<ScriptText | null> {
  const script = await readScript('server');
  return script && { text: Buffer.from(script.data).toString('utf8'), packed: gzipSync(script.data, { level: 9 }).toString('base64'), sha256: script.sha256 };
}

export function placeFor({ product, place }: Pick<InstallationWithProduct, 'product' | 'place'>): ChosenPlace {
  return chosenPlace(product.slug, ownPlaceOf(place) ?? product);
}

export async function toolPlaces(installation: InstallationWithProduct): Promise<ServerPlace[]> {
  const servers = await prisma.installationServer.findMany({ where: { installationId: installation.id }, orderBy: [{ position: 'asc' }, { name: 'asc' }], select: { name: true, facts: true } });
  return placesOf(placeFor(installation), servers.map((server) => ({ name: server.name, facts: storedFacts(server.facts) })));
}
