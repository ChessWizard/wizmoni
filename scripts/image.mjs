#!/usr/bin/env node
/**
 * Builds the wizmoni image and publishes it, the same way on macOS, Linux and Windows.
 *
 *   npm run image:build                  this machine's platform, loaded into Docker as wizmoni:local
 *   npm run image:publish -- --image docker.io/<namespace>/wizmoni
 *                                        linux/amd64 and linux/arm64, pushed under every tag below
 *   npm run image:check                  both platforms, built and discarded (pull requests)
 *
 * The tags follow the version in package.json: 1.4.2 is also 1.4, 1 and latest; 0.3.0-beta.2
 * is also beta and, while there is no 1.0, latest. --edge publishes edge and sha-<commit>
 * instead. Pushed images carry provenance and an SBOM. See docs/en/19-images.md.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PLATFORMS = ['linux/amd64', 'linux/arm64'];
export const LOCAL_IMAGE = 'wizmoni';
const BUILDER = 'wizmoni-builder';
const DIGEST = /^[a-f0-9]{64}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const IMAGE_NAME = /^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::\d+)?\/)?[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;

export function parseVersion(version) {
  const match = SEMVER.exec(version ?? '');
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] ?? null };
}

export function isImageName(name) {
  return IMAGE_NAME.test(name ?? '');
}

/** The tags one build is pushed under. `latest` is 'auto', true or false. */
export function tagsFor(version, { latest = 'auto', edge = false, sha = null, extra = [] } = {}) {
  if (edge) return [...new Set(['edge', ...(sha ? [`sha-${sha.slice(0, 7)}`] : []), ...extra])];
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`"${version}" is not a version such as 1.2.3 or 1.2.3-beta.1`);
  const tags = [version.replace(/\+.*$/, '')];
  if (parsed.prerelease) {
    const channel = /^[a-z]+/i.exec(parsed.prerelease)?.[0].toLowerCase();
    if (channel) tags.push(channel);
  } else {
    tags.push(`${parsed.major}.${parsed.minor}`);
    if (parsed.major > 0) tags.push(String(parsed.major));
  }
  const moveLatest = latest === 'auto' ? !parsed.prerelease || parsed.major === 0 : latest === true;
  if (moveLatest) tags.push('latest');
  return [...new Set([...tags, ...extra])];
}

/** The `docker buildx build` arguments for one run. */
export function buildxArguments({ mode, image, tags, platforms, metadata, builder = null, buildArgs = [], cacheFrom = [], cacheTo = [], context = ROOT, byDigest = false, metadataFile = null }) {
  const args = ['buildx', 'build'];
  if (builder) args.push('--builder', builder);
  args.push('--platform', platforms.join(','));
  for (const [key, value] of Object.entries(metadata)) args.push('--build-arg', `${key}=${value}`);
  for (const value of buildArgs) args.push('--build-arg', value);
  for (const tag of byDigest ? [] : tags) args.push('--tag', `${image}:${tag}`);
  for (const value of cacheFrom) args.push('--cache-from', value);
  for (const value of cacheTo) args.push('--cache-to', value);
  if (mode === 'publish' && byDigest) args.push('--output', `type=image,name=${image},push-by-digest=true,name-canonical=true,push=true`, '--provenance=mode=max', '--sbom=true');
  else if (mode === 'publish') args.push('--push', '--provenance=mode=max', '--sbom=true');
  else if (mode === 'build') args.push('--load');
  else args.push('--output', 'type=cacheonly');
  if (metadataFile) args.push('--metadata-file', metadataFile);
  args.push(context);
  return args;
}

export function imagetoolsArguments({ image, tags, digests }) {
  if (tags.length === 0) throw new Error('there is no tag to publish');
  if (digests.length === 0) throw new Error('there is no image digest to publish');
  const bad = digests.find((digest) => !DIGEST.test(digest));
  if (bad) throw new Error(`"${bad}" is not an image digest`);
  const args = ['buildx', 'imagetools', 'create'];
  for (const tag of tags) args.push('--tag', `${image}:${tag}`);
  for (const digest of digests) args.push(`${image}@sha256:${digest}`);
  return args;
}

export function digestsIn(dir) {
  return readdirSync(dir).filter((name) => DIGEST.test(name)).sort();
}

export function digestOf(metadata) {
  const value = metadata?.['containerimage.digest'];
  const hex = typeof value === 'string' ? value.replace(/^sha256:/, '') : '';
  if (!DIGEST.test(hex)) throw new Error('the build did not report an image digest');
  return hex;
}

