import { pictureAddress, withPictures } from '../../pictures/model';
import type { SdkManifest, SdkOperation, ServerPart } from '../manifest';
import type { ToldRequest } from '../protocol';
import type { Settings } from '../settings';
import type { Connection, Integration, MadeFile, PackageManager, PageRequest, ServerTechnology, SessionServer, Step } from './model';
import { WITHOUT_BUNDLER, isTyped, langOf } from './model';
import { installCommand, ownIntegration, widgetIntegration } from './page';
import { SERVER_FILES, httpCall, sdkCall, sdkFile, withBot } from './server';
import { envFile, sessionIntegration, sessionUrlOf } from './session';

export * from './model';
export { installCommand, scriptAddress } from './page';
export { httpCall, sdkCall } from './server';
export { KNOWS_PEOPLE, SECRET_PLACEHOLDER, SESSION_URL, sessionUrlOf } from './session';

const originOf = (address: unknown): string | null => {
  try {
    const { protocol, origin } = new URL(typeof address === 'string' ? address : '');
    return protocol === 'data:' ? protocol : /^https?:$/.test(protocol) ? origin : null;
  } catch {
    return null;
  }
};

function pictureHosts({ part, settings, pictures = [] }: Pick<PageRequest, 'part' | 'settings' | 'pictures'>): string[] {
  const names = part.kind === 'widget' ? part.options.filter((option) => option.kind === 'picture' || option.name === 'avatarUrl').map((option) => option.name) : [];
  return [...names.map((name) => settings[name]), ...pictures].map(originOf).filter((origin): origin is string => origin !== null);
}

/** What a page with a strict Content-Security-Policy has to allow. */
export function policyOf(request: Pick<PageRequest, 'part' | 'connection' | 'source' | 'technology' | 'settings' | 'pictures'>): string {
  const fromCdn = WITHOUT_BUNDLER.includes(request.technology) && request.source === 'cdn';
  const api = originOf(request.connection.apiUrl) ?? request.connection.apiUrl;
  const pictures = [...new Set([api, ...pictureHosts(request)])].join(' ');
  const sheet = originOf(request.settings.stylesheet);
  return [
    `script-src  'self'${fromCdn ? ' https://cdn.jsdelivr.net' : ''};`,
    `connect-src 'self' ${api};`,
    `img-src     'self' blob: ${pictures};`,
    `media-src   'self' ${pictures};`,
    ...(sheet ? [`style-src   'self' ${sheet};`] : []),
  ].join('\n');
}

const OWN_SCRIPT = /<script(?![^>]*\ssrc=)/;

/** Everything a page needs for the chat: complete files, and the steps to put them in place. */
export function pageIntegration(request: Omit<PageRequest, 'sessionUrl'> & { secretKey?: string | null }): Integration {
  const settings = withPictures(request.settings, (ref) => pictureAddress(ref, request.connection.apiUrl));
  const pictures = request.pictures?.map((value) => pictureAddress(value, request.connection.apiUrl));
  const full: PageRequest = { ...request, settings, pictures, sessionUrl: sessionUrlOf(request.session) };
  const made = full.part.kind === 'widget' ? widgetIntegration(full, full.part) : ownIntegration(full, full.part);
  const typed = isTyped(full.technology, full.typed) || (WITHOUT_BUNDLER.includes(full.technology) && full.typed);
  const session = full.session ? sessionIntegration({ server: full.session, typed, connection: full.connection, secretKey: request.secretKey }) : { files: [], steps: [] };
  const holdsScript = full.technology !== 'gtm' && made.files.some(({ about, code }) => (about === 'page' || about === 'plugin') && OWN_SCRIPT.test(code));
  return { files: [...made.files, ...session.files], steps: [...made.steps, ...session.steps, { id: 'site' }, { id: 'policy', code: { code: policyOf(full), lang: '' }, ...(holdsScript ? { holdsScript } : {}) }, { id: 'try' }] };
}

