import type { ChildProcess } from 'node:child_process';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import type { LicencePayload } from '@/core/onprem/licence';
import { parseManifest, releaseWarnings } from '@/core/onprem/release';
import { parseReportFile, reportSchema } from '@/core/onprem/report';
import { progressSchema } from '@/core/onprem/upgrade';
import { compareVersions } from '@/core/onprem/version';
import type { CheckReply } from '@/services/onprem/checkin';
import { fingerprintOf, kidOf, newKeyPair, signLicence, spkiOf } from '@/services/onprem/crypto';
import { tarOf } from '@/services/onprem/tar';

const PUBLIC = path.join(process.cwd(), 'public');
const TOOL = readFileSync(path.join(PUBLIC, 'wizmoni-onprem.sh'), 'utf8');
const has = (...names: string[]) => names.every((name) => spawnSync('sh', ['-c', `command -v ${name}`]).status === 0);
const ready = process.platform !== 'win32' && has('sh', 'openssl', 'awk', 'tar', 'curl', 'cut', 'sed');

const DOCKER = `#!/bin/sh
held() { awk -v ref="$1" '$1 == ref { print $2; exit }' "$STUB/images"; }
drop() { awk -v ref="$1" '$1 != ref' "$STUB/images" >"$STUB/images.new"; mv "$STUB/images.new" "$STUB/images"; }
keep() { drop "$1"; printf '%s %s\\n' "$1" "$2" >>"$STUB/images"; }
touch "$STUB/images"
if [ "$1" = --config ]; then shift 2; fi
printf '%s\\n' "$*" >>"$STUB/calls"
for last in "$@"; do :; done
case $1 in
  info | context) ;;
  version) echo 28.0.4 ;;
  login) cat >"$STUB/password" ;;
  ps) cat "$STUB/containers" 2>/dev/null ;;
  pull)
    id=$(awk -v ref="$last" '$1 == ref { print $2; exit }' "$STUB/registry" 2>/dev/null)
    if [ -z "$id" ]; then echo "cannot pull $last" >&2; exit 1; fi
    keep "$last" "$id"
    ;;
  tag) id=$(held "$2"); keep "$3" "\${id:-$2}" ;;
  image)
    id=$(held "$last")
    [ -n "$id" ] || id=$(awk -v id="$last" '$2 == id { print $2; exit }' "$STUB/images")
    [ -n "$id" ] && echo "$id"
    ;;
  rmi) drop "$last" ;;
  load) while read -r ref id; do keep "$ref" "$id"; done <"$last" ;;
  save)
    file=$3
    shift 3
    for ref in "$@"; do printf '%s %s\\n' "$ref" "$(held "$ref")"; done >"$file"
    ;;
  buildx) if [ "$2" = imagetools ]; then cat "$STUB/raw/\${last##*:}"; fi ;;
  logs) echo "last words of $last" ;;
  inspect)
    case $* in
      *Config.Image*) ref=registry.example.test/orders/api:\${last#id-}; printf '%s %s\\n' "$ref" "$(held "$ref")" ;;
      *) echo 'connection refused' ;;
    esac
    ;;
  stop) sed 's/|running|.*/|exited|Exited (0) 1 second ago/' "$STUB/containers" >"$STUB/containers.new"; mv "$STUB/containers.new" "$STUB/containers" ;;
  compose)
    if [ "$2" = version ]; then echo 5.0.0; exit 0; fi
    tag=$(sed -n 's/^IMAGE_TAG=//p' .env 2>/dev/null)
    tag=\${tag:-1.5.0}
    if [ -z "$(held "registry.example.test/orders/api:$tag")" ]; then echo "pull access denied for $tag" >&2; exit 1; fi
    if grep -qx "$tag" "$STUB/broken" 2>/dev/null; then echo 'port is already allocated' >&2; exit 1; fi
    health=healthy
    if grep -qx "$tag" "$STUB/sick" 2>/dev/null; then health=unhealthy; fi
    printf '%s|False|id-%s|api|running|Up 3 seconds (%s)\\n' "$(pwd -P)" "$tag" "$health" >"$STUB/containers"
    ;;
esac
`;

const licenceKey = newKeyPair();
const nextLicenceKey = newKeyPair();
const releaseKey = newKeyPair();
const nextReleaseKey = newKeyPair();
const stranger = newKeyPair();
const LK = kidOf(licenceKey.publicKey, 'licence');
const LK2 = kidOf(nextLicenceKey.publicKey, 'licence');
const RK = kidOf(releaseKey.publicKey, 'release');
const RK2 = kidOf(nextReleaseKey.publicKey, 'release');
const wire = (kid: string, key: { publicKey: string }) => ({ kid, spki: spkiOf(key.publicKey) });
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const text = (value: string) => new Uint8Array(Buffer.from(value));

const payload = (rest: Partial<LicencePayload> = {}): LicencePayload => ({ iss: 'orders-suite', sub: 'inst-1', jti: 'LIC-AAAA-BBBB-CCCC', iat: 1, customer: 'Örnek Şirket', plan: 'standard', starts: '2026-01-01T00:00:00Z', expires: '2099-01-01T23:59:59Z', updatesUntil: '2099-01-01T23:59:59Z', servers: 2, machines: [], limits: { users: 250 }, features: ['sso'], ...rest });
const licence = (rest: Partial<LicencePayload> = {}) => signLicence(payload(rest), LK, licenceKey.privateKey);

interface Image {
  ref: string;
  raw: string;
  digest: string;
  config: string;
}

function imageOf(version: string): Image {
  const config = `sha256:${sha(`config of ${version}`)}`;
  const raw = JSON.stringify({ schemaVersion: 2, config: { digest: config }, layers: [] });
  return { ref: 'registry.example.test/orders/api', raw, digest: `sha256:${sha(raw)}`, config };
}

interface Release {
  version: string;
  image: Image;
  manifest: string;
  signature: string;
  bundle: Uint8Array;
}

function releaseOf(version: string, { files = {}, signer = releaseKey, ...rest }: { files?: Record<string, string>; signer?: typeof releaseKey } & Record<string, unknown> = {}): Release {
  const image = imageOf(version);
  const bundle = gzipSync(
    tarOf(
      Object.entries({ 'compose.yaml': `# ${version}\n`, 'scripts/migrate.sh': '#!/bin/sh\necho "$WIZMONI_FROM>$WIZMONI_TO as $WIZMONI_ROLE" >>migrations.txt\n', ...files }).map(([name, data]) => ({ name, data: text(data), mode: name.endsWith('.sh') ? 0o755 : 0o644 })),
      0,
    ),
  );
  const manifest = JSON.stringify(
    {
      format: 1,
      product: 'orders-suite',
      version,
      kind: 'feature',
      released: '2026-12-01',
      reversible: true,
      images: [{ name: 'api', ref: image.ref, digest: image.digest, tag: version, roles: [] }],
      bundle: { sha256: sha(bundle) },
      env: { IMAGE_TAG: version },
      steps: [
        { name: 'Update the files', do: 'files' },
        { name: 'Migrate the data', run: 'scripts/migrate.sh', once: true },
        { name: 'Start the new version', do: 'up' },
      ],
      health: { seconds: 10 },
      notes: { en: `What is new in ${version}`, tr: `${version} ile gelenler` },
      ...rest,
    },
    null,
    2,
  );
  return { version, image, manifest, signature: sign('sha256', Buffer.from(manifest), signer.privateKey).toString('base64'), bundle: new Uint8Array(bundle) };
}

