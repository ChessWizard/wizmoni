import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newPair } from '@/services/remote/wire';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

vi.setConfig({ testTimeout: 60_000 });

const PUBLIC = path.join(process.cwd(), 'public');
const TOOL = path.join(PUBLIC, 'onprem-server.sh');
const AGENT = path.join(PUBLIC, 'onprem-access.mjs');
const has = (...names: string[]) => names.every((name) => spawnSync('sh', ['-c', `command -v ${name}`]).status === 0);
const ready = process.platform !== 'win32' && has('sh', 'openssl', 'awk', 'curl', 'sed', 'find');

const DOCKER = `#!/bin/sh
row() { printf '%s|%s|%s|suite-%s-1||False|%s|suite|||%s|%s/compose.yml,%s/more.yml\\n' "$1" "$3" "$4" "$2" "$2" "$PLACE" "$PLACE" "$PLACE"; }
printf '%s\\n' "$*" >>"$STUB/calls"
case $1 in
  info | context) ;;
  ps)
    case $* in
      *) cat "$STUB/containers" 2>/dev/null ;;
    esac
    ;;
  image) echo sha256:node ;;
  logs) echo "last words of $2" ;;
  stop | rm) if [ "$1" = rm ]; then rm -f "$STUB/agent"; fi ;;
  inspect) if [ -f "$STUB/agent" ]; then printf 'running|%s|sha256:node\\n' "$(cat "$STUB/agent")"; else exit 1; fi ;;
  compose)
    if [ "$2" = version ]; then echo 2.39.1; exit 0; fi
    if [ "$2" != up ]; then
      while [ "$1" != --env-file ]; do shift; done
      setting() { sed -n "s/^$1=//p" "$file" | tail -n 1; }
      file=$2
      if grep -q '^PORT=wrong' "$file"; then echo 'invalid hostPort: wrong' >&2; exit 1; fi
      cat <<END
{
  "name": "suite",
  "services": {
    "web": {
      "command": [
        "serve",
        "$(setting PASSWORD)"
      ],
      "deploy": {
        "replicas": $(setting COPIES)
      },
      "environment": {
        "MODE": "$(setting MODE)"
      },
      "image": "web:$(setting TAG)",
      "ports": [
        {
          "host_ip": "$(setting BIND)",
          "published": "$(setting PORT)"
        }
      ]
    }
  }
}
END
      exit 0
    fi
    cp .env "$STUB/started"
    if grep -q '^MODE=cut' .env && [ ! -f "$STUB/cut" ]; then
      : >"$STUB/cut"
      kill -9 "$(cat "$PLACE/.onprem/access.turn/pid")"
      exit 1
    fi
    if grep -q '^MODE=stuck' .env; then
      { row id-1 web restarting 'Restarting (1) 2 seconds ago'; row id-2 worker created Created; row id-3 mail exited 'Exited (137) 3 seconds ago'; } >"$STUB/containers"
      echo 'dependency failed to start: container web is unhealthy' >&2
      exit 1
    fi
    health=healthy
    if grep -q '^MODE=broken' .env; then health=unhealthy; fi
    row id-1 web running "Up 3 seconds ($health)" >"$STUB/containers"
    if [ -f "$STUB/beside" ]; then cat "$STUB/beside" >>"$STUB/containers"; fi
    ;;
  run)
    shift
    back=no
    while [ $# -gt 0 ]; do
      case $1 in
        -d) back=yes ;;
        --label) printf '%s' "\${2#access.spec=}" >"$STUB/spec"; shift ;;
        -v) echo v22.1.0; exit 0 ;;
        /agent.mjs) shift; break ;;
      esac
      shift
    done
    if [ "$back" = yes ]; then cp "$STUB/spec" "$STUB/agent"; echo id-agent; exit 0; fi
    ACCESS_FOLDER=$PLACE/.onprem/access ACCESS_OUT=$PLACE/.onprem/access/out exec "$NODE" "$PLACE/.onprem/agent.mjs" "$@"
    ;;
esac
`;

const row = (folder: string, id: string, service: string, state: string, status: string) => `${[id, state, status, `suite-${service}-1`, '', 'False', service, 'suite', '', '', folder, `${folder}/compose.yml,${folder}/more.yml`].join('|')}\n`;
const folders: string[] = [];
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const line = agent.settingLine as (name: string, value: string) => string;