export interface SessionPageRequest {
  manifest: SdkManifest;
  server: SessionServer;
  typed: boolean;
  manager: PackageManager;
  pinned: boolean;
  connection: Connection;
  secretKey?: string | null;
}

const USES_PACKAGE: readonly SessionServer[] = ['next', 'nuxt', 'sveltekit', 'astro', 'express', 'hono'];

/** Only the address that says who is signed in, for a page that already shows the chat. */
export function sessionOnly(request: SessionPageRequest): Integration {
  const { files, steps } = sessionIntegration(request);
  const install: Step[] = USES_PACKAGE.includes(request.server) ? [{ id: 'install', code: { code: installCommand(request), lang: 'bash' } }] : [];
  return { files, steps: [...install, ...steps, { id: 'tell', code: { code: `data-session-url="${sessionUrlOf(request.server)}"\n`, lang: 'html' } }, { id: 'try' }] };
}

export interface ServerRequest {
  manifest: SdkManifest;
  part: ServerPart;
  technology: ServerTechnology;
  typed: boolean;
  manager: PackageManager;
  pinned: boolean;
  connection: Connection;
  secretKey?: string | null;
  /** The call that is open, with what was filled in. */
  operation: SdkOperation;
  values: Settings;
  /** The request that call makes, told by the version itself. Needed for every language but Node. */
  told: ToldRequest | null;
}

const BEFORE = 'set -a && . ./.env && ';
const RUN: Record<Exclude<ServerTechnology, 'node'>, string> = { curl: `${BEFORE}sh wizmoni.sh`, python: `pip install requests\n${BEFORE}python3 wizmoni.py`, php: `${BEFORE}php wizmoni.php`, go: `${BEFORE}go run main.go`, csharp: `${BEFORE}dotnet run`, java: `${BEFORE}java Wizmoni.java`, ruby: `${BEFORE}ruby wizmoni.rb` };

const fileName = (operation: SdkOperation) => operation.id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/\./g, '-');

/** One call from a server, as a program that runs as it is. */
export function serverIntegration(request: ServerRequest): Integration {
  const { manifest, part, technology, connection, operation, values, told, secretKey } = request;
  const env = envFile(connection, { secretKey, withPage: operation.id === 'sessions.create' });
  if (technology !== 'node') {
    const file: MadeFile = { path: SERVER_FILES[technology], about: 'call', code: told ? httpCall(technology, told) : '' };
    return { files: [file, env], steps: [{ id: 'files', files: [file.path] }, { id: 'env', files: [env.path] }, { id: 'run', code: { code: RUN[technology], lang: 'bash' } }] };
  }
  const extension = request.typed ? 'mts' : 'mjs';
  const file: MadeFile = { path: `${fileName(operation)}.${extension}`, about: 'call', code: sdkFile(manifest, sdkCall(operation, values, connection.bot)) };
  const examples = part.snippets.map((snippet): MadeFile => ({ path: `examples/${part.id}-${snippet.id}.${request.typed ? 'mts' : 'mjs'}`, about: 'snippet', code: sdkFile(manifest, untyped(withBot(snippet.code, connection), request.typed)) }));
  return {
    files: [file, env, ...examples],
    steps: [{ id: 'install', code: { code: installCommand(request), lang: 'bash' } }, { id: 'files', files: [file.path] }, { id: 'env', files: [env.path] }, { id: 'run', code: { code: `node --env-file=.env ${file.path}`, lang: 'bash' } }],
  };
}

/** The few type notes examples carry, taken off for plain JavaScript. */
const untyped = (code: string, typed: boolean): string => (typed ? code : code.replace(/\((\w+): [A-Z]\w*\)/g, '($1)'));

export const languageOfFile = (file: Pick<MadeFile, 'path'>): string => langOf(file.path);
export type { Told, ToldStep } from './readme';
export { promptOf, readmeOf } from './readme';