const profile = (rest: Record<string, unknown> = {}) => ({
  kind: 'wizmoni-onprem-setup',
  installation: { id: 'inst-1', customer: 'Örnek Şirket', product: 'orders-suite', name: 'Orders Suite', language: 'en' },
  servers: [{ id: 'srv-1', name: 'app-1', role: 'app' }],
  keys: { licence: [wire(LK, licenceKey)], release: [wire(RK, releaseKey)] },
  ...rest,
});

function packageOf(release: Release | null, { setup = profile(), token = licence() }: { setup?: unknown; token?: string } = {}): Uint8Array {
  return tarOf([
    { name: 'installation.json', data: text(JSON.stringify(setup)) },
    { name: 'wizmoni-onprem.sh', data: text(TOOL), mode: 0o755 },
    { name: 'licence.jwt', data: text(`${token}\n`) },
    ...(release ? [{ name: 'release.json', data: text(release.manifest) }, { name: 'release.json.sig', data: text(`${release.signature}\n`) }, { name: 'bundle.tar.gz', data: release.bundle }] : []),
  ]);
}

const roots: string[] = [];

interface World {
  root: string;
  app: string;
  usb: string;
  stub: string;
  run: (args: string[], env?: Record<string, string>) => Promise<{ code: number; out: string }>;
  tool: (...args: string[]) => Promise<{ code: number; out: string }>;
  start: (...args: string[]) => { child: ChildProcess; ended: Promise<{ code: number | null; out: string }> };
  read: (name: string) => string;
  offer: (release: Release) => void;
  hold: (version: string) => void;
  prune: (version: string) => void;
}

function world(): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'wizmoni-tool-')));
  roots.push(root);
  const [app, usb, stub, bin, temp] = ['app', 'usb', 'stub', 'bin', 'tmp'].map((name) => path.join(root, name));
  for (const folder of [app, usb, path.join(stub, 'raw'), bin, temp]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  writeFileSync(path.join(app, 'wizmoni-onprem.sh'), TOOL, { mode: 0o755 });
  const setting = { PATH: `${bin}:${process.env.PATH}`, HOME: root, TMPDIR: temp, LANG: 'C', STUB: stub, NODE_ENV: 'test' as const };
  const images = path.join(stub, 'images');
  const run: World['run'] = (args, env = {}) =>
    new Promise((resolve) => {
      execFile('sh', args, { cwd: app, env: { ...setting, ...env } }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: `${stdout}${stderr}` }));
    });
  return {
    root,
    app,
    usb,
    stub,
    run,
    tool: (...args) => run(['wizmoni-onprem.sh', ...args]),
    start: (...args) => {
      const child = spawn('sh', ['wizmoni-onprem.sh', ...args], { cwd: app, env: setting, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      [child.stdout, child.stderr].forEach((stream) => stream.on('data', (part: Buffer) => (out += part.toString('utf8'))));
      return { child, ended: new Promise((resolve) => child.on('close', (code) => resolve({ code, out }))) };
    },
    hold: (version) => writeFileSync(images, `registry.example.test/orders/api:${version} ${imageOf(version).digest}\n`, { flag: 'a' }),
    prune: (version) => {
      const { digest, config } = imageOf(version);
      const kept = readFileSync(images, 'utf8').split('\n').filter((line) => line && !line.endsWith(` ${digest}`) && !line.endsWith(` ${config}`));
      writeFileSync(images, kept.map((line) => `${line}\n`).join(''));
    },
    read: (name) => (existsSync(path.join(app, name)) ? readFileSync(path.join(app, name), 'utf8') : ''),
    offer: ({ image, version }) => {
      writeFileSync(path.join(stub, 'raw', image.digest.slice(7)), image.raw);
      writeFileSync(path.join(stub, 'registry'), `${image.ref}@${image.digest} ${image.digest}\n`, { flag: 'a' });
      expect(parseManifest(releaseOf(version).manifest)).toMatchObject({ manifest: { version } });
    },
  };
}

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  bearer: string;
}

interface Vendor {
  url: string;
  calls: Call[];
  reply: CheckReply;
  answers: Map<string, { status: number; body: unknown }>;
  releases: Map<string, Release>;
  of: (path: string) => Call[];
}

const servers: (() => void)[] = [];

const checkReply = (rest: Partial<CheckReply> = {}): CheckReply => ({
  installation: { id: 'inst-1', customer: 'Örnek Şirket', product: 'orders-suite', name: 'Orders Suite', language: 'en' },
  server: { id: 'srv-1', name: 'app-1', role: 'app', version: null },
  licence: null,
  withdrawn: false,
  keys: { licence: [wire(LK, licenceKey)] },
  offer: { version: null, fresh: null, target: null, newest: null, blocked: null, kind: null, security: null, deadline: null, downtime: null, notes: '' },
  task: null,
  planned: null,
  status: '{"version":"1.5.0"}',
  every: 300,
  ...rest,
});

const bodyOf = async (request: IncomingMessage): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};

