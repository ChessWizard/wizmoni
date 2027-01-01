import { createHash, randomBytes } from 'node:crypto';
import nacl from 'tweetnacl';
import { describe, expect, it } from 'vitest';
import { blake2b } from '@/core/environments/blake2b';
import { connectionParts, guessType, valueFacts, valueWarnings, warningsOf } from '@/core/environments/classify';
import { canWrite, envText, mergeEnvFile, parseEnv, readEnvFile } from '@/core/environments/dotenv';
import { bytesNeeded, formatRandom } from '@/core/environments/generate';
import { ENTRY_TYPES, canDecide, entryAge, entryInputSchema, envFileTargetSchema, envTokenInputSchema, githubTargetSchema, slugOf, stageOf } from '@/core/environments/model';
import { dockerRecreate, githubRules, githubRulesBody, shadowedBy, withEnvFrom, withRunEnv } from '@/core/environments/places';
import type { DockerInspect } from '@/core/environments/places';
import type { DeliveredFact, RemoteFact, WantedValue } from '@/core/environments/plan';
import { gitlabMaskable, nameProblem, pendingChanges, placementNotes, planOptions, planTarget, targetState, waitingNames } from '@/core/environments/plan';
import { openSealedBox, sealBox } from '@/services/environments/targets/sealed';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const DAY = 86_400_000;

describe('blake2b', () => {
  it('matches the reference hash at both sizes', () => {
    for (const input of [Buffer.alloc(0), Buffer.from('abc'), randomBytes(64), randomBytes(128), randomBytes(129), randomBytes(1000)]) {
      expect(hex(blake2b(input, 64))).toBe(createHash('blake2b512').update(input).digest('hex'));
    }
    const pattern = (size: number) => Uint8Array.from({ length: size }, (_, index) => index % 251);
    expect(hex(blake2b(new Uint8Array(0), 24))).toBe('ab3b5331a7135ed50d0f182d026e60abdb3646fd51bcf8a3');
    expect(hex(blake2b(Buffer.from('abc'), 24))).toBe('56a17e38cc371a46b12c32f18e0c61de2a84e9c2555b114e');
    expect(hex(blake2b(pattern(64), 24))).toBe('aa054507b4916837a6d2b35b1ce7c525facdb7868ed55a8a');
    expect(hex(blake2b(pattern(128), 24))).toBe('2f5f6c3d92c87ec6916cd0034fea92dfd83b28dc91485d41');
    expect(hex(blake2b(pattern(300), 24))).toBe('fdddba3306d69e1243d7b6aac355ba0d0eeea4f7459bca6c');
  });
});

describe('sealed boxes', () => {
  it('open only with the receiver key', () => {
    const receiver = nacl.box.keyPair();
    const other = nacl.box.keyPair();
    const sealed = sealBox('süper gizli', Buffer.from(receiver.publicKey).toString('base64'));
    expect(sealed).not.toContain('gizli');
    expect(openSealedBox(sealed, receiver.publicKey, receiver.secretKey)).toBe('süper gizli');
    expect(openSealedBox(sealed, other.publicKey, other.secretKey)).toBeNull();
    expect(sealBox('same', Buffer.from(receiver.publicKey).toString('base64'))).not.toBe(sealBox('same', Buffer.from(receiver.publicKey).toString('base64')));
  });
});