interface Site {
  folder: string;
  read(name: string): string;
  write(name: string, data: string, mode?: number): void;
  has(name: string): boolean;
  run(args: string[], env?: Record<string, string>): Promise<{ code: number; out: string }>;
  hand(lines: string[], id?: string): string;
  work(): Promise<{ code: number; out: string }>;
  result(id: string): string | null;
  calls(): string[];
}

function siteOf({ policy = {}, profile = null, env = 'MODE=one\n', open = true, address = 'http://127.0.0.1:9' }: { policy?: object; profile?: object | null; env?: string | null; open?: boolean; address?: string } = {}): Site {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'wizmoni-access-')));
  folders.push(folder);
  const stub = path.join(folder, '.stub');
  mkdirSync(stub);
  for (const [name, data] of Object.entries({ docker: DOCKER, id: '#!/bin/sh\necho 0\n', systemctl: '#!/bin/sh\nexit 1\n' })) {
    writeFileSync(path.join(stub, name), data);
    chmodSync(path.join(stub, name), 0o755);
  }
  const place = (name: string) => path.join(folder, name);
  const site: Site = {
    folder,
    read: (name) => readFileSync(place(name), 'utf8'),
    write: (name, data, mode = 0o644) => {
      mkdirSync(path.dirname(place(name)), { recursive: true });
      writeFileSync(place(name), data);
      chmodSync(place(name), mode);
    },
    has: (name) => existsSync(place(name)),
    run: (args, extra = {}) =>
      new Promise((resolve) => {
        execFile('sh', [TOOL, ...args, '--app', folder], { env: { PATH: `${stub}:${process.env.PATH}`, HOME: folder, LANG: 'C', STUB: stub, PLACE: folder, NODE: process.execPath, NODE_ENV: 'test', ...extra }, timeout: 60_000 }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: `${stdout}${stderr}` }));
      }),
    hand: (lines, id = randomBytes(12).toString('hex')) => {
      site.write(`.onprem/access/out/queue/${id}.task`, `${lines.join('\n')}\n`);
      return id;
    },
    work: () => site.run(['access', 'work', '--quiet']),
    result: (id) => (site.has(`.onprem/access/done/${id}.result`) ? site.read(`.onprem/access/done/${id}.result`) : null),
    calls: () => (site.has('.stub/calls') ? site.read('.stub/calls').trim().split('\n') : []),
  };
  site.write('.onprem/config', `installation=inst-1\naddress=${address}\nproduct=orders-suite\nname=Orders Suite\nlanguage=en\n`);
  site.write('.onprem/token', 'wzs_test', 0o600);
  site.write('.stub/containers', row(folder, 'id-1', 'web', 'running', 'Up 3 hours (healthy)'));
  if (env !== null) site.write('.env', env);
  if (profile) site.write('access/profile.json', JSON.stringify(profile));
  if (open) {
    for (const name of ['out/queue', 'work', 'done']) mkdirSync(place(`.onprem/access/${name}`), { recursive: true });
    site.write('.onprem/access/link.json', '{"address":"x","id":"link1","key":"x"}');
    site.write('.onprem/access/policy.json', JSON.stringify({ version: 1, allow: ['observe', 'settings', 'commands'], hidden: [], members: ['project:suite'], until: null, console: null, paused: false, ...policy }));
  }
  return site;
}

const by = `by ${Buffer.from('Wizard').toString('base64')}`;
const set = (name: string, value: string, tag = 'tag-1') => `set ${name} ${Buffer.from(line(name, value)).toString('base64')} ${tag}`;
const raw = (name: string, text: string) => `set ${name} ${Buffer.from(text).toString('base64')} tag-1`;
const arg = (value: string) => `arg ${Buffer.from(value).toString('base64')}`;

afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

describe('the agent and the tool', () => {
  it('belong together: the tool runs only the agent it knows', () => {
    expect(/^AGENT_SHA256=(.*)$/m.exec(readFileSync(TOOL, 'utf8'))?.[1]).toBe(digest(readFileSync(AGENT)));
  });

  it('list the same permissions and reserved settings', () => {
    const tool = readFileSync(TOOL, 'utf8');
    expect(/^GRANTS='(.*)'$/m.exec(tool)?.[1].split(' ')).toEqual(agent.GRANTS);
    const inside = String((agent.RESERVED_SETTINGS as RegExp).source).replace(/^\^\(\?:|\)\$$/g, '');
    expect(tool).toContain(`'^(${inside})$'`);
  });
});

