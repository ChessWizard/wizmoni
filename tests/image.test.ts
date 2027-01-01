import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLICKHOUSE_IMAGE, CLICKHOUSE_TAG, CONFIG_FILE, CONFIG_FOLDER, SERVER_CONFIG, accountFrom } from '@/core/bots/stores/built-in';
import { describe, expect, it } from 'vitest';
import { buildxArguments, digestOf, imagetoolsArguments, isImageName, parseVersion, tagsFor } from '../scripts/image.mjs';

/**
 * The published image and the server kit around it: the tags a version gets, the command
 * that builds both platforms, and the files that must agree with each other because a
 * server only ever sees them together (compose.yaml, .env.example, the two installers,
 * the Dockerfile that copies them, the rules that keep their line endings).
 */
const ROOT = join(__dirname, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('tags', () => {
  it('gives a stable release its line tags and latest', () => {
    expect(tagsFor('1.4.2')).toEqual(['1.4.2', '1.4', '1', 'latest']);
  });

  it('does not tag a bare 0 for releases before 1.0', () => {
    expect(tagsFor('0.3.0')).toEqual(['0.3.0', '0.3', 'latest']);
  });

  it('gives a pre-release its channel, and latest only before 1.0', () => {
    expect(tagsFor('0.1.0-beta.1')).toEqual(['0.1.0-beta.1', 'beta', 'latest']);
    expect(tagsFor('1.5.0-rc.1')).toEqual(['1.5.0-rc.1', 'rc']);
  });

  it('lets latest be held back or forced', () => {
    expect(tagsFor('1.4.2', { latest: false })).toEqual(['1.4.2', '1.4', '1']);
    expect(tagsFor('1.5.0-rc.1', { latest: true })).toEqual(['1.5.0-rc.1', 'rc', 'latest']);
  });

  it('names an edge build after its commit and nothing else', () => {
    expect(tagsFor('1.4.2', { edge: true, sha: '0123456789abcdef' })).toEqual(['edge', 'sha-0123456']);
  });

  it('drops build metadata, which a tag cannot hold, and refuses what is not a version', () => {
    expect(tagsFor('1.0.0+build.7')[0]).toBe('1.0.0');
    expect(() => tagsFor('v1.0')).toThrow(/not a version/);
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('0.1.0-beta.1')).toEqual({ major: 0, minor: 1, patch: 0, prerelease: 'beta.1' });
  });
});

describe('image names', () => {
  it('takes registry, namespace and repository, never a tag or capitals', () => {
    expect(isImageName('docker.io/someone/wizmoni')).toBe(true);
    expect(isImageName('localhost:5000/wizmoni')).toBe(true);
    expect(isImageName('wizmoni')).toBe(true);
    expect(isImageName('someone/wizmoni:1.0')).toBe(false);
    expect(isImageName('Someone/wizmoni')).toBe(false);
    expect(isImageName('someone//wizmoni')).toBe(false);
  });
});