describe('env files', () => {
  const text = ['# ayarlar', 'export PORT=3000', 'NAME = "Wizard \\"Lovelace\\"" # not', "RAW='a # b $HOME'", 'URL=https://x.test/#hash', 'EMPTY=', 'MULTI="line1', 'line2"', 'bad line', 'PORT=4000'].join('\n');

  it('reads quotes, comments, exports and multi-line values', () => {
    const parsed = parseEnv(text);
    expect(Object.fromEntries(parsed.pairs.map((pair) => [pair.key, pair.value]))).toEqual({ NAME: 'Wizard "Lovelace"', RAW: 'a # b $HOME', URL: 'https://x.test/#hash', EMPTY: '', MULTI: 'line1\nline2', PORT: '4000' });
    expect(parsed.invalid).toEqual([9]);
  });

  it.each(['dotenv', 'shell'] as const)('writes %s so that it reads back the same', (format) => {
    const values = ['simple', 'with space', "it's", 'a"b', '$HOME `x`', 'line1\nline2', '# not a comment', '\\n literal', '', "mix 'q' \"d\"\n$X\\"];
    const pairs = values.map((value, index) => ({ key: `K${index}`, value }));
    expect(readEnvFile(envText(pairs, format), format).pairs.map(({ key, value }) => ({ key, value }))).toEqual(pairs);
  });

  it('keeps docker files raw and refuses line breaks', () => {
    expect(envText([{ key: 'A', value: 'x "y" #z' }], 'docker')).toBe('A=x "y" #z\n');
    expect(readEnvFile('A=x "y" #z\n', 'docker').pairs[0].value).toBe('x "y" #z');
    expect(canWrite('a\nb', 'docker')).toBe(false);
    expect(canWrite('a\nb', 'dotenv')).toBe(true);
  });

  it('changes only the named lines and keeps comments and order', () => {
    const merged = mergeEnvFile('# head\nA=1\nB="two\nlines"\n\nC=3\nE=5\nA=9\n', [{ key: 'A', value: '2' }, { key: 'D', value: 'new one' }], ['C'], 'dotenv');
    expect(merged).toBe('# head\nA=2\nB="two\nlines"\n\nE=5\nD=\'new one\'\n');
    expect(mergeEnvFile('', [{ key: 'A', value: '1' }], [], 'dotenv')).toBe('A=1\n');
    expect(mergeEnvFile('X=1\n', [], ['X'], 'dotenv')).toBe('');
  });
});