function run(command, args, { capture = false } = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
  return { code: result.status ?? 1, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? '').trim() };
}

function gitValue(args) {
  const result = run('git', args, { capture: true });
  return result.code === 0 ? result.stdout : '';
}

function sourceUrl() {
  if (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY) return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}`;
  const remote = gitValue(['remote', 'get-url', 'origin']);
  if (!remote) return '';
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/.exec(remote);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return remote.replace(/^https?:\/\/[^@/]+@/, 'https://').replace(/\.git$/, '');
}

function created() {
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  return (Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000) : new Date()).toISOString();
}

/** A builder that can make every requested platform: the default one when it can, else a docker-container builder of our own. */
function chooseBuilder(platforms, requested) {
  if (requested) return requested;
  if (platforms.length < 2) return null;
  const driver = /^Driver:\s+(\S+)/m.exec(run('docker', ['buildx', 'inspect'], { capture: true }).stdout)?.[1];
  if (driver && driver !== 'docker') return null;
  const store = run('docker', ['info', '--format', '{{json .DriverStatus}}'], { capture: true }).stdout;
  if (store.includes('io.containerd.snapshotter')) return null;
  if (run('docker', ['buildx', 'inspect', BUILDER], { capture: true }).code !== 0) {
    console.log(`image: creating the buildx builder ${BUILDER} (the default one builds a single platform)`);
    if (run('docker', ['buildx', 'create', '--name', BUILDER, '--driver', 'docker-container', '--bootstrap']).code !== 0) throw new Error('could not create a buildx builder');
  }
  return BUILDER;
}

function checkPlatforms(platforms, builder) {
  const args = ['buildx', 'inspect', '--bootstrap', ...(builder ? [builder] : [])];
  const listed = /^Platforms:\s+(.+)$/m.exec(run('docker', args, { capture: true }).stdout)?.[1] ?? '';
  const available = listed.split(',').map((item) => item.trim().replace(/\*$/, ''));
  const missing = platforms.filter((platform) => !available.includes(platform));
  if (missing.length > 0) {
    throw new Error(`this builder cannot build ${missing.join(', ')}. On Linux, register the emulators once with: docker run --privileged --rm tonistiigi/binfmt --install all`);
  }
}

function hostPlatform() {
  const arch = run('docker', ['version', '--format', '{{.Server.Arch}}'], { capture: true }).stdout || 'amd64';
  return `linux/${arch}`;
}

const HELP = `Usage: node scripts/image.mjs <build|publish|check|merge> [options]

  build      this machine's platform, loaded into Docker (default image wizmoni, tag local)
  publish    linux/amd64 and linux/arm64, pushed with provenance and an SBOM
  check      linux/amd64 and linux/arm64, built and discarded
  merge      join images pushed with publish --digest-dir under the version tags

  --image NAME          repository, e.g. docker.io/<namespace>/wizmoni (or set WIZMONI_IMAGE)
  --version VERSION     version to tag (default: package.json)
  --platforms LIST      comma-separated, e.g. linux/amd64
  --edge                publish edge and sha-<commit> instead of the version tags
  --latest, --no-latest move latest or not (default: stable releases, and every release before 1.0)
  --tag TAG             one more tag (repeatable)
  --builder NAME        buildx builder to use
  --build-arg KEY=VALUE passed to the build (repeatable)
  --cache-from SPEC, --cache-to SPEC
  --digest-dir DIR      publish: push by digest only and write the digest into DIR;
                        merge: tag every digest in DIR (one per platform)
  --dry-run             print the docker command instead of running it`;

export function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      image: { type: 'string' },
      version: { type: 'string' },
      platforms: { type: 'string' },
      edge: { type: 'boolean', default: false },
      latest: { type: 'boolean', default: false },
      'no-latest': { type: 'boolean', default: false },
      tag: { type: 'string', multiple: true, default: [] },
      builder: { type: 'string' },
      'build-arg': { type: 'string', multiple: true, default: [] },
      'cache-from': { type: 'string', multiple: true, default: [] },
      'cache-to': { type: 'string', multiple: true, default: [] },
      'digest-dir': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const mode = positionals[0];
  if (values.help || !['build', 'publish', 'check', 'merge'].includes(mode)) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  if (values.latest && values['no-latest']) throw new Error('--latest and --no-latest contradict each other');
  const digestDir = values['digest-dir'] ?? null;
  if (digestDir && !['publish', 'merge'].includes(mode)) throw new Error('--digest-dir goes with publish or merge');
  if (mode === 'merge' && !digestDir) throw new Error('merge needs --digest-dir with the digests that publish wrote');

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const version = values.version ?? pkg.version;
  if (!parseVersion(version)) throw new Error(`"${version}" is not a version such as 1.2.3 or 1.2.3-beta.1`);

  const image = values.image ?? process.env.WIZMONI_IMAGE ?? (mode === 'publish' || mode === 'merge' ? null : LOCAL_IMAGE);
  if (!image) throw new Error('say where to publish: --image docker.io/<namespace>/wizmoni (or WIZMONI_IMAGE)');
  if (!isImageName(image)) throw new Error(`"${image}" is not an image name such as docker.io/<namespace>/wizmoni (lowercase, no tag)`);

  const revision = process.env.GITHUB_SHA || gitValue(['rev-parse', 'HEAD']);
  const latest = values.latest ? true : values['no-latest'] ? false : 'auto';
  let tags;
  if (mode === 'build') tags = ['local', ...values.tag];
  else if (mode === 'check') tags = [];
  else {
    if (values.edge && !revision) throw new Error('--edge needs a commit to name the image after');
    tags = tagsFor(version, { latest, edge: values.edge, sha: revision || null, extra: values.tag });
  }

  if (mode === 'merge') return merge({ image, tags, digestDir, expected: values.platforms ? values.platforms.split(',').filter((item) => item.trim()).length : PLATFORMS.length, dryRun: values['dry-run'] });

  const platforms = values.platforms ? values.platforms.split(',').map((item) => item.trim()).filter(Boolean) : mode === 'build' ? [] : PLATFORMS;
  const dryRun = values['dry-run'];
  const resolvedPlatforms = platforms.length > 0 ? platforms : dryRun ? ['linux/<this machine>'] : [hostPlatform()];
  const builder = dryRun ? (values.builder ?? null) : chooseBuilder(resolvedPlatforms, values.builder);
  const byDigest = mode === 'publish' && Boolean(digestDir);
  const scratch = byDigest && !dryRun ? mkdtempSync(join(tmpdir(), 'wizmoni-image-')) : null;
  const metadataFile = scratch ? join(scratch, 'metadata.json') : null;

  const args = buildxArguments({
    mode,
    image,
    tags,
    platforms: resolvedPlatforms,
    metadata: { VERSION: values.edge ? `${version}-edge` : version, REVISION: revision, CREATED: created(), SOURCE: sourceUrl() },
    builder,
    buildArgs: values['build-arg'],
    cacheFrom: values['cache-from'],
    cacheTo: values['cache-to'],
    byDigest,
    metadataFile,
  });

  if (dryRun) {
    console.log(['docker', ...args].map((part) => (/^[\w./:=,@-]+$/.test(part) ? part : JSON.stringify(part))).join(' '));
    return 0;
  }
  checkPlatforms(resolvedPlatforms, builder);
  const target = byDigest ? ` as ${image} by digest` : tags.length ? ` as ${tags.map((tag) => `${image}:${tag}`).join(', ')}` : '';
  console.log(`image: ${mode} ${resolvedPlatforms.join(', ')}${target}`);
  const result = run('docker', args);
  if (result.code !== 0 && mode === 'publish') console.error('image: the push failed; sign in first with `docker login` if you have not');
  if (result.code === 0 && byDigest) {
    const digest = digestOf(JSON.parse(readFileSync(metadataFile, 'utf8')));
    mkdirSync(digestDir, { recursive: true });
    writeFileSync(join(digestDir, digest), '');
    console.log(`image: pushed ${image}@sha256:${digest}`);
  }
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  return result.code;
}

function merge({ image, tags, digestDir, expected, dryRun }) {
  const digests = digestsIn(digestDir);
  if (digests.length !== expected) throw new Error(`expected ${expected} image digests in ${digestDir}, found ${digests.length}`);
  const args = imagetoolsArguments({ image, tags, digests });
  if (dryRun) {
    console.log(['docker', ...args].join(' '));
    return 0;
  }
  console.log(`image: merge ${digests.length} platforms as ${tags.map((tag) => `${image}:${tag}`).join(', ')}`);
  const result = run('docker', args);
  if (result.code !== 0) {
    console.error('image: the push failed; sign in first with `docker login` if you have not');
    return result.code;
  }
  return run('docker', ['buildx', 'imagetools', 'inspect', `${image}:${tags[0]}`]).code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`image: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