describe('the buildx command', () => {
  const base = { image: 'docker.io/someone/wizmoni', tags: ['1.0.0', 'latest'], platforms: ['linux/amd64', 'linux/arm64'], metadata: { VERSION: '1.0.0' }, context: '.' };

  it('pushes both platforms with provenance and an SBOM', () => {
    const args = buildxArguments({ ...base, mode: 'publish' });
    expect(args).toContain('--push');
    expect(args).toContain('--provenance=mode=max');
    expect(args).toContain('--sbom=true');
    expect(args[args.indexOf('--platform') + 1]).toBe('linux/amd64,linux/arm64');
    expect(args.filter((arg) => arg.startsWith('docker.io/someone/wizmoni:'))).toEqual(['docker.io/someone/wizmoni:1.0.0', 'docker.io/someone/wizmoni:latest']);
    expect(args).toContain('VERSION=1.0.0');
  });

  it('loads a local build and keeps a check in the cache only', () => {
    expect(buildxArguments({ ...base, mode: 'build' })).toContain('--load');
    const check = buildxArguments({ ...base, mode: 'check', tags: [] });
    expect(check[check.indexOf('--output') + 1]).toBe('type=cacheonly');
    expect(check).not.toContain('--push');
  });

  it('pushes one platform by digest, without tags, and reports the digest', () => {
    const args = buildxArguments({ ...base, mode: 'publish', platforms: ['linux/arm64'], byDigest: true, metadataFile: '/tmp/m.json' });
    expect(args[args.indexOf('--output') + 1]).toBe('type=image,name=docker.io/someone/wizmoni,push-by-digest=true,name-canonical=true,push=true');
    expect(args).not.toContain('--push');
    expect(args).not.toContain('--tag');
    expect(args).toContain('--sbom=true');
    expect(args[args.indexOf('--metadata-file') + 1]).toBe('/tmp/m.json');
    const hex = 'a'.repeat(64);
    expect(digestOf({ 'containerimage.digest': `sha256:${hex}` })).toBe(hex);
    expect(() => digestOf({})).toThrow(/digest/);
  });

  it('joins the platform digests under every tag', () => {
    const amd = 'a'.repeat(64);
    const arm = 'b'.repeat(64);
    expect(imagetoolsArguments({ image: 'docker.io/someone/wizmoni', tags: ['1.0.0', 'latest'], digests: [amd, arm] })).toEqual([
      'buildx', 'imagetools', 'create',
      '--tag', 'docker.io/someone/wizmoni:1.0.0', '--tag', 'docker.io/someone/wizmoni:latest',
      `docker.io/someone/wizmoni@sha256:${amd}`, `docker.io/someone/wizmoni@sha256:${arm}`,
    ]);
    expect(() => imagetoolsArguments({ image: 'x', tags: [], digests: [amd] })).toThrow(/tag/);
    expect(() => imagetoolsArguments({ image: 'x', tags: ['edge'], digests: ['nope'] })).toThrow(/digest/);
  });

  it('builds every platform on its own processor in CI, never under emulation', () => {
    const workflow = read('.github/workflows/image.yml');
    expect(workflow).not.toContain('setup-qemu-action');
    expect(workflow).toContain('runner: ubuntu-24.04-arm');
    expect(workflow).toContain('--digest-dir');
    expect(workflow).toContain('scripts/image.mjs merge');
  });
});