describe.skipIf(!ready)('settings that come through the access', () => {
  it('names the settings and never their values', async () => {
    const site = siteOf({ env: '# main\nMODE=one\nexport LEVEL="two words"\nKEY="-----BEGIN\nHIDDEN=inside\n-----END"\n\nMODE=again\nEMPTY=\n' });
    const id = site.hand(['kind names', by]);
    expect((await site.work()).code).toBe(0);
    expect(site.result(id)).toBe('done 0\n');
    expect(JSON.parse(site.read('.onprem/access/settings.json'))).toEqual({ names: { MODE: {}, LEVEL: {}, KEY: {}, EMPTY: {} }, at: expect.stringMatching(/^\d{4}-/) });
    expect(readdirSync(path.join(site.folder, '.onprem/access/out/queue'))).toEqual([]);
    expect(readdirSync(path.join(site.folder, '.onprem/access/work'))).toEqual([]);
  });

  it('writes a change, starts the services again and knows later whether a value was touched', async () => {
    const site = siteOf({ env: '# main\nMODE=one\nKEY="-----BEGIN\nMODE=inside\n-----END"\nexport LEVEL=1\nMODE=double\nOLD=gone\n' });
    const id = site.hand(['kind settings', by, set('MODE', 'two'), set('LEVEL', "it's $5 & `more`", 'tag-2'), set('FRESH', 'a b', 'tag-3'), 'remove OLD']);
    await site.work();
    expect(site.result(id)).toBe('done 0\n');
    expect(site.read('.env')).toBe('# main\nMODE=two\nKEY="-----BEGIN\nMODE=inside\n-----END"\nLEVEL="it\'s \\$5 & \\`more\\`"\nFRESH=\'a b\'\n');
    expect(site.read('.stub/started')).toBe(site.read('.env'));
    const shell = spawnSync('sh', ['-c', `. ${path.join(site.folder, '.env')}; printf '%s|%s|%s' "$MODE" "$LEVEL" "$FRESH"`], { encoding: 'utf8' });
    expect(shell.stdout).toBe("two|it's $5 & `more`|a b");
    const names = () => (JSON.parse(site.read('.onprem/access/settings.json')) as { names: Record<string, object> }).names;
    expect(names()).toEqual({ MODE: { tag: 'tag-1', same: true }, KEY: {}, LEVEL: { tag: 'tag-2', same: true }, FRESH: { tag: 'tag-3', same: true } });
    site.write('.env', site.read('.env').replace('MODE=two', 'MODE=three'));
    site.hand(['kind names', by]);
    await site.work();
    expect(names()).toMatchObject({ MODE: { tag: 'tag-1', same: false }, LEVEL: { tag: 'tag-2', same: true } });
  });

  const fastClock = (site: Site) => {
    writeFileSync(path.join(site.folder, '.stub/sleep'), '#!/bin/sh\necho $(($(cat "$STUB/clock" 2>/dev/null || echo 1000) + $1 * 10)) >"$STUB/clock"\n', { mode: 0o755 });
    writeFileSync(path.join(site.folder, '.stub/date'), '#!/bin/sh\nif [ "$1" = +%s ]; then cat "$STUB/clock" 2>/dev/null || echo 1000; else exec /bin/date "$@"; fi\n', { mode: 0o755 });
    return () => Number(site.has('.stub/clock') ? site.read('.stub/clock') : 1000) - 1000;
  };

  it('puts the old settings back a minute after a service calls itself unhealthy with the new ones', async () => {
    const site = siteOf({ env: 'MODE=one\n' });
    const waited = fastClock(site);
    const id = site.hand(['kind settings', by, set('MODE', 'broken')]);
    await site.work();
    expect(site.result(id)).toBe('failed 2\nNot healthy with the new settings: web.\n');
    expect(site.read('.env')).toBe('MODE=one\n');
    expect(site.read('.stub/started')).toBe('MODE=one\n');
    expect(site.calls().filter((call) => call.startsWith('compose up'))).toHaveLength(2);
    expect(waited()).toBe(60);
  });

  it('puts the old settings back when the health address stops answering with the new ones', { timeout: 30_000 }, async () => {
    const change = async (known: string) => {
      const site = siteOf({ env: `MODE=${known}\n` });
      const waited = fastClock(site);
      site.write('.onprem/config', `${site.read('.onprem/config')}health_url=http://127.0.0.1:9/healthz\n`);
      site.write('.stub/curl', '#!/bin/sh\ncase "$*" in *healthz*) ! grep -q "^MODE=silent" "$PLACE/.env" || exit 22 ;; *) exit 7 ;; esac\n', 0o755);
      const id = site.hand(['kind settings', by, set('MODE', 'silent')]);
      await site.work();
      return [site.result(id), site.read('.env'), waited()];
    };
    const [stopped, silent] = await Promise.all([change('one'), change('silent')]);
    expect(stopped).toEqual(['failed 2\nThe health address of the product does not answer with the new settings.\n', 'MODE=one\n', 120]);
    expect(silent).toEqual(['done 0\n', 'MODE=silent\n', 0]);
  });

  it('names the service that keeps the product from starting, not the ones that wait for it', async () => {
    const site = siteOf({ env: 'MODE=one\n' });
    const id = site.hand(['kind settings', by, set('MODE', 'stuck')]);
    await site.work();
    expect(site.result(id)).toBe('failed 2\nNot healthy with the new settings: web.\n');
    expect(site.read('.env')).toBe('MODE=one\n');
    expect(site.read('.stub/started')).toBe('MODE=one\n');
  });

  it('gives a service that is still starting three minutes', async () => {
    const site = siteOf({ env: 'MODE=one\n' });
    const waited = fastClock(site);
    const beside = row(site.folder, 'id-2', 'slow', 'running', 'Up 3 seconds (health: starting)');
    site.write('.stub/beside', beside);
    const id = site.hand(['kind settings', by, set('MODE', 'two')]);
    await site.work();
    expect(site.result(id)).toBe('failed 3\nNot healthy with the new settings: slow.\n');
    expect(waited()).toBe(360);
  });

  it('does not wait for a service that was ill before the change', async () => {
    const site = siteOf({ env: 'MODE=one\n' });
    const waited = fastClock(site);
    const beside = row(site.folder, 'id-2', 'old', 'running', 'Up 3 days (unhealthy)');
    site.write('.stub/containers', `${site.read('.stub/containers')}${beside}`);
    site.write('.stub/beside', beside);
    const id = site.hand(['kind settings', by, set('MODE', 'two')]);
    await site.work();
    expect([site.result(id), site.read('.env'), waited()]).toEqual(['done 0\n', 'MODE=two\n', 0]);
  });

  it('only writes them while the product is stopped', async () => {
    const site = siteOf();
    site.write('.stub/containers', row(site.folder, 'id-1', 'web', 'exited', 'Exited (0) 2 days ago'));
    const id = site.hand(['kind settings', by, set('MODE', 'two')]);
    await site.work();
    expect([site.result(id), site.read('.env')]).toEqual(['done 0\n', 'MODE=two\n']);
    expect(site.calls().some((call) => call.startsWith('compose up'))).toBe(false);
  });

  it('lets a change reach the values of the services, not what they run', async () => {
    const env = 'MODE=one\nTAG=1.0\nBIND=127.0.0.1\nPORT=80\nCOPIES=1\nPASSWORD=old\n';
    const site = siteOf({ env, profile: { settings: { structural: ['PASSWORD'] } } });
    const refused = async (...lines: string[]) => {
      const id = site.hand(['kind settings', by, ...lines]);
      await site.work();
      expect(site.read('.env')).toBe(env);
      return site.result(id);
    };
    expect(await refused(set('TAG', '9.9'))).toBe('failed 1\nOnly the environment, the limits and the ports of the services can be changed from outside. This would also change: web (image). Change it on this server.\n');
    expect(await refused(set('MODE', 'two'), set('BIND', '0.0.0.0'), 'remove TAG')).toMatch(/: web \(image\), web \(ports\)\./);
    expect(await refused(set('PORT', 'wrong'))).toMatch(/cannot read the settings/);
    expect(site.calls().some((call) => call.startsWith('compose up'))).toBe(false);
    expect(site.calls().find((call) => call.startsWith('compose'))).toContain(`-f ${site.folder}/compose.yml -f ${site.folder}/more.yml --env-file`);

    const id = site.hand(['kind settings', by, set('MODE', 'two'), set('PORT', '8080'), set('COPIES', '3'), set('PASSWORD', 'new')]);
    await site.work();
    expect(site.result(id)).toBe('done 0\n');
    expect(site.read('.env')).toBe('MODE=two\nTAG=1.0\nBIND=127.0.0.1\nPORT=8080\nCOPIES=3\nPASSWORD=new\n');
  });

  it('leaves reading and writing to the product when it keeps its settings elsewhere', async () => {
    const site = siteOf({ env: null, profile: { settings: { script: 'access/settings.sh', restart: 'access/again.sh', fixed: ['IMAGE_TAG'] } } });
    site.write('access/settings.sh', '#!/bin/sh\ncase $1 in read) tr a-z n-za-m <store ;; write) tr a-z n-za-m >store ;; esac\n', 0o755);
    site.write('access/again.sh', 'echo "again $RELEASE_APP" >again\n');
    site.write('store', 'MODE=bar\n');
    const id = site.hand(['kind settings', by, set('MODE', 'two')]);
    await site.work();
    expect([site.result(id), site.read('store'), site.read('again')]).toEqual(['done 0\n', 'MODE=gjb\n', `again ${site.folder}\n`]);
    expect(site.has('.env')).toBe(false);
    const fixed = site.hand(['kind settings', by, set('IMAGE_TAG', '2.0.0')]);
    await site.work();
    expect(site.result(fixed)).toBe('failed 1\nIMAGE_TAG can be changed only on this server.\n');
  });

  it('says why the product did not take a setting, and starts nothing when all stayed as it was', async () => {
    const site = siteOf({ env: null, profile: { settings: { script: 'access/settings.sh', restart: 'access/again.sh' } } });
    site.write('access/settings.sh', '#!/bin/sh\ncase $1 in\n  read) cat store ;;\n  write) if grep -q OTHER; then echo "OTHER is not a setting of <this> product."; exit 1; fi; echo half >store; exit 1 ;;\nesac\n', 0o755);
    site.write('access/again.sh', 'echo again >>again\n');
    site.write('store', 'MODE=one\n');
    const refused = site.hand(['kind settings', by, set('OTHER', 'two')]);
    await site.work();
    expect(site.result(refused)).toBe('failed 1\nOTHER is not a setting of this product.\n');
    expect([site.read('store'), site.has('again')]).toEqual(['MODE=one\n', false]);
    const broken = site.hand(['kind settings', by, set('MODE', 'two')]);
    await site.work();
    expect(site.result(broken)).toBe('failed 3\nThe settings could not be written.\n');
  });

  it('refuses whatever is not a plain setting', async () => {
    const site = siteOf();
    const bad = [
      [raw('MODE', 'MODE=$(id)')],
      [raw('MODE', 'MODE="$(id)"')],
      [raw('MODE', 'MODE="`id`"')],
      [raw('MODE', 'MODE=a;id')],
      [raw('MODE', "MODE='a'b")],
      [raw('MODE', 'MODE=a\nOTHER=b')],
      [raw('MODE', 'OTHER=b')],
      [raw('MODE', '')],
      [set('COMPOSE_FILE', 'x')],
      [set('PATH', '/tmp')],
      [set('LD_PRELOAD', '/tmp/x.so')],
      ['set A;id QQ== x'],
      ['remove A;id'],
      ['drop MODE'],
      [],
    ].map((lines) => site.hand(['kind settings', by, ...lines]));
    await site.work();
    for (const id of bad) expect(site.result(id)).toMatch(/^failed 1\n/);
    expect(site.read('.env')).toBe('MODE=one\n');
    expect(site.calls().some((call) => call.startsWith('compose'))).toBe(false);
  });
});