describe('value types and warnings', () => {
  it.each([
    ['DATABASE_URL', 'postgres://app:pw@db:5432/app', 'connection'],
    ['PUBLIC_URL', 'https://app.example.com', 'config'],
    ['STRIPE_KEY', `sk_live_${'a1'.repeat(12)}`, 'token'],
    ['STRIPE_PUBLISHABLE_KEY', `pk_live_${'a1'.repeat(12)}`, 'config'],
    ['JWT_SECRET', 'abc', 'signing'],
    ['ADMIN_PASSWORD', 'abc', 'password'],
    ['NPM_TOKEN', 'npm_x', 'ci'],
    ['TLS_KEY', '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----', 'certificate'],
    ['LOG_LEVEL', 'debug', 'config'],
    ['SOMETHING', 'x9Kq2LmN8pQrS4tUvW7yZ1', 'token'],
  ])('guesses %s', (key, value, type) => {
    expect(guessType(key, value)).toBe(type);
  });

  it('warns about secrets in plain values, wrong stages and leftovers', () => {
    expect(valueWarnings({ key: 'DB', type: 'config', kind: 'variable', value: 'postgres://a:b@h/x' }, 'staging')).toContain('plainSecret');
    expect(valueWarnings({ key: 'STRIPE', type: 'token', kind: 'secret', value: `sk_test_${'a1'.repeat(12)}` }, 'production')).toContain('testInProduction');
    expect(valueWarnings({ key: 'STRIPE', type: 'token', kind: 'secret', value: `sk_live_${'a1'.repeat(12)}` }, 'development')).toContain('liveElsewhere');
    expect(valueWarnings({ key: 'P', type: 'password', kind: 'secret', value: 'changeme' }, 'production')).toEqual(['placeholder']);
    expect(valueWarnings({ key: 'P', type: 'password', kind: 'secret', value: 'kisa' }, 'production')).toEqual(['short']);
    expect(valueWarnings({ key: 'API', type: 'config', kind: 'variable', value: 'http://localhost:3000' }, 'production')).toEqual(['localhost']);
    expect(valueWarnings({ key: 'API', type: 'config', kind: 'variable', value: 'http://localhost:3000' }, 'development')).toEqual([]);
    expect(valueWarnings({ key: 'A', type: 'config', kind: 'variable', value: '"quoted"' }, 'production')).toEqual(['quotes']);
  });

  it('keeps facts free of the value itself', () => {
    const facts = valueFacts('DATABASE_URL', 'connection', 'postgres://app:hunter2@db.internal:5432/orders');
    expect(facts.hint).toBe('postgres · db.internal:5432/orders');
    expect(JSON.stringify(facts)).not.toMatch(/hunter2|"app/);
    expect(JSON.stringify(valueFacts('API_TOKEN', 'token', 'x9Kq2LmN8pQrS4tUvW7yZ1'))).not.toContain('x9Kq2');
    expect(warningsOf(facts, 'secret', 'production')).toEqual([]);
    expect(connectionParts('redis://:p%40ss@cache:6379/0')).toMatchObject({ scheme: 'redis', host: 'cache:6379', database: '0' });
  });

  it('makes random values of the asked shape', () => {
    const bytes = (size: number) => Uint8Array.from(randomBytes(size));
    expect(formatRandom(bytes(bytesNeeded('password', 32)), 'password', 32)).toMatch(/^[A-Za-z0-9\-_.~]{32}$/);
    expect(formatRandom(bytes(32), 'hex', 32)).toMatch(/^[0-9a-f]{64}$/);
    expect(Buffer.from(formatRandom(bytes(32), 'base64', 32), 'base64')).toHaveLength(32);
    expect(formatRandom(bytes(32), 'base64url', 32)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('delivery plans', () => {
  const wanted = (name: string, over: Partial<WantedValue> = {}): WantedValue => ({ name, entryId: name, kind: 'secret', version: 2, print: `p-${name}`, ...over });
  const remote = (name: string, over: Partial<RemoteFact> = {}): RemoteFact => ({ name, kind: 'secret', print: null, updatedAt: null, ...over });
  const sent = (name: string, over: Partial<DeliveredFact> = {}): DeliveredFact => ({ name, kind: 'secret', print: `p-${name}`, version: 2, at: 1_000_000, ...over });
  const actions = (plan: ReturnType<typeof planTarget>) => Object.fromEntries(plan.changes.map((change) => [change.name, change.reason ?? change.action]));

  it('tells what is missing, newer, changed outside and no longer wanted', () => {
    const plan = planTarget(
      [wanted('NEW'), wanted('SAME'), wanted('NEWER', { print: 'p2' }), wanted('OUT'), wanted('BLIND'), wanted('READ', { kind: 'variable' }), wanted('EDITED', { kind: 'variable' })],
      [remote('SAME', { updatedAt: 1_000_500 }), remote('NEWER'), remote('OUT', { updatedAt: 9_000_000 }), remote('BLIND'), remote('READ', { kind: 'variable', print: 'p-READ' }), remote('EDITED', { kind: 'variable', print: 'hand' }), remote('GONE'), remote('THEIRS', { kind: 'variable', print: 'x' })],
      [sent('SAME'), sent('NEWER'), sent('OUT'), sent('EDITED', { kind: 'variable' }), sent('GONE')],
      { prune: true },
    );
    expect(actions(plan)).toEqual({ NEW: 'missing', SAME: 'same', NEWER: 'newer', OUT: 'outside', BLIND: 'unreadable', READ: 'same', EDITED: 'outside', GONE: 'gone' });
    expect(plan.unmanaged).toEqual([{ name: 'THEIRS', kind: 'variable', readable: true }]);
    expect(pendingChanges(plan).map((change) => change.name)).not.toContain('SAME');
  });

  it('never removes values it did not put there', () => {
    const plan = planTarget([], [remote('HANDMADE'), remote('OURS')], [sent('OURS'), sent('PLANNED', { at: null })], { prune: true });
    expect(plan.changes).toMatchObject([{ name: 'OURS', action: 'remove' }]);
    expect(plan.unmanaged.map((item) => item.name)).toEqual(['HANDMADE']);
    expect(planTarget([], [remote('OURS')], [sent('OURS')], { prune: false }).changes).toEqual([]);
  });

  it('treats GitHub names without case and moves a value between kinds', () => {
    const options = planOptions({ kind: 'github', prune: true });
    expect(planTarget([wanted('api_key')], [remote('API_KEY')], [sent('API_KEY', { print: 'p-api_key' })], options).changes).toMatchObject([{ action: 'same' }]);
    const moved = planTarget([wanted('A', { kind: 'variable' })], [remote('A')], [sent('A')], options);
    expect(moved.changes.map((change) => [change.action, change.kind])).toEqual([['add', 'variable'], ['remove', 'secret']]);
  });

  it('sees a Cloud Run reference changed by hand', () => {
    const plan = planTarget([wanted('A')], [remote('A', { reference: 'p/other@3' })], [sent('A', { reference: 'p/mine@2' })], { prune: true });
    expect(plan.changes[0].reason).toBe('outside');
  });

  it('names what waits and gives one state', () => {
    expect(waitingNames([wanted('A'), wanted('B', { print: 'new' })], [sent('A'), sent('B'), sent('C')], { prune: true })).toEqual(['B', 'C']);
    expect(targetState({ deliveredAt: null, failed: false, drifted: 0, waiting: 3 })).toBe('new');
    expect(targetState({ deliveredAt: 1, failed: false, drifted: 1, waiting: 3 })).toBe('drift');
    expect(targetState({ deliveredAt: 1, failed: false, drifted: 0, waiting: 0 })).toBe('synced');
    expect(targetState({ deliveredAt: 1, failed: true, drifted: 0, waiting: 0 })).toBe('failed');
  });

  it('knows names and places that do not fit', () => {
    expect(nameProblem('GITHUB_TOKEN', 'github')).toBe('githubPrefix');
    expect(nameProblem('PORT', 'cloud_run')).toBe('reserved');
    expect(nameProblem('PORT', 'docker')).toBeNull();
    expect(placementNotes({ type: 'ci', kind: 'secret', multiline: false, maskable: true }, { kind: 'docker' })).toEqual(['ciInRuntime', 'inspectable']);
    expect(placementNotes({ type: 'certificate', kind: 'secret', multiline: true, maskable: false }, { kind: 'env_file', format: 'docker' })).toEqual(['fileMultiline']);
    expect(gitlabMaskable('short')).toBe(false);
    expect(gitlabMaskable('LongEnough123')).toBe(true);
  });
});

describe('places', () => {
  it('replaces only the named Cloud Run variables', () => {
    const containers = [{ name: 'app', image: 'x', env: [{ name: 'A', value: '1' }, { name: 'B', value: '2' }] }, { name: 'side', env: [{ name: 'A', value: 's' }] }];
    const next = withRunEnv(containers, 'app', [{ name: 'A', value: '9' }, { name: 'C', value: '3' }], ['B']);
    expect(next[0]).toEqual({ name: 'app', image: 'x', env: [{ name: 'A', value: '9' }, { name: 'C', value: '3' }] });
    expect(next[1]).toBe(containers[1]);
    expect(() => withRunEnv(containers, 'missing', [], [])).toThrow('env.error.container');
  });

  it('attaches the secret once and sees names set directly', () => {
    const added = withEnvFrom([{ configMapRef: { name: 'old' } }], 'app-secrets', 'app-config');
    expect(added).toEqual([{ configMapRef: { name: 'old' } }, { configMapRef: { name: 'app-config' } }, { secretRef: { name: 'app-secrets' } }]);
    expect(withEnvFrom(added ?? [], 'app-secrets', 'app-config')).toBeNull();
    expect(shadowedBy({ name: 'c', env: [{ name: 'A', value: '1' }] }, ['A', 'B'])).toEqual(['A']);
  });

  it('recreates a container with its own settings, networks and volumes', () => {
    const inspect: DockerInspect = {
      Id: 'abcdef1234567890',
      Name: '/web',
      Config: { Image: 'web:1', Hostname: 'abcdef123456', Env: ['A=1', 'B=2', 'PATH=/bin'], Labels: { x: 'y' } },
      HostConfig: { Binds: ['/data:/data'], NetworkMode: 'front', RestartPolicy: { Name: 'always' } },
      Mounts: [{ Type: 'volume', Name: 'anon1', Destination: '/cache', RW: true }, { Type: 'bind', Destination: '/data' }],
      NetworkSettings: { Networks: { front: { NetworkID: 'n1', Aliases: ['web', 'abcdef123456'] }, back: { NetworkID: 'n2', Aliases: null } } },
    };
    const next = dockerRecreate(inspect, [{ name: 'A', value: '9' }, { name: 'C', value: 'x=y' }], ['B']);
    expect(next.name).toBe('web');
    expect(next.body.Env).toEqual(['A=9', 'PATH=/bin', 'C=x=y']);
    expect(next.body).not.toHaveProperty('Hostname');
    expect((next.body.HostConfig as { Binds: string[] }).Binds).toEqual(['/data:/data', 'anon1:/cache']);
    expect(next.body.NetworkingConfig).toEqual({ EndpointsConfig: { front: { Aliases: ['web'] } } });
    expect(next.networks.map((network) => network.name)).toEqual(['front', 'back']);
  });

  it('keeps reviewers and branch policies when rules are written back', () => {
    const rules = githubRules({ protection_rules: [{ type: 'wait_timer', wait_timer: 5 }, { type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { id: 7, login: 'wizard' } }] }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
    expect(rules).toEqual({ waitMinutes: 5, preventSelfReview: true, reviewers: [{ type: 'User', id: 7, name: 'wizard' }], branches: 'custom' });
    expect(githubRulesBody(rules)).toEqual({ wait_timer: 5, prevent_self_review: true, reviewers: [{ type: 'User', id: 7 }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
    expect(githubRulesBody(githubRules({}))).toMatchObject({ wait_timer: 0, reviewers: [], deployment_branch_policy: null });
  });
});

describe('inputs and lifecycle', () => {
  it('checks names, sizes and places', () => {
    expect(entryInputSchema.safeParse({ key: '1BAD', type: 'config', value: 'x' }).error?.issues[0].message).toBe('env.error.key');
    expect(entryInputSchema.safeParse({ key: 'BIG', type: 'config', value: 'x'.repeat(50_000) }).error?.issues[0].message).toBe('env.error.large');
    expect(githubTargetSchema.safeParse({ scope: 'environment', environment: '' }).success).toBe(false);
    expect(envFileTargetSchema.safeParse({ host: 'h', username: 'u', path: 'relative/.env', hostKeys: 'k' }).error?.issues[0].message).toBe('env.error.path');
    expect(envFileTargetSchema.safeParse({ host: 'h', username: 'u', path: '/srv/a"b', hostKeys: 'k' }).success).toBe(false);
    expect(envTokenInputSchema.safeParse({ name: 'x', networks: ['10.0.0.0/8', '2001:db8::/32', '1.2.3.4'] }).success).toBe(true);
    expect(envTokenInputSchema.safeParse({ name: 'x', networks: ['everywhere'] }).error?.issues[0].message).toBe('env.token.error.network');
    expect(slugOf('Üretim Işıkları (EU)')).toBe('uretim-isiklari-eu');
    expect(ENTRY_TYPES).toHaveLength(7);
  });

  it('tells the kind of an environment from its name', () => {
    const told = { Production: 'production', 'EU prod': 'production', Canlı: 'production', 'Üretim (TR)': 'production', 'pre-production': 'staging', Staging: 'staging', 'QA 2': 'test', Geliştirme: 'development', Önizleme: 'preview' };
    expect(Object.fromEntries(Object.keys(told).map((name) => [name, stageOf(name)]))).toEqual(told);
    expect(['', 'Product catalogue', 'Warehouse'].map(stageOf)).toEqual([null, null, null]);
  });

  it('ages values by expiry first, then by rotation', () => {
    const now = 100 * DAY;
    expect(entryAge({ changedAt: 0, rotateDays: 90, expiresAt: null }, now)).toBe('rotate');
    expect(entryAge({ changedAt: 0, rotateDays: null, expiresAt: null }, now)).toBe('fresh');
    expect(entryAge({ changedAt: now, rotateDays: 90, expiresAt: now + 5 * DAY }, now)).toBe('expiring');
    expect(entryAge({ changedAt: now, rotateDays: null, expiresAt: now }, now)).toBe('expired');
  });

  it('asks a second person when there is one', () => {
    expect(canDecide({ requestedById: 'a' }, 'a', ['a', 'b'])).toBe(false);
    expect(canDecide({ requestedById: 'a' }, 'b', ['a', 'b'])).toBe(true);
    expect(canDecide({ requestedById: 'a' }, 'a', ['a'])).toBe(true);
    expect(canDecide({ requestedById: 'a' }, 'c', ['a', 'b'])).toBe(false);
  });
});