async function vendor(): Promise<Vendor> {
  const state: Vendor = { url: '', calls: [], reply: checkReply(), answers: new Map(), releases: new Map(), of: (wanted) => state.calls.filter((call) => call.path === wanted) };
  const server = createServer((request, response) => {
    void bodyOf(request).then((body) => {
      const at = (request.url ?? '').replace('/api/onprem/', '');
      state.calls.push({ method: request.method ?? '', path: at, body: body ? (JSON.parse(body) as Record<string, unknown>) : null, bearer: (request.headers.authorization ?? '').replace('Bearer ', '') });
      const json = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      const set = state.answers.get(at);
      if (set) return void json(set.status, set.body);
      if (at === 'enroll') return void json(200, { ...state.reply, token: 'wzs_secret', keys: { ...state.reply.keys, release: [wire(RK, releaseKey)] } });
      if (at === 'check') return void json(200, state.reply);
      if (at === 'registry') return void json(200, { login: { host: 'registry.example.test', username: 'oauth2accesstoken', password: 'short-lived' } });
      if (at === 'runs') return void json(200, { id: 'run-1', turn: true, waitFor: null, before: [] });
      if (at.startsWith('runs/')) return void json(200, { ok: true });
      const [, version, file] = at.split('/');
      const release = state.releases.get(version);
      if (!release) return void json(404, { error: 'No such release.', code: 'missing' });
      response.writeHead(200).end(file === 'release.json' ? release.manifest : file === 'release.json.sig' ? release.signature : Buffer.from(release.bundle));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(() => server.close());
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return state;
}

afterAll(() => {
  servers.forEach((close) => close());
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }));
});

const WAIT = 90_000;

describe.skipIf(!ready).concurrent('the tool on the customer server', () => {
  it('reads JSON, licences and versions the way wizmoni does', { timeout: WAIT }, async () => {
    const place = world();
    writeFileSync(path.join(place.root, 'lib.sh'), TOOL.slice(0, TOOL.indexOf('\nCOMMAND=') + 1));
    const flat = (value: unknown, at = ''): string[] => {
      if (value === null) return [];
      if (Array.isArray(value)) return [...value.flatMap((item, index) => flat(item, `${at}/${index}`)), `${at}/#\t${value.length}`];
      if (typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => flat(item, at ? `${at}/${key}` : key));
      return [`${at}\t${typeof value === 'string' ? value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\t', '\\t').replaceAll('\r', '\\r') : JSON.stringify(value)}`];
    };
    const docs = [{}, { a: [], b: {}, c: null, d: false, e: -1.5 }, { text: 'Ş "x" \\ / 😀 %s $x `id`\n\tend\r', nested: [{ a: [1, [2, { b: 'x' }]] }, 'y'] }, JSON.parse(releaseOf('1.6.0', { notes: { en: 'Line "one"\n'.repeat(300), tr: 'Satır\n'.repeat(300) } }).manifest) as unknown];
    const broken = ['', '{', '{"a":1', '{"a":1}}', '["a"]', '{"a":tru}', '{"a":1,}', '{"a":"x\ny"}', '{"a":1,"a":2}', '{"a/b":1}', '{"a":"\\x"}', '{"a" 1}', '{"a":[1,2}', '{"a":"open'];
    const good = licence();
    const [head, body, seal] = good.split('.');
    const tokens: [string, number][] = [
      [good, 0],
      [signLicence(payload(), LK, stranger.privateKey), 1],
      [signLicence(payload(), 'lk-other', licenceKey.privateKey), 2],
      [signLicence(payload(), `../licence/${LK}`, licenceKey.privateKey), 1],
      [licence({ sub: 'inst-2' }), 3],
      [licence({ iss: 'other' }), 3],
      [`${head}.${Buffer.from(JSON.stringify(payload({ servers: 99 }))).toString('base64url')}.${seal}`, 1],
      [`${Buffer.from(JSON.stringify({ alg: 'none', kid: LK })).toString('base64url')}.${body}.`, 1],
      [`${head}.${body}`, 1],
      ['', 1],
    ];
    const versions: [string, string][] = [['1.0.0', '1.0.0'], ['1.10.0', '1.9.9'], ['2.0.0', '10.0.0'], ['1.0.0-rc.1', '1.0.0'], ['1.0.0-rc.2', '1.0.0-rc.10'], ['1.0.0-alpha.1', '1.0.0-alpha'], ['1.0.0-1', '1.0.0-a']];
    const data = path.join(place.root, 'data');
    mkdirSync(data);
    docs.forEach((doc, index) => writeFileSync(path.join(data, `${index}.json`), index % 2 ? JSON.stringify(doc) : `\r\n${JSON.stringify(doc, null, 2)}\n`));
    broken.forEach((doc, index) => writeFileSync(path.join(data, `broken-${index}.txt`), doc));
    tokens.forEach(([token], index) => writeFileSync(path.join(data, `${index}.jwt`), token));
    writeFileSync(path.join(data, 'spki'), spkiOf(licenceKey.publicKey));
    writeFileSync(
      path.join(place.root, 'drive.sh'),
      `. "$1/lib.sh"
cd "$1/data"
APP=$1/app; STATE=$1/state; TMP=$1/work
mkdir -p "$STATE/keys/licence" "$TMP"
conf_set installation inst-1; conf_set product orders-suite
write_key "$(cat spki)" "$STATE/keys/licence/${LK}.pem"
for n in ${docs.map((_, index) => index).join(' ')}; do flatten "$n.json" >"$n.out" || echo "refused $n"; done
for n in ${broken.map((_, index) => index).join(' ')}; do if flatten "broken-$n.txt" >/dev/null 2>&1; then echo "accepted broken $n"; fi; done
for n in ${tokens.map((_, index) => index).join(' ')}; do licence_open "$n.jwt"; echo "licence $n $?"; done
${versions.map(([a, b]) => `echo "version ${a} ${b} $(compare ${a} ${b})"`).join('\n')}
echo "print $(fingerprint "$STATE/keys/licence/${LK}.pem")"
`,
    );
    const { out } = await place.run([path.join(place.root, 'drive.sh'), place.root]);
    expect(out.trim().split('\n')).toEqual([...tokens.map(([, code], index) => `licence ${index} ${code}`), ...versions.map(([a, b]) => `version ${a} ${b} ${Math.sign(compareVersions(a, b))}`), `print ${fingerprintOf(licenceKey.publicKey)}`]);
    docs.forEach((doc, index) => expect(readFileSync(path.join(data, `${index}.out`), 'utf8')).toBe(flat(doc).map((line) => `${line}\n`).join('')));
  });

  it('installs, upgrades and goes back in a closed network, from files alone', { timeout: WAIT }, async () => {
    const [desk, site] = [world(), world()];
    const [first, second] = [releaseOf('1.6.0'), releaseOf('1.7.0', { files: { 'extra.conf': 'new\n' }, env: { IMAGE_TAG: '1.7.0', NEW_FLAG: 'on' } })];
    for (const release of [first, second]) {
      desk.offer(release);
      writeFileSync(path.join(desk.app, `orders-${release.version}.tar`), packageOf(release));
      expect(await desk.tool('pack', `orders-${release.version}.tar`)).toMatchObject({ code: 0 });
      cpSync(path.join(desk.app, `orders-${release.version}-images.tar`), path.join(site.usb, `${release.version}.tar`));
    }
    writeFileSync(path.join(site.usb, 'setup.tar'), packageOf(null));
    writeFileSync(path.join(site.usb, 'without-images.tar'), packageOf(first));

    const setup = await site.tool('setup', `${site.usb}/setup.tar`);
    expect(setup.out).toContain(fingerprintOf(releaseKey.publicKey));
    expect(setup.out).toContain('LIC-AAAA-BBBB-CCCC');
    expect(statSync(path.join(site.app, '.wizmoni-onprem')).mode & 0o777).toBe(0o700);

    const bare = await site.tool('install', '--bundle', `${site.usb}/without-images.tar`, '--yes');
    expect(bare).toMatchObject({ code: 1, out: expect.stringContaining('-images.tar') });
    expect(bare.out).toContain('Nothing was installed');

    expect(await site.tool('install', '--bundle', `${site.usb}/1.6.0.tar`, '--yes')).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.6.0 is running.') });
    expect([site.read('.env'), site.read('compose.yaml'), site.read('migrations.txt')]).toEqual(['IMAGE_TAG=1.6.0\n', '# 1.6.0\n', '>1.6.0 as app\n']);

    writeFileSync(path.join(site.app, '.env'), 'DB_PASSWORD=mine\nIMAGE_TAG=1.6.0\n');
    expect(await site.tool('upgrade', '--bundle', `${site.usb}/1.7.0.tar`, '--yes')).toMatchObject({ code: 0 });
    expect([site.read('.env'), site.read('compose.yaml'), site.read('extra.conf')]).toEqual(['DB_PASSWORD=mine\nIMAGE_TAG=1.7.0\nNEW_FLAG=on\n', '# 1.7.0\n', 'new\n']);

    expect(await site.tool('report', 'report.json')).toMatchObject({ code: 0 });
    expect(parseReportFile(site.read('report.json'))).toMatchObject({ installation: 'inst-1', server: 'srv-1', version: '1.7.0', previous: '1.6.0', licence: 'LIC-AAAA-BBBB-CCCC', services: [{ name: 'api', state: 'running', health: 'healthy', code: null }] });
    expect(site.read('report.json')).not.toContain('mine');

    expect(await site.tool('rollback', '--yes')).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.6.0 is running.') });
    expect([site.read('.env'), site.read('compose.yaml'), existsSync(path.join(site.app, 'extra.conf'))]).toEqual(['DB_PASSWORD=mine\nIMAGE_TAG=1.6.0\n', '# 1.6.0\n', false]);
    expect(await site.tool('rollback', '--yes')).toMatchObject({ code: 1 });
  });

  it('changes nothing for a package that is not what was signed', { timeout: WAIT }, async () => {
    const site = world();
    const [now, next] = [releaseOf('1.6.0'), releaseOf('1.7.0')];
    const carry = (name: string, release: Release, id: string, rest: Parameters<typeof packageOf>[1] = {}) => {
      const folder = path.join(site.root, name);
      mkdirSync(folder);
      writeFileSync(path.join(site.usb, `${name}.part`), packageOf(release, rest));
      spawnSync('tar', ['-xf', path.join(site.usb, `${name}.part`), '-C', folder]);
      writeFileSync(path.join(folder, 'images.tar'), `${release.image.ref}:${release.version} ${id}\n`);
      mkdirSync(path.join(folder, 'images'));
      writeFileSync(path.join(folder, 'images', 'api.json'), release.image.raw);
      spawnSync('tar', ['-cf', path.join(site.usb, `${name}.tar`), '-C', folder, '.']);
      return `${site.usb}/${name}.tar`;
    };
    writeFileSync(path.join(site.usb, 'setup.tar'), packageOf(null));
    await site.tool('setup', `${site.usb}/setup.tar`);
    expect(await site.tool('install', '--bundle', carry('now', now, now.image.config), '--yes')).toMatchObject({ code: 0 });
    const state = () => [site.read('.env'), site.read('compose.yaml'), site.read('.wizmoni-onprem/config').split('\n').filter((line) => !line.startsWith('change_')).sort()];
    const before = state();
    const tries: [string, string, string][] = [
      ['a changed manifest', carry('manifest', { ...next, manifest: next.manifest.replace('"feature"', '"security"') }, next.image.digest), 'signature'],
      ['a manifest of a stranger', carry('stranger', releaseOf('1.7.0', { signer: stranger }), next.image.digest), 'signature'],
      ['changed files', carry('files', { ...next, bundle: new Uint8Array([...next.bundle, 1]) }, next.image.digest), 'files of this release cannot be verified'],
      ['another image', carry('image', next, now.image.digest), 'is not the signed one'],
      ['another installation', carry('other', next, next.image.digest, { setup: profile({ installation: { ...profile().installation, id: 'inst-2' } }) }), 'another installation'],
      ['an older version', carry('older', releaseOf('1.5.0'), next.image.digest), 'is not newer than 1.6.0'],
      ['a version it cannot be installed on', carry('gap', releaseOf('1.9.0', { from: '1.8.0' }), next.image.digest), 'Install 1.8.0 first'],
      ['a version after the right to updates', carry('late', releaseOf('1.7.0', { released: '2099-06-01' }), next.image.digest), 'your right to updates ended'],
      ['a step without its script', carry('script', releaseOf('1.7.0', { steps: [{ name: 'Convert', run: 'scripts/convert.sh' }] }), next.image.digest), 'scripts/convert.sh, which is not among its files'],
      ['a start script that is nowhere', carry('start', releaseOf('1.7.0', { start: 'scripts/up.sh' }), next.image.digest), 'scripts/up.sh, which is not among its files'],
      ['a licence folder in the files', carry('inside', releaseOf('1.7.0', { files: { 'licence/licence.jwt': 'x' } }), next.image.digest), 'files of this release cannot be verified'],
    ];
    for (const [what, file, says] of tries) {
      const result = await site.tool('upgrade', '--bundle', file, '--yes');
      expect([what, result.code, result.out.includes(says) || result.out]).toEqual([what, 1, true]);
    }
    expect(state()).toEqual(before);
    expect(await site.tool('upgrade', '--bundle', carry('right', next, next.image.config), '--yes')).toMatchObject({ code: 0 });
  });

  it('returns by itself when the new version is not healthy, and keeps the reason on the server', { timeout: WAIT }, async () => {
    const [site, seller] = [world(), await vendor()];
    const [now, next] = [releaseOf('1.6.0'), releaseOf('1.7.0', { files: { 'extra.conf': 'new\n' } })];
    [now, next].forEach((release) => (site.offer(release), seller.releases.set(release.version, release)));
    seller.reply = checkReply({ licence: { serial: 'LIC-AAAA-BBBB-CCCC', token: licence() }, offer: { ...checkReply().offer, fresh: '1.6.0', newest: '1.6.0' } });
    expect(await site.tool('enroll', seller.url, 'ABCD-EFGH')).toMatchObject({ code: 0 });
    expect(await site.tool('install', '--yes')).toMatchObject({ code: 0 });
    writeFileSync(path.join(site.app, '.env'), 'DB_PASSWORD=mine\nIMAGE_TAG=1.6.0\n');
    writeFileSync(path.join(site.stub, 'sick'), '1.7.0\n');
    seller.reply = checkReply({ offer: { ...checkReply().offer, version: '1.7.0', target: '1.7.0', newest: '1.7.0' } });
    seller.calls.length = 0;

    const failed = await site.tool('upgrade', '--yes');
    expect(failed).toMatchObject({ code: 1, out: expect.stringContaining('Version 1.6.0 is running again.') });
    expect([site.read('.env'), site.read('compose.yaml'), existsSync(path.join(site.app, 'extra.conf'))]).toEqual(['DB_PASSWORD=mine\nIMAGE_TAG=1.6.0\n', '# 1.6.0\n', false]);

    const said = seller.of('runs/run-1').map((call) => call.body);
    said.forEach((body) => expect(progressSchema.safeParse(body).success).toBe(true));
    expect(said.at(-1)).toMatchObject({ state: 'rolledback', reason: 'health' });
    const logs = readdirSync(path.join(site.app, '.wizmoni-onprem', 'log'));
    const kept = logs.map((name) => site.read(`.wizmoni-onprem/log/${name}`)).join('');
    expect(kept).toContain('last words of id-1.7.0');
    expect(kept).toContain('connection refused');
    expect(JSON.stringify(seller.calls)).not.toMatch(/last words|connection refused|mine/);
  });

  it('goes back only when the images are there, and never leaves a half way', { timeout: WAIT }, async () => {
    const [desk, site] = [world(), world()];
    const [first, second] = [releaseOf('1.6.0'), releaseOf('1.7.0', { files: { 'extra.conf': 'new\n' } })];
    for (const release of [first, second]) {
      desk.offer(release);
      writeFileSync(path.join(desk.app, `${release.version}.tar`), packageOf(release));
      await desk.tool('pack', `${release.version}.tar`);
      cpSync(path.join(desk.app, `${release.version}-images.tar`), path.join(site.usb, `${release.version}.tar`));
    }
    writeFileSync(path.join(site.usb, 'without-images.tar'), packageOf(first));
    await site.tool('setup', `${site.usb}/without-images.tar`);
    for (const release of [first, second]) expect(await site.tool(release === first ? 'install' : 'upgrade', '--bundle', `${site.usb}/${release.version}.tar`, '--yes')).toMatchObject({ code: 0 });
    const files = () => [site.read('.env'), site.read('compose.yaml'), site.read('extra.conf'), site.read('.wizmoni-onprem/config').split('\n').filter((line) => /^(version|previous|change)=/.test(line)).sort()];
    const now = ['IMAGE_TAG=1.7.0\n', '# 1.7.0\n', 'new\n', ['change=', 'previous=1.6.0', 'version=1.7.0']];
    expect((await site.tool('status')).out).toContain('1.6.0 (rollback is possible)');

    writeFileSync(path.join(site.stub, 'broken'), '1.6.0\n');
    const broken = await site.tool('rollback', '--yes');
    expect(broken).toMatchObject({ code: 1, out: expect.stringContaining('Version 1.7.0 is running again.') });
    expect(broken.out).toContain('port is already allocated');
    expect(files()).toEqual(now);
    rmSync(path.join(site.stub, 'broken'));

    site.prune('1.6.0');
    expect((await site.tool('status')).out).toContain('its images were removed');
    for (const [args, says] of [
      [[], 'Nothing was changed'],
      [['--bundle', `${site.usb}/1.7.0.tar`], 'Going back needs the package of 1.6.0'],
      [['--bundle', `${site.usb}/without-images.tar`], 'This package holds no images'],
    ] as const) {
      expect(await site.tool('rollback', '--yes', ...args)).toMatchObject({ code: 1, out: expect.stringContaining(says) });
      expect(files()).toEqual(now);
      expect(existsSync(path.join(site.app, '.wizmoni-onprem', 'present'))).toBe(false);
    }
    expect(await site.tool('rollback', '--yes', '--bundle', `${site.usb}/1.6.0.tar`)).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.6.0 is running.') });
    expect(files()).toEqual(['IMAGE_TAG=1.6.0\n', '# 1.6.0\n', '', ['change=', 'previous=', 'version=1.6.0']]);
  });

  it('tells the start script which version to start, on the way back as well', { timeout: WAIT }, async () => {
    const [desk, site] = [world(), world()];
    const up = '#!/bin/sh\necho "$WIZMONI_FROM>$WIZMONI_TO" >>starts.txt\necho "IMAGE_TAG=$WIZMONI_TO" >.env\ndocker compose up -d\n';
    for (const version of ['1.6.0', '1.7.0']) {
      const release = releaseOf(version, { start: 'scripts/up.sh', env: {}, files: { 'scripts/up.sh': up } });
      desk.offer(release);
      writeFileSync(path.join(desk.app, `${version}.tar`), packageOf(release));
      await desk.tool('pack', `${version}.tar`);
      cpSync(path.join(desk.app, `${version}-images.tar`), path.join(site.usb, `${version}.tar`));
    }
    await site.tool('setup', `${site.usb}/1.6.0.tar`);
    const attempt = async (broken: string, ...args: string[]) => {
      writeFileSync(path.join(site.stub, 'broken'), `${broken}\n`);
      writeFileSync(path.join(site.app, 'starts.txt'), '');
      const { code, out } = await site.tool(...args, '--yes');
      return [code, /Version (\S+) is running/.exec(out)?.[1], readFileSync(path.join(site.stub, 'containers'), 'utf8').split('|')[2], site.read('starts.txt').trim().split('\n')];
    };
    const upgrade = ['upgrade', '--bundle', `${site.usb}/1.7.0.tar`];

    expect(await attempt('', 'install', '--bundle', `${site.usb}/1.6.0.tar`)).toEqual([0, '1.6.0', 'id-1.6.0', ['>1.6.0']]);
    expect(await attempt('1.7.0', ...upgrade)).toEqual([1, '1.6.0', 'id-1.6.0', ['1.6.0>1.7.0', '1.7.0>1.6.0']]);
    expect(await attempt('', ...upgrade)).toEqual([0, '1.7.0', 'id-1.7.0', ['1.6.0>1.7.0']]);
    expect(await attempt('1.6.0', 'rollback')).toEqual([1, '1.7.0', 'id-1.7.0', ['1.7.0>1.6.0', '1.6.0>1.7.0']]);
    expect(await attempt('', 'rollback')).toEqual([0, '1.6.0', 'id-1.6.0', ['1.7.0>1.6.0']]);
  });

  it('takes the images of the previous version from the registry again', { timeout: WAIT }, async () => {
    const [site, seller] = [world(), await vendor()];
    const [now, next] = [releaseOf('1.6.0'), releaseOf('1.7.0')];
    [now, next].forEach((release) => (site.offer(release), seller.releases.set(release.version, release)));
    seller.reply = checkReply({ licence: { serial: 'LIC-AAAA-BBBB-CCCC', token: licence() }, offer: { ...checkReply().offer, fresh: '1.6.0', version: '1.7.0', target: '1.7.0', newest: '1.7.0' } });
    await site.tool('enroll', seller.url, 'ABCD-EFGH');
    await site.tool('install', '--yes');
    expect(await site.tool('upgrade', '--yes')).toMatchObject({ code: 0 });
    site.prune('1.6.0');

    seller.answers.set('registry', { status: 409, body: { error: 'A valid licence is needed.', code: 'licenceNeeded' } });
    seller.calls.length = 0;
    const refused = await site.tool('rollback', '--yes');
    expect(refused).toMatchObject({ code: 1, out: expect.stringContaining('A valid licence is needed.') });
    expect(site.read('.env')).toBe('IMAGE_TAG=1.7.0\n');
    expect(seller.of('runs/run-1').at(-1)?.body).toMatchObject({ state: 'failed', reason: 'images' });

    seller.answers.clear();
    seller.calls.length = 0;
    expect(await site.tool('rollback', '--yes')).toMatchObject({ code: 0 });
    expect(site.read('.env')).toBe('IMAGE_TAG=1.6.0\n');
    expect(seller.of('runs/run-1').map((call) => [call.body?.step, call.body?.stepState, call.body?.state])).toEqual([['Images', 'running', 'running'], ['Images', 'done', 'running'], ['Going back', 'running', 'running'], ['Going back', 'done', 'running'], [undefined, undefined, 'done']]);
  });

  it('upgrades a connected server from a package when it cannot reach the image registry', { timeout: WAIT }, async () => {
    const [desk, site, seller] = [world(), world(), await vendor()];
    for (const release of [releaseOf('1.6.0'), releaseOf('1.7.0')]) {
      desk.offer(release);
      seller.releases.set(release.version, release);
      writeFileSync(path.join(desk.app, `${release.version}.tar`), packageOf(release));
      expect(await desk.tool('pack', `${release.version}.tar`)).toMatchObject({ code: 0 });
      cpSync(path.join(desk.app, `${release.version}-images.tar`), path.join(site.usb, `${release.version}.tar`));
    }
    seller.reply = checkReply({ licence: { serial: 'LIC-AAAA-BBBB-CCCC', token: licence() }, offer: { ...checkReply().offer, fresh: '1.6.0', version: '1.7.0', target: '1.7.0', newest: '1.7.0' } });
    expect(await site.tool('enroll', seller.url, 'ABCD-EFGH')).toMatchObject({ code: 0 });

    expect(await site.tool('install', '--yes')).toMatchObject({ code: 1, out: expect.stringContaining('Nothing was installed') });
    expect(await site.tool('install', '--yes', '--bundle', `${site.usb}/1.6.0.tar`)).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.6.0 is running.') });

    seller.calls.length = 0;
    expect(await site.tool('upgrade', '--yes', '--bundle', `${site.usb}/1.7.0.tar`)).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.7.0 is running.') });
    expect(site.read('.env')).toBe('IMAGE_TAG=1.7.0\n');
    expect(seller.calls).toEqual([]);
    expect(await site.tool('check', '--quiet')).toMatchObject({ code: 0 });
    expect(seller.of('check').at(-1)?.body).toMatchObject({ version: '1.7.0', previous: '1.6.0', licence: 'LIC-AAAA-BBBB-CCCC' });
  });

  it('puts the running version back when it is stopped, cut off or killed on the way', { timeout: WAIT }, async () => {
    const slow = { files: { 'scripts/migrate.sh': '#!/bin/sh\ntouch reached\nsleep "$(cat pause)"\n' } };
    const before = async (pause: string) => {
      const [site, seller] = [world(), await vendor()];
      const releases = [releaseOf('1.5.0'), releaseOf('1.6.0'), releaseOf('1.7.0', slow)];
      releases.forEach((release) => (site.offer(release), seller.releases.set(release.version, release)));
      const offer = (version: string | null) => (seller.reply = checkReply({ licence: { serial: 'LIC-AAAA-BBBB-CCCC', token: licence() }, offer: { ...checkReply().offer, fresh: '1.5.0', version, target: version, newest: '1.7.0' } }));
      offer('1.6.0');
      await site.tool('enroll', seller.url, 'ABCD-EFGH');
      await site.tool('install', '--yes');
      expect(await site.tool('upgrade', '--yes')).toMatchObject({ code: 0 });
      offer('1.7.0');
      seller.calls.length = 0;
      writeFileSync(path.join(site.app, 'pause'), pause);
      const { child, ended } = site.start('upgrade', '--yes');
      while (!existsSync(path.join(site.app, 'reached'))) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(site.read('.env')).toBe('IMAGE_TAG=1.7.0\n');
      const signal = (name: NodeJS.Signals) => {
        process.kill(-(child.pid ?? 0), name);
        return ended;
      };
      return { site, seller, signal, told: () => seller.of('runs/run-1').at(-1)?.body };
    };
    const [stopped, cut, killed, undone] = await Promise.all([before('60'), before('1'), before('60'), before('60')]);

    const [ended, finished] = await Promise.all([stopped.signal('SIGINT'), cut.signal('SIGHUP'), killed.signal('SIGKILL'), undone.signal('SIGKILL')]);
    expect(ended).toMatchObject({ code: 1, out: expect.stringContaining('Version 1.6.0 is running again.') });
    expect(ended.out).toContain('Stopped before the end.');
    expect(ended.out).not.toContain('failed with code');
    expect(stopped.site.read('.env')).toBe('IMAGE_TAG=1.6.0\n');
    expect(stopped.told()).toMatchObject({ state: 'rolledback', reason: 'interrupted' });
    expect(finished).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.7.0 is running.') });

    expect((await killed.site.tool('status')).out).toContain('The upgrade to 1.7.0 did not finish. Run upgrade again, or rollback to start 1.6.0 again.');
    expect(await killed.site.tool('check', '--quiet')).toMatchObject({ code: 0, out: 'Moving to 1.7.0 was interrupted.\n' });
    expect([killed.site.read('.env'), killed.site.read('compose.yaml')]).toEqual(['IMAGE_TAG=1.6.0\n', '# 1.6.0\n']);
    expect(killed.told()).toMatchObject({ state: 'rolledback', reason: 'interrupted' });
    expect((await killed.site.tool('status')).out).toContain('Previous: 1.5.0');

    expect(await undone.site.tool('rollback', '--yes')).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.6.0 is running again.') });
    expect(undone.site.read('.env')).toBe('IMAGE_TAG=1.6.0\n');
    expect(await undone.site.tool('rollback', '--yes')).toMatchObject({ code: 0, out: expect.stringContaining('Version 1.5.0 is running.') });
  });

  it('returns from a version that cannot be undone only while the data is untouched', { timeout: WAIT }, async () => {
    const site = world();
    const [first, second] = [releaseOf('1.5.0'), world()];
    const step = (cause: string, rest = '') => `#!/bin/sh\nif [ -f ${cause} ]; then exit 3; fi\n${rest}`;
    const next = releaseOf('1.6.0', {
      reversible: false,
      files: { 'scripts/backup.sh': step('full', 'echo "$WIZMONI_FROM" >>"$WIZMONI_BACKUP/data"\n'), 'scripts/migrate.sh': step('locked') },
      steps: [
        { name: 'Stop', do: 'stop' },
        { name: 'Back up', run: 'scripts/backup.sh', changes: false },
        { name: 'Update the files', do: 'files' },
        { name: 'Migrate the data', run: 'scripts/migrate.sh' },
        { name: 'Start the new version', do: 'up' },
      ],
    });
    second.offer(next);
    writeFileSync(path.join(second.app, 'next.tar'), packageOf(next));
    await second.tool('pack', 'next.tar');
    cpSync(path.join(second.app, 'next-images.tar'), path.join(site.usb, 'next.tar'));
    writeFileSync(path.join(site.usb, 'setup.tar'), packageOf(null));
    writeFileSync(path.join(site.app, 'compose.yaml'), '# by hand\n');
    site.hold(first.version);
    writeFileSync(path.join(site.stub, 'containers'), `${site.app}|False|id-1.5.0|api|running|Up 3 days (healthy)\n`);
    await site.tool('setup', `${site.usb}/setup.tar`);
    await site.tool('set-version', '1.5.0');
    const upgrade = () => site.tool('upgrade', '--yes', '--bundle', `${site.usb}/next.tar`);
    const running = () => readFileSync(path.join(site.stub, 'containers'), 'utf8').split('|').slice(2, 5);

    writeFileSync(path.join(site.app, 'full'), '');
    expect(await upgrade()).toMatchObject({ code: 1, out: expect.stringContaining('Version 1.5.0 is running again.') });
    expect([running(), existsSync(path.join(site.app, '.env')), site.read('compose.yaml')]).toEqual([['id-1.5.0', 'api', 'running'], false, '# by hand\n']);
    rmSync(path.join(site.app, 'full'));

    writeFileSync(path.join(site.app, 'locked'), '');
    expect(await upgrade()).toMatchObject({ code: 1, out: expect.stringContaining('cannot be undone by going back, so nothing was reverted') });
    expect(await site.tool('rollback', '--yes')).toMatchObject({ code: 1, out: expect.stringContaining('it cannot be undone by going back') });
    expect((await site.tool('status')).out).toContain('The upgrade to 1.6.0 did not finish. Run upgrade again.');
    expect([running(), site.read('.wizmoni-onprem/backup/1.5.0/data')]).toEqual([['id-1.5.0', 'api', 'exited'], '1.5.0\n']);
    rmSync(path.join(site.app, 'locked'));

    const again = await upgrade();
    expect(again).toMatchObject({ code: 0, out: expect.stringContaining('Back up: kept from the first try') });
    expect([running(), site.read('.wizmoni-onprem/backup/1.5.0/data')]).toEqual([['id-1.6.0', 'api', 'running'], '1.5.0\n']);
    expect(await site.tool('rollback', '--yes')).toMatchObject({ code: 1, out: expect.stringContaining('There is no previous version') });
    expect((await site.tool('status')).out).not.toContain('did not finish');
  });

  it('never puts an older licence in place of a newer one because a package holds it', { timeout: WAIT }, async () => {
    const site = world();
    const release = releaseOf('1.6.0');
    site.offer(release);
    const [old, renewed, latest] = [10, 20, 30].map((iat) => licence({ iat, jti: `LIC-OF-${iat}` }));
    writeFileSync(path.join(site.usb, '10.tar'), packageOf(release, { token: old }));
    writeFileSync(path.join(site.usb, 'renewed.jwt'), renewed);
    writeFileSync(path.join(site.usb, '30.tar'), packageOf(release, { token: latest }));
    const held = () => site.read('licence/licence.jwt').trim();
    await site.tool('setup', `${site.usb}/10.tar`);
    expect(held()).toBe(old);
    await site.tool('licence', 'install', `${site.usb}/renewed.jwt`);
    expect(await site.tool('setup', `${site.usb}/10.tar`)).toMatchObject({ code: 0, out: expect.stringContaining('Licence LIC-OF-20 is installed.') });
    expect(await site.tool('install', '--yes', '--bundle', `${site.usb}/10.tar`)).toMatchObject({ code: 0 });
    expect(held()).toBe(renewed);
    await site.tool('setup', `${site.usb}/30.tar`);
    expect(held()).toBe(latest);
  });

  it('follows the vendor: licence, plan, upgrade, turns and refusals', { timeout: WAIT }, async () => {
    const [site, seller] = [world(), await vendor()];
    const [now, next] = [releaseOf('1.6.0'), releaseOf('1.7.0', { keys: [{ spki: spkiOf(nextReleaseKey.publicKey) }] })];
    [now, next].forEach((release) => (site.offer(release), seller.releases.set(release.version, release)));
    seller.reply = checkReply({ licence: { serial: 'LIC-AAAA-BBBB-CCCC', token: licence() }, offer: { ...checkReply().offer, fresh: '1.6.0', newest: '1.6.0' } });

    seller.answers.set('enroll', { status: 401, body: { error: 'The connection code is wrong.', code: 'code' } });
    expect(await site.tool('enroll', seller.url, 'WRONG')).toMatchObject({ code: 1, out: expect.stringContaining('The connection code is wrong.') });
    expect(existsSync(path.join(site.app, '.wizmoni-onprem'))).toBe(false);
    seller.answers.clear();
    expect(await site.tool('enroll', seller.url, 'abcd-efgh')).toMatchObject({ code: 0 });
    const [asked] = seller.of('enroll').slice(-1);
    expect(asked.body).toMatchObject({ code: 'abcdefgh' });
    expect(reportSchema.safeParse((asked.body as { report: unknown }).report).success).toBe(true);
    expect(statSync(path.join(site.app, '.wizmoni-onprem', 'token')).mode & 0o777).toBe(0o600);
    expect(await site.tool('install', '--yes')).toMatchObject({ code: 0 });
    expect(readFileSync(path.join(site.stub, 'password'), 'utf8')).toBe('short-lived');
    expect(readFileSync(path.join(site.stub, 'calls'), 'utf8')).not.toContain('short-lived');

    const renewed = signLicence(payload({ jti: 'LIC-NEXT' }), LK2, nextLicenceKey.privateKey);
    seller.reply = checkReply({ licence: { serial: 'LIC-NEXT', token: renewed }, keys: { licence: [wire(LK, licenceKey), wire(LK2, nextLicenceKey)] } });
    seller.calls.length = 0;
    expect(await site.tool('check')).toMatchObject({ code: 0, out: expect.stringContaining('Licence LIC-NEXT is installed.') });
    expect(seller.of('check').map((call) => call.body?.licence)).toEqual(['LIC-AAAA-BBBB-CCCC', 'LIC-NEXT']);
    expect(site.read('licence/licence.jwt').trim()).toBe(renewed);
    seller.reply = checkReply({ keys: { licence: [wire(LK2, nextLicenceKey)] } });
    await site.tool('check', '--quiet');
    expect(readdirSync(path.join(site.app, '.wizmoni-onprem', 'keys', 'licence'))).toEqual([`${LK2}.pem`]);

    seller.calls.length = 0;
    expect(await site.tool('allow-managed', 'yes')).toMatchObject({ code: 0 });
    expect(seller.of('check').at(-1)?.body).toMatchObject({ managed: true });
    const offer = { ...checkReply().offer, version: '1.7.0', target: '1.7.0', newest: '1.7.0' };
    seller.reply = checkReply({ keys: { licence: [wire(LK2, nextLicenceKey)] }, offer, planned: { version: '1.7.0', kind: 'upgrade', startsAt: '2099-01-01T19:00:00.000Z', endsAt: '2099-01-01T21:00:00.000Z', approved: true } });
    await site.tool('check', '--quiet');
    expect((await site.tool('status')).out).toMatch(/Planned: +1\.7\.0, .*starts by itself/);

    seller.answers.set('runs', { status: 200, body: { id: null, turn: false, waitFor: 'db-1', before: [] } });
    expect(await site.tool('upgrade', '--yes')).toMatchObject({ code: 3, out: expect.stringContaining('It is the turn of db-1') });
    expect(site.read('.env')).toBe('IMAGE_TAG=1.6.0\n');
    seller.answers.clear();

    seller.calls.length = 0;
    seller.reply = { ...seller.reply, planned: null, task: { id: 'run-7', kind: 'upgrade', version: '1.7.0' } };
    seller.answers.set('runs', { status: 200, body: { id: 'run-7', turn: true, waitFor: null, before: [] } });
    seller.answers.set('runs/run-7', { status: 503, body: {} });
    expect(await site.tool('check', '--quiet')).toMatchObject({ code: 0, out: '' });
    expect(site.read('.env')).toBe('IMAGE_TAG=1.7.0\n');
    expect(readdirSync(path.join(site.app, '.wizmoni-onprem', 'keys', 'release')).sort()).toEqual([`${RK}.pem`, `${RK2}.pem`].sort());

    seller.answers.clear();
    seller.calls.length = 0;
    seller.reply = checkReply({ keys: { licence: [wire(LK2, nextLicenceKey)] } });
    await site.tool('check', '--quiet');
    expect(seller.calls[0]).toMatchObject({ path: 'runs/run-7', body: { state: 'done' }, bearer: 'wzs_secret' });

    seller.answers.set('check', { status: 401, body: { error: 'The connection of this server is no longer valid.', code: 'token' } });
    seller.reply = checkReply();
    expect(await site.tool('check')).toMatchObject({ code: 1, out: expect.stringContaining('no longer valid') });
    writeFileSync(path.join(site.app, '.wizmoni-onprem', 'config'), site.read('.wizmoni-onprem/config').replace('language=en', 'language=tr'));
    expect(await site.tool('check')).toMatchObject({ code: 1, out: expect.stringContaining('Bu sunucunun bağlantısı artık geçerli değil') });
  });

  it('takes a newer tool from a signed release and never an older one', { timeout: WAIT }, async () => {
    const held = /^TOOL_VERSION=(.*)$/m.exec(TOOL)?.[1] ?? '';
    const marked = (version: string) => TOOL.replace(`TOOL_VERSION=${held}`, `TOOL_VERSION=${version}`);
    const results = await Promise.all(
      ['99.0.0', '0.0.1'].map(async (version) => {
        const site = world();
        const release = releaseOf('1.6.0', { files: { 'wizmoni-onprem.sh': marked(version) } });
        site.offer(release);
        writeFileSync(path.join(site.usb, 'one.tar'), packageOf(release));
        await site.tool('setup', `${site.usb}/one.tar`);
        const { code } = await site.tool('install', '--bundle', `${site.usb}/one.tar`, '--yes');
        return [code, /^TOOL_VERSION=(.*)$/m.exec(site.read('wizmoni-onprem.sh'))?.[1]];
      }),
    );
    expect(results).toEqual([[0, '99.0.0'], [0, held]]);
  });
});

describe.skipIf(!ready || !has('jq'))('the tool in CI', () => {
  it('prepares, signs, checks and publishes a release', { timeout: WAIT }, async () => {
    const [desk, seller] = [world(), await vendor()];
    const release = (...args: string[]) => desk.run([path.join(PUBLIC, 'wizmoni-release.sh'), ...args], { WIZMONI_RELEASE_TOKEN: 'wzr_secret' });
    const image = imageOf('1.6.0');
    writeFileSync(path.join(desk.stub, 'raw', '1.6.0'), image.raw);
    const deploy = path.join(desk.app, 'deploy');
    mkdirSync(path.join(deploy, 'scripts'), { recursive: true });
    writeFileSync(path.join(deploy, 'compose.yaml'), 'services: {}\n');
    writeFileSync(path.join(deploy, 'scripts', 'up.sh'), '#!/bin/sh\n');
    chmodSync(path.join(deploy, 'scripts', 'up.sh'), 0o755);
    writeFileSync(path.join(desk.app, 'release.json'), JSON.stringify({ product: 'orders-suite', kind: 'feature', reversible: true, images: [{ name: 'api', ref: image.ref }], env: { IMAGE_TAG: '{version}', EDITION: 'shop' }, notes: { en: 'Faster', tr: 'Daha hızlı' } }));

    expect(await release('prepare', 'release.json')).toMatchObject({ code: 1, out: expect.stringContaining('The version is missing') });
    expect(await release('keygen')).toMatchObject({ code: 0 });
    expect(await release('keygen')).toMatchObject({ code: 1 });
    expect(statSync(path.join(desk.app, 'release-key.pem')).mode & 0o777).toBe(0o600);
    expect(await release('prepare', 'release.json', '--version', 'v1.6.0', '--files', 'deploy')).toMatchObject({ code: 0 });
    expect(await release('sign', '--key', 'release-key.pem')).toMatchObject({ code: 0 });
    expect(await release('verify', '--public', 'release-key.pub.pem')).toMatchObject({ code: 0 });
    writeFileSync(path.join(desk.app, 'other.pub.pem'), stranger.publicKey);
    expect(await release('verify', '--public', 'other.pub.pem')).toMatchObject({ code: 1 });

    const manifest = desk.read('dist/release.json');
    expect(parseManifest(manifest)).toMatchObject({ manifest: { version: '1.6.0', images: [{ name: 'api', digest: image.digest, tag: '1.6.0' }], env: { IMAGE_TAG: '1.6.0', EDITION: 'shop' } } });
    const bundle = readFileSync(path.join(desk.app, 'dist', 'bundle.tar.gz'));
    expect(JSON.parse(manifest)).toMatchObject({ bundle: { sha256: sha(bundle) } });
    const names = gunzipSync(bundle).toString('latin1');
    expect(names).toContain('scripts/up.sh');
    expect(names).not.toContain('._');

    seller.answers.set('releases', { status: 201, body: { id: 'rel-1', version: '1.6.0', state: 'draft' } });
    expect(await release('publish', '--to', seller.url)).toMatchObject({ code: 0, out: expect.stringContaining('It stays a draft') });
    const [call] = seller.of('releases');
    expect(call.bearer).toBe('wzr_secret');
    expect(Buffer.from(String(call.body?.manifest), 'base64').toString('utf8')).toBe(manifest);
    expect(sha(Buffer.from(String(call.body?.bundle), 'base64'))).toBe(sha(bundle));
    expect(await release('publish', '--to', 'http://wizmoni.example.test')).toMatchObject({ code: 1 });
  });

  it('takes the release and the files that the documentation shows', { timeout: WAIT }, async () => {
    const desk = world();
    const shown = (language: string) => [...readFileSync(path.join(process.cwd(), 'docs', language, '43-onprem.md'), 'utf8').matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]);
    const [example, state] = shown('en');
    expect(shown('tr')[0]).toBe(example);
    expect(Object.keys(JSON.parse(state))).toEqual(Object.keys(JSON.parse(shown('tr')[1])));
    writeFileSync(path.join(desk.app, 'release.json'), example);
    writeFileSync(path.join(desk.stub, 'raw', '1.6.0'), imageOf('1.6.0').raw);
    const prepare = () => desk.run([path.join(PUBLIC, 'wizmoni-release.sh'), 'prepare', 'release.json', '--version', '1.6.0', '--files', 'deploy']);
    mkdirSync(path.join(desk.app, 'deploy', 'scripts'), { recursive: true });
    writeFileSync(path.join(desk.app, 'deploy', 'scripts', 'backup.sh'), '#!/bin/sh\n');
    expect(await prepare()).toMatchObject({ code: 1, out: expect.stringContaining('scripts/migrate.sh, but the folder deploy does not hold it') });
    writeFileSync(path.join(desk.app, 'deploy', 'scripts', 'migrate.sh'), '#!/bin/sh\n');
    expect(await prepare()).toMatchObject({ code: 0 });
    const parsed = parseManifest(desk.read('dist/release.json'));
    if ('problem' in parsed) throw new Error(parsed.problem);
    expect(parsed.manifest).toMatchObject({ version: '1.6.0', env: { IMAGE_TAG: '1.6.0' }, images: [{ name: 'api', tag: '1.6.0' }, { name: 'worker', roles: ['worker'] }] });
    expect(releaseWarnings(parsed.manifest, [])).toEqual([]);
  });
});