describe.skipIf(!ready)('what the server takes over at all', () => {
  const change = ['kind settings', by, set('MODE', 'two')];

  it('follows the permission of the customer, not of the one who asks', { timeout: 30_000 }, async () => {
    for (const policy of [{ allow: ['observe'] }, { paused: true }, { until: '2020-01-01T00:00:00.000Z' }, { allow: [] }]) {
      const site = siteOf({ policy });
      const id = site.hand(change);
      await site.work();
      expect(site.result(id), JSON.stringify(policy)).toBe('failed 1\nThis is not allowed on this server.\n');
      expect(site.read('.env')).toBe('MODE=one\n');
    }
    const site = siteOf({ policy: { until: '2999-01-01T00:00:00.000Z' } });
    const id = site.hand(change);
    await site.work();
    expect(site.result(id)).toBe('done 0\n');
  });

  it('starts nothing that is old, unknown, a link or badly named', async () => {
    const site = siteOf();
    const queue = path.join(site.folder, '.onprem/access/out/queue');
    const old = site.hand(change);
    utimesSync(path.join(queue, `${old}.task`), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    const strange = site.hand(['kind shell', by, 'run id']);
    const link = 'a'.repeat(24);
    site.write('elsewhere', `${change.join('\n')}\n`);
    symlinkSync(path.join(site.folder, 'elsewhere'), path.join(queue, `${link}.task`));
    site.hand(change, '..x');
    site.hand(change, 'A'.repeat(24));
    await site.work();
    expect(site.result(old)).toMatch(/waited too long/);
    expect(site.result(strange)).toMatch(/not known/);
    expect(readdirSync(path.join(site.folder, '.onprem/access/done')).sort()).toEqual([`${old}.result`, `${strange}.result`].sort());
    expect(readdirSync(queue)).toEqual([]);
    expect(site.read('.env')).toBe('MODE=one\n');
  });

  it('takes tasks from the place in memory when the access keeps them there', async () => {
    const site = siteOf();
    const memory = path.join(site.folder, 'memory');
    site.write('.onprem/config', `${site.read('.onprem/config')}access_queue=${memory}\n`);
    const ignored = site.hand(change);
    const id = 'b'.repeat(24);
    site.write(`memory/${id}.task`, `${change.join('\n')}\n`);
    await site.work();
    expect([site.result(id), site.result(ignored)]).toEqual(['done 0\n', null]);
    expect(readdirSync(memory)).toEqual([]);
    expect(readdirSync(path.join(site.folder, '.onprem/access/work'))).toEqual([]);
  });

  it('says so when it was interrupted in the middle of a task', async () => {
    const site = siteOf();
    const id = 'c'.repeat(24);
    site.write(`.onprem/access/work/${id}.task`, '');
    await site.work();
    expect(site.result(id)).toBe('failed 4\nThe script was interrupted while it worked on this.\n');
    expect(readdirSync(path.join(site.folder, '.onprem/access/work'))).toEqual([]);
  });

  it('starts the services again when it was cut short with the new settings written already', async () => {
    const site = siteOf();
    const starts = () => site.calls().filter((call) => call.includes(' up ')).length;
    const cut = ['kind settings', by, set('MODE', 'cut')];
    const first = site.hand(cut);
    expect((await site.work()).code).not.toBe(0);
    expect([site.result(first), site.read('.env'), starts()]).toEqual([null, 'MODE=cut\n', 1]);
    const second = site.hand(cut);
    await site.work();
    expect(site.result(first)).toMatch(/^failed 4\n/);
    expect([site.result(second), starts()]).toEqual(['done 0\n', 2]);
    const third = site.hand(cut);
    await site.work();
    expect([site.result(third), starts()]).toEqual(['done 0\n', 2]);
  });

  it('runs only the commands of the product, with values that fit', async () => {
    const site = siteOf({ profile: { commands: [{ name: 'greet', title: 'Greet', run: 'scripts/greet.sh', args: [{ name: 'who', pattern: '[a-z]{1,10}' }] }, { name: 'fail', run: 'scripts/fail.sh' }, { name: 'outside', run: '../outside.sh' }, { name: 'slow', run: 'scripts/slow.sh', seconds: 1 }] } });
    site.write('scripts/greet.sh', '#!/bin/sh\necho "hello $1 in $(pwd -P)"\n', 0o755);
    site.write('scripts/fail.sh', 'echo sorry >&2\nexit 7\n');
    site.write('scripts/slow.sh', 'sleep 20\n');
    const run = (name: string, ...args: string[]) => site.hand(['kind command', by, `name ${name}`, ...args.map(arg)]);
    const good = run('greet', 'wizard');
    const bad = [run('greet', 'wizard; id'), run('greet', '$(id)'), run('greet', 'wizard\nx'), run('greet'), run('greet', 'wizard', 'wizard'), run('outside'), run('nothing'), run('../x')];
    const failed = run('fail');
    const slow = has('timeout') ? run('slow') : null;
    await site.work();
    expect(site.result(good)).toBe(`done 0\nhello wizard in ${site.folder}\n`);
    for (const id of bad) expect(site.result(id)).toMatch(/^failed 1\n/);
    expect(site.result(failed)).toBe('failed 7\nsorry\n');
    if (slow) expect(site.result(slow)).toMatch(/^failed 124\n[^]*Stopped after 1 seconds/);
  });
});

describe.skipIf(!ready)('the access in the hands of the customer', () => {
  const vendor = newPair();
  const asked: { path: string; body: string }[] = [];
  const server = createServer((message, response) => {
    let body = '';
    message.on('data', (part: Buffer) => (body += part.toString()));
    message.on('end', () => {
      asked.push({ path: message.url ?? '', body });
      if (message.url?.endsWith('/onprem-access.mjs')) response.end(readFileSync(AGENT));
      else if (message.url?.endsWith('/enroll')) response.end(JSON.stringify({ id: 'link1', key: vendor.publicKey.toString('base64') }));
      else if (message.url?.endsWith('/check')) response.end(JSON.stringify({ installation: { id: 'one', product: 'orders-suite', name: 'Orders Suite', language: 'en' } }));
      else response.end('{"closed":true}');
    });
  });
  let address = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  it('is closed until the customer opens it, and says so', async () => {
    const site = siteOf({ open: false, address });
    expect((await site.run(['access'])).out).toMatch(/not open/);
    expect((await site.run(['access', 'allow', 'logs'])).code).toBe(1);
    expect((await site.run(['access', 'enable', '--allow', 'observe'])).out).toMatch(/--yes/);
    expect((await site.run(['access', 'enable', '--allow', 'everything', '--yes'])).out).toMatch(/not a permission/);
    expect((await site.run(['access', 'enable', '--allow', 'logs', '--until', 'someday', '--yes'])).out).toMatch(/30d/);
    expect(site.has('.onprem/access')).toBe(false);
    expect(asked).toEqual([]);
  });

  it('opens it with a code, changes it and closes it for good', async () => {
    const site = siteOf({ open: false, address, profile: { services: [{ name: 'web' }] } });
    const opened = await site.run(['access', 'enable', '--allow', 'logs,settings', '--until', '30d', '--yes']);
    expect(opened.out).toContain('It ends by itself in 30 days.\n');
    expect(opened.code, opened.out).toBe(0);
    const { key } = JSON.parse(asked.find((item) => item.path.endsWith('/access/enroll'))?.body ?? '{}') as { key: string };
    const code = (agent.checkCode as (one: Buffer, two: Buffer) => string)(Buffer.from(key, 'base64'), vendor.publicKey);
    expect(opened.out).toContain(code);
    const policy = () => JSON.parse(site.read('.onprem/access/policy.json')) as { allow: string[]; until: string; members: string[]; paused: boolean; console: string | null; hidden: string[] };
    expect(policy()).toMatchObject({ allow: ['observe', 'logs', 'settings'], members: ['project:suite'], paused: false });
    expect(Math.round((Date.parse(policy().until) - Date.now()) / 86_400_000)).toBe(30);
    expect(JSON.parse(site.read('.onprem/access/profile.json'))).toEqual({ services: [{ name: 'web' }] });
    expect(statSync(path.join(site.folder, '.onprem/access/identity.key')).mode & 0o077).toBe(0);

    const started = site.calls().find((call) => call.startsWith('run -d')) ?? '';
    for (const part of ['--read-only', '--cap-drop ALL', 'no-new-privileges', 'target=/state,readonly', 'target=/agent.mjs,readonly', '--pull never']) expect(started).toContain(part);
    expect(started).not.toMatch(/--privileged|-p |--publish/);
    expect(site.calls().join('\n')).not.toContain(site.read('.onprem/access/identity.key').trim());

    const shown = await site.run(['access']);
    expect(shown.out).toContain(code);
    expect(shown.out).toMatch(/\[x\] logs/);
    expect(shown.out).toMatch(/\[ \] data/);
    expect(shown.out).not.toMatch(/full for today/);
    site.write('.onprem/access/out/status.json', '{"connected":true,"full":true}');
    expect((await site.run(['access'])).out).toMatch(/Log: +full for today/);
    await site.run(['access', 'deny', 'settings']);
    await site.run(['access', 'hide', 'orders-db']);
    expect(policy()).toMatchObject({ allow: ['observe', 'logs'], hidden: ['orders-db'] });
    expect((await site.run(['access', 'console', '2h'])).code).toBe(1);
    expect((await site.run(['access', 'console', '9h', '--yes'])).code).toBe(1);
    await site.run(['access', 'console', '2h', '--yes']);
    expect(Math.round((Date.parse(policy().console ?? '') - Date.now()) / 60_000)).toBe(120);
    await site.run(['access', 'pause']);
    expect(policy().paused).toBe(true);
    expect((await site.run(['access', 'allow', '$(id)'])).code).toBe(1);

    const closed = await site.run(['access', 'disable', '--yes']);
    expect(closed.code, closed.out).toBe(0);
    expect(asked.at(-1)?.path).toMatch(/\/access\/close$/);
    expect([site.has('.onprem/access'), site.has('.onprem/agent.mjs'), site.has('.stub/agent')]).toEqual([false, false, false]);
  }, 60_000);

  it('closes what a restart of the server cut off with the next regular check', async () => {
    const site = siteOf({ address });
    const [old, fresh] = ['c', 'd'].map((letter) => letter.repeat(24));
    for (const id of [old, fresh]) site.write(`.onprem/access/work/${id}.task`, '');
    const before = new Date(Date.now() - 180_000);
    utimesSync(path.join(site.folder, `.onprem/access/work/${old}.task`), before, before);
    const checked = await site.run(['check', '--quiet']);
    expect(checked.code, checked.out).toBe(0);
    expect([site.result(old), site.result(fresh)]).toEqual(['failed 4\nThe script was interrupted while it worked on this.\n', null]);
    expect(readdirSync(path.join(site.folder, '.onprem/access/work'))).toEqual([`${fresh}.task`]);
  }, 60_000);

  it('keeps every part of the log when the access is closed, also when it was the vendor who ended it', async () => {
    const site = siteOf({ open: false, address });
    const enable = () => site.run(['access', 'enable', '--allow', 'observe', '--until', '30d', '--yes']);
    const kept = () => readdirSync(path.join(site.folder, '.onprem/log')).filter((name) => name.startsWith('access-2'));
    await enable();
    expect(kept()).toEqual([]);
    for (const [name, data] of Object.entries({ 'access.log.10': 'first\n', 'access.log.2': 'second\n', 'access.log.1': 'third\n', 'access.log': 'fourth\n' })) site.write(`.onprem/access/out/${name}`, data);
    site.write('elsewhere', 'secret\n');
    symlinkSync(path.join(site.folder, 'elsewhere'), path.join(site.folder, '.onprem/access/out/access.log.3'));
    site.write('.onprem/access/out/status.json', '{"ended":true}');
    const again = await enable();
    expect(again.code, again.out).toBe(0);
    expect(kept().map((name) => site.read(`.onprem/log/${name}`))).toEqual(['first\nsecond\nthird\nfourth\n']);
    expect(site.has('.onprem/access/out/access.log')).toBe(false);
    rmSync(path.join(site.folder, '.onprem/log', kept()[0]));
    site.write('.onprem/access/out/access.log', 'fifth\n');
    await site.run(['access', 'disable', '--yes']);
    expect(kept().map((name) => site.read(`.onprem/log/${name}`))).toEqual(['fifth\n']);
    expect(statSync(path.join(site.folder, '.onprem/log', kept()[0])).mode & 0o077).toBe(0);
  }, 60_000);

  it('runs no agent that was changed on the way', async () => {
    const site = siteOf({ open: false, address: `${address}/other` });
    const good = readFileSync(AGENT);
    const swapped = createServer((message, response) => {
      message.resume();
      response.end(message.url?.endsWith('.mjs') ? Buffer.concat([good, Buffer.from('\n')]) : '{}');
    });
    await new Promise<void>((resolve) => swapped.listen(0, '127.0.0.1', resolve));
    site.write('.onprem/config', `address=http://127.0.0.1:${(swapped.address() as AddressInfo).port}\nproduct=orders-suite\nname=Orders Suite\nlanguage=en\n`);
    const answer = await site.run(['access', 'enable', '--allow', 'observe', '--until', '1d', '--yes']);
    swapped.close();
    expect(answer.code).toBe(1);
    expect(answer.out).toMatch(/not the one this script knows/);
    expect([site.has('.onprem/access'), site.has('.onprem/agent.mjs')]).toEqual([false, false]);
  });
});