describe('the server kit', () => {
  const compose = read('deploy/compose.yaml');
  const example = read('deploy/.env.example');
  const sh = read('deploy/install.sh');
  const ps1 = read('deploy/install.ps1');
  const dockerfile = read('Dockerfile');

  it('names the same default image everywhere a server reads it', () => {
    const fromCompose = /image: \$\{WIZMONI_IMAGE:-([^}]+)\}/.exec(compose)?.[1];
    expect(fromCompose).toBeTruthy();
    expect(example).toContain(`WIZMONI_IMAGE=${fromCompose}`);
    expect(sh).toContain(`DEFAULT_IMAGE="${fromCompose}"`);
    expect(ps1).toContain(`$DefaultImage = '${fromCompose}'`);
    expect(read('docker/hub-readme.md')).toContain(`${fromCompose}:latest`);
  });

  it('documents in .env.example every variable compose.yaml reads', () => {
    const used = new Set([...compose.matchAll(/\$\{([A-Z0-9_]+)(?::-[^}]*)?\}/g)].map((match) => match[1]));
    const documented = new Set([...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((match) => match[1]));
    const missing = [...used].filter((name) => !documented.has(name) && !['CADDY_IMAGE'].includes(name));
    expect(missing).toEqual([]);
  });

  it('keeps the installers in step: the same files, the same password rule, the same database images', () => {
    for (const file of ['compose.yaml', 'Caddyfile', 'clickhouse.xml', '.env.example']) {
      expect(sh).toContain(file);
      expect(ps1).toContain(`'${file}'`);
    }
    expect(sh).toContain('PASSWORD_MIN=10');
    expect(ps1).toContain('$PasswordMin = 10');
    expect(read('src/core/auth/roles.ts')).toContain('PASSWORD_MIN = 10');
    for (const image of ['timescale/timescaledb:latest-pg17', 'postgres:17-alpine']) {
      expect(sh).toContain(image);
      expect(ps1).toContain(image);
      expect(example).toContain(image);
    }
  });

  it('ships every kit file into the image', () => {
    const line = dockerfile.split('\n').find((text) => text.startsWith('COPY deploy/'));
    for (const file of ['compose.yaml', 'Caddyfile', 'clickhouse.xml', '.env.example', 'install.sh', 'install.ps1']) expect(line).toContain(`deploy/${file}`);
    expect(read('.dockerignore')).toContain('!deploy/.env.example');
  });

  it('is plain ASCII with LF endings, so Windows PowerShell 5.1 and Linux shells read it the same', () => {
    for (const path of ['deploy/compose.yaml', 'deploy/.env.example', 'deploy/Caddyfile', 'deploy/clickhouse.xml', 'deploy/install.sh', 'deploy/install.ps1', 'docker/entrypoint.sh']) {
      const text = read(path);
      expect([...text].filter((char) => char.charCodeAt(0) > 126), path).toEqual([]);
      if (path.endsWith('.sh')) expect(text.includes('\r'), path).toBe(false);
    }
    const attributes = read('.gitattributes');
    expect(attributes).toContain('* text=auto eol=lf');
    expect(attributes).toContain('*.ps1 text eol=crlf');
  });

  it('carries the API server, and runs it beside the console or alone', () => {
    const entrypoint = read('docker/entrypoint.sh');
    expect(dockerfile).toContain('npm run api:build');
    expect(dockerfile).toContain('/app/dist/api ./api');
    expect(dockerfile).toContain('node /app/api/server.mjs --check');
    expect(dockerfile).toContain('EXPOSE 3200 3201');
    expect(entrypoint).toContain('API=/app/api/server.mjs');
    expect(entrypoint).toContain('"${2:-}" = "api/server.mjs"');
    expect(compose).toContain("command: ['node', 'api/server.mjs']");
    expect(read('.dockerignore').split('\n')).toContain('dist');
  });

  it('gives the API service the same settings as the one beside the console, and never the write side of the volume', () => {
    const service = (name: string) => new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)+)`, 'm').exec(compose)?.[1] ?? '';
    const settings = (text: string) => [...text.matchAll(/^      (WIZMONI_\w+): (.+)$/gm)].map((match) => `${match[1]}=${match[2]}`);
    const beside = settings(service('wizmoni'));
    const alone = settings(service('api'));
    expect(alone.length).toBeGreaterThan(5);
    expect(alone.filter((line) => !beside.includes(line))).toEqual([]);
    expect(service('api')).toContain('- data:/data:ro');
    expect(service('wizmoni')).toContain("'${WIZMONI_API_BIND:-127.0.0.1}:${WIZMONI_API_PORT:-}:3201'");
  });

  it('sends /v1 to the API and lets no visitor choose the address it is seen from', () => {
    const caddy = read('deploy/Caddyfile');
    expect(caddy).toContain('handle /v1/*');
    expect(caddy).toContain('dynamic a {$WIZMONI_API_UPSTREAM:wizmoni} 3201');
    expect(caddy.match(/header_up X-Real-IP \{remote_host\}/g)).toHaveLength(2);
  });

  it('starts the same ClickHouse for conversations from the installers, from Compose and from the panel', () => {
    const image = `${CLICKHOUSE_IMAGE}:${CLICKHOUSE_TAG}`;
    expect(compose).toContain(`image: \${CLICKHOUSE_IMAGE:-${image}}`);
    expect(example).toContain(`CLICKHOUSE_IMAGE=${image}`);
    expect(read('deploy/clickhouse.xml')).toBe(SERVER_CONFIG);
    expect(compose).toContain(`./clickhouse.xml:${CONFIG_FOLDER}/${CONFIG_FILE}:ro`);
    for (const script of [sh.replaceAll('$PASSWORD@', '*@'), ps1.replaceAll('$password@', '*@')]) expect(script).toContain('http://wizmoni:*@clickhouse:8123/wizmoni');
    expect(accountFrom('http://wizmoni:abc@clickhouse:8123/wizmoni')).toEqual({ config: { kind: 'clickhouse', url: 'http://clickhouse:8123', database: 'wizmoni', username: 'wizmoni', ca: '' }, password: 'abc' });
  });

  it('pins the built-in database to one major version', () => {
    expect(dockerfile).toMatch(/ARG POSTGRES_MAJOR=17/);
    expect(dockerfile).toContain('"postgresql${POSTGRES_MAJOR}"');
    expect(read('docker/entrypoint.sh')).toContain('PG_VERSION');
  });
});
