import { cleanVersion, compareVersions } from './version';

export const SCRIPT_KINDS = ['server', 'release'] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];
export const SCRIPT_SOURCES: Record<ScriptKind, string> = { server: 'onprem-server.sh', release: 'onprem-release.sh' };
export const AGENT_FILE = 'onprem-access.mjs';
export const DEFAULT_SCRIPT = 'onprem.sh';
export const RELEASE_SCRIPT = 'onprem-release.sh';
export const FORMER_SCRIPTS: Readonly<Record<string, ScriptKind>> = { 'wizmoni-onprem.sh': 'server', 'wizmoni-release.sh': 'release' };
const FORMER_SERVER_SCRIPT = 'wizmoni-onprem.sh';
const UNKNOWN_TO_FORMER = /^(?:access|services|place)(?: |$)/;
export const PLACES_ITSELF_SINCE = '1.1.0';

const SCRIPT = /^(?!licence(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*){0,3}$/;
const FOLDER = /^(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._@+-]+)+$/;
const SERVICE = /^(project|stack|container|unit):([A-Za-z0-9*_][A-Za-z0-9*@:._-]{0,199})$/;
const SCRIPT_MAX = 120;
const FOLDER_MAX = 200;
const SERVICES_MAX = 50;

export const SERVICE_KINDS = ['project', 'stack', 'container', 'unit'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export interface ServiceName {
  kind: ServiceKind;
  name: string;
}

export interface ToolPlace {
  folder: string | null;
  script: string;
}

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function cleanScript(input: string): string | null {
  const path = input.trim().replace(/^(?:\.\/)+/, '');
  const name = baseName(path);
  return path.length <= SCRIPT_MAX && SCRIPT.test(path) && (!name.includes('.') || name.endsWith('.sh')) ? path : null;
}

export function cleanFolder(input: string): string | null {
  const path = input.trim().replace(/\/+$/, '');
  return path.length <= FOLDER_MAX && FOLDER.test(path) ? path : null;
}

export function serviceOf(word: string): ServiceName | null {
  const match = SERVICE.exec(word);
  return match ? { kind: match[1] as ServiceKind, name: match[2] } : null;
}

export function cleanServices(services: readonly ServiceName[]): string[] | null {
  const words = [...new Set(services.flatMap(({ kind, name }) => (name.trim() ? [`${kind}:${name.trim()}`] : [])))];
  return words.length <= SERVICES_MAX && words.every((word) => serviceOf(word)) ? words : null;
}

export function defaultFolder(slug: string): string {
  return `/opt/${slug}`;
}

export interface PlaceSettings {
  script: string;
  folder: string;
  services: string[];
}

export interface ChosenPlace extends ToolPlace {
  folder: string;
  services: string[];
}

export function chosenPlace(slug: string, { script, folder, services }: PlaceSettings): ChosenPlace {
  return { folder: cleanFolder(folder) ?? defaultFolder(slug), script: cleanScript(script) ?? DEFAULT_SCRIPT, services: services.filter((word) => serviceOf(word)) };
}

export interface PlaceDraft {
  script: string;
  folder: string;
  services: ServiceName[];
}

export function draftOf({ script, folder, services }: PlaceSettings): PlaceDraft {
  return { script, folder, services: services.flatMap((word) => serviceOf(word) ?? []) };
}

export function checkDraft(slug: string, draft: PlaceDraft): { place: ChosenPlace | null; wrong: (keyof PlaceDraft)[] } {
  const script = cleanScript(draft.script.trim() || DEFAULT_SCRIPT);
  const folder = cleanFolder(draft.folder.trim() || defaultFolder(slug));
  const services = cleanServices(draft.services);
  const wrong = [...(script ? [] : (['script'] as const)), ...(folder ? [] : (['folder'] as const)), ...(services ? [] : (['services'] as const))];
  return { place: script && folder && services ? { script, folder, services } : null, wrong };
}

export interface ReportedTool {
  tool: string;
  file: string;
  folder: string;
}

export function placesItself(tool: string): boolean {
  return cleanVersion(tool) !== null && compareVersions(tool, PLACES_ITSELF_SINCE) >= 0;
}

export function isOlderScript(reported: ReportedTool, offered: string): boolean {
  return cleanVersion(reported.tool) !== null && compareVersions(offered, reported.tool) > 0;
}

export function placeOf(chosen: ToolPlace, reported: ReportedTool | null): ToolPlace {
  if (!reported?.tool) return chosen;
  if (!placesItself(reported.tool)) return { folder: null, script: FORMER_SERVER_SCRIPT };
  return { folder: reported.folder || null, script: reported.file || chosen.script };
}

export interface ServerPlace extends ToolPlace {
  servers: string[];
}

export function placesOf(chosen: ToolPlace, servers: readonly { name: string; facts: ReportedTool }[], commands: readonly string[] = []): ServerPlace[] {
  const replaced = commands.some((words) => UNKNOWN_TO_FORMER.test(words));
  const likely = likelyPlace(chosen, null, servers.map(({ facts }) => facts));
  const places: ServerPlace[] = [];
  for (const { name, facts } of servers) {
    const place = placeOf(likely, replaced && !placesItself(facts.tool) ? null : facts);
    const known = places.find((item) => item.folder === place.folder && item.script === place.script);
    if (known) known.servers.push(name);
    else places.push({ ...place, servers: [name] });
  }
  return places.length ? places : [{ folder: chosen.folder, script: chosen.script, servers: [] }];
}

export function likelyPlace(chosen: ToolPlace, own: ReportedTool | null, others: readonly ReportedTool[]): ToolPlace & { folder: string } {
  const known = [own, ...others].find((item) => item?.tool && item.folder);
  const place = known ? placeOf(chosen, known) : chosen;
  return { folder: place.folder ?? chosen.folder ?? '/', script: place.script };
}

export function shellWord(text: string): string {
  return /^[A-Za-z0-9._/@%+=:,-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

export function scriptPath({ folder, script }: ToolPlace): string {
  return folder ? `${folder}/${script}` : script;
}

export function toolCommand(place: ToolPlace, words: string): string {
  return `sudo sh ${shellWord(scriptPath(place))} ${words}`;
}

export function scriptUrl(address: string, kind: ScriptKind, name: string): string {
  return `${address.replace(/\/+$/, '')}/api/onprem/tool/${kind}/${encodeURIComponent(name)}`;
}

export function enrolCommand(place: ToolPlace, address: string, code: string, { keys = [], services = [] }: { keys?: readonly string[]; services?: readonly string[] } = {}): string {
  return toolCommand(place, ['enroll', shellWord(address), code, ...(place.folder ? ['--app', shellWord(place.folder)] : []), ...(services.length ? ['--services', shellWord(services.join(','))] : []), ...keys.flatMap((key) => ['--key', key])].join(' '));
}

export function setupCommand(place: ToolPlace, file: string, { server = null, services = [] }: { server?: string | null; services?: readonly string[] } = {}): string {
  const name = baseName(place.script);
  const folder = place.folder ? shellWord(place.folder) : '';
  return [
    `tar -xf ${shellWord(file)} ${name}`,
    ...(folder ? [`sudo mkdir -p ${folder}`] : []),
    `sudo sh ${name} setup ${shellWord(file)}${folder ? ` --app ${folder}` : ''}${server ? ` --server ${shellWord(server)}` : ''}${services.length ? ` --services ${shellWord(services.join(','))}` : ''}`,
  ].join(' &&\n');
}

export function fetchCommand(url: string, sha256: string, place: ToolPlace): string {
  const file = `${baseName(place.script)}.new`;
  return [`curl -fsSL ${shellWord(url)} -o ${file}`, `echo "${sha256}  ${file}" | sha256sum -c`, `sudo sh ${file} place ${shellWord(scriptPath(place))}`, `rm -f ${file}`].join(' &&\n');
}

export function carriedCommand(sha256: string, place: ToolPlace): string {
  const file = baseName(place.script);
  return [`echo "${sha256}  ${file}" | sha256sum -c`, `sudo sh ${file} place ${shellWord(scriptPath(place))}`].join(' &&\n');
}

const PASTE = [
  "sudo sh -c '",
  'file=$(mktemp) || exit 1',
  'trap "rm -f \\"$file\\"" EXIT',
  'base64 -d | gzip -dc >"$file" && echo "$1  $file" | sha256sum -c >/dev/null && sh "$file" place "$2"',
];

export function pasteCommand(packed: string, sha256: string, place: ToolPlace): string {
  return `${PASTE.join('\n')}\n' sh ${sha256} ${shellWord(scriptPath(place))} <<'END'\n${packed.match(/.{1,76}/g)?.join('\n') ?? ''}\nEND\n`;
}
