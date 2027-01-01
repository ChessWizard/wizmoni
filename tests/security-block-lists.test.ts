import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProgramReader } from '@/core/security/block-lists';
import { hasProgram, listTag, listText, listVersion, posixSum, readTag, readerProgram, readerRemoval, readerSetup, renderList, traefikProvider } from '@/core/security/block-lists';
import { LIST_READERS } from '@/core/security/block-places';

const PROGRAMS = LIST_READERS.filter(hasProgram);
const ADDRESSES = ['198.51.100.7', '203.0.113.0/24', '2001:db8:5::/48', '192.0.2.1', 'junk; }'];

describe('the list of blocked addresses', () => {
  it('holds one address per line, IPv4 first and sorted, without what is no address', () => {
    expect(listText(ADDRESSES)).toBe('192.0.2.1\n198.51.100.7\n203.0.113.0/24\n2001:db8:5::/48\n');
    expect(listText([])).toBe('');
  });

  it('has the version the POSIX cksum program would say', () => {
    expect(posixSum('')).toBe('4294967295-0');
    expect(posixSum('123456789')).toBe('930766865-9');
    expect(listVersion(ADDRESSES)).toBe('785632434-54');
    expect(listVersion([...ADDRESSES].reverse())).toBe(listVersion(ADDRESSES));
  });

  it('is served as text, as JSON and as settings Traefik reads itself', () => {
    expect(renderList('text', ADDRESSES)).toBe(listText(ADDRESSES));
    expect(JSON.parse(renderList('json', ADDRESSES))).toEqual({ version: '785632434-54', addresses: ['192.0.2.1', '198.51.100.7', '203.0.113.0/24', '2001:db8:5::/48'] });
    const traefik = JSON.parse(renderList('traefik', ['192.0.2.1'])) as { http: { routers: Record<string, Record<string, unknown>>; middlewares: unknown } };
    expect(traefik.http.routers['wizmoni-blocked']).toEqual({ rule: 'ClientIP(`192.0.2.1`)', priority: 1_000_000, service: 'noop@internal', middlewares: ['wizmoni-blocked'] });
    expect(traefik.http.routers['wizmoni-blocked-tls'].tls).toEqual({});
    expect(renderList('traefik', [])).toBe('{}\n');
  });

  it('reads its own version back out of the header a reader sends', () => {
    const version = listVersion(ADDRESSES);
    expect([listTag('text', version), listTag('traefik', version)]).toEqual([`"${version}"`, `"${version}-traefik"`]);
    expect([readTag(listTag('text', version)), readTag(`W/${listTag('json', version)}`), readTag('"none"'), readTag(null)]).toEqual([version, version, null, null]);
  });

  it('names the address in the lines for Traefik', () => {
    expect(traefikProvider('https://console.acme.test/list?key=a')).toBe('providers:\n  http:\n    endpoint: "https://console.acme.test/list?key=a"\n    pollInterval: "60s"\n');
  });
});

describe('the setup of a server that reads the list', () => {
  const address = 'https://console.acme.test/api/security/blocked/p1?key=k&confirm=1';

  it.each(PROGRAMS)('is whole for %s: every part ends where it should', async (reader) => {
    const setup = readerSetup(reader, address);
    for (const mark of ['ADDRESS', 'PROGRAM', 'SERVICE', 'TIMER']) expect(setup.split('\n').filter((line) => line === `WIZMONI_${mark}`), mark).toHaveLength(1);
    expect(setup).toContain(readerProgram(reader));
    expect(setup).toContain(`url = "${address}"`);
    expect(setup.indexOf('install -m 0600 /dev/null /etc/wizmoni/blocked.curl')).toBeLessThan(setup.indexOf('url = '));
    for (const text of [setup, readerProgram(reader), readerRemoval(reader)]) await expect(syntax(text)).resolves.toBe('');
  });

  it('never puts the address on a command line', () => {
    for (const reader of PROGRAMS) expect(readerProgram(reader)).not.toMatch(/https?:/);
  });
});

function syntax(text: string): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile('sh', ['-n'], (error, _out, said) => resolve(error ? said || error.message : ''));
    child.stdin?.end(text);
  });
}

const TOOL = `#!/bin/sh
echo "$(basename "$0") $*" >> "$ROOT/log"
case "$(basename "$0") $1" in
  'nft list') [ -f "$ROOT/loaded" ]; exit ;;
  'nft -f') touch "$ROOT/loaded" ;;
esac
if [ -f "$ROOT/refuse" ]; then
  echo 'configuration test failed'
  exit 1
fi
`;

describe('the program that keeps a server in step with the list', () => {
  let root = '';
  let server: Server;
  let body = '';
  let status = 200;
  let asked: string[] = [];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'wizmoni-list-'));
    for (const folder of ['bin', 'etc/wizmoni', 'etc/nginx/conf.d', 'etc/haproxy', 'etc/httpd/conf.d']) mkdirSync(join(root, folder), { recursive: true });
    for (const tool of ['nginx', 'haproxy', 'apachectl', 'systemctl', 'nft']) {
      writeFileSync(join(root, 'bin', tool), TOOL);
      chmodSync(join(root, 'bin', tool), 0o755);
    }
    writeFileSync(join(root, 'etc/haproxy/haproxy.cfg'), 'frontend web\n    bind :80\n');
    asked = [];
    status = 200;
    server = createServer((request, response) => {
      const has = request.headers['if-none-match'] ?? '';
      asked.push(has);
      if (status === 200 && has === `"${posixSum(body)}"`) response.writeHead(304).end();
      else response.writeHead(status, { etag: `"${posixSum(body)}"` }).end(status === 200 ? body : 'no');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    writeFileSync(join(root, 'etc/wizmoni/blocked.curl'), `url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/list"\n`);
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  const run = (reader: ProgramReader) =>
    new Promise<{ code: number; said: string }>((resolve) => {
      const child = execFile('sh', ['-s'], { env: { ...process.env, ROOT: root, PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}` } }, (error, out, said) => resolve({ code: error ? Number(error.code) : 0, said: `${out}${said}` }));
      child.stdin?.end(readerProgram(reader).replaceAll('/etc/', `${root}/etc/`));
    });
  const file = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  const log = () => (file('log') ?? '').replaceAll(root, '').split('\n').filter(Boolean);

  it('writes the lines of nginx, tries them, loads them and says which list is in place', async () => {
    body = listText(ADDRESSES);
    expect(await run('nginx')).toEqual({ code: 0, said: '' });
    expect(file('etc/nginx/conf.d/00-wizmoni-blocked.conf')).toBe('deny 192.0.2.1;\ndeny 198.51.100.7;\ndeny 203.0.113.0/24;\ndeny 2001:db8:5::/48;\n');
    expect(file('etc/wizmoni/blocked.txt')).toBe(body);
    expect(log()).toEqual(['nginx -t', 'nginx -s reload']);
    expect(asked).toEqual(['"none"', '"785632434-54"']);
    expect((await run('nginx')).code).toBe(0);
    expect(log()).toHaveLength(2);
    expect(asked).toHaveLength(3);
  });

  it('writes the file again when somebody took it away', async () => {
    body = listText(ADDRESSES);
    await run('nginx');
    rmSync(join(root, 'etc/nginx/conf.d/00-wizmoni-blocked.conf'));
    await run('nginx');
    expect(file('etc/nginx/conf.d/00-wizmoni-blocked.conf')).toContain('deny 192.0.2.1;');
  });

  it('puts the earlier list back when the proxy refuses the new one, and does not say it is in place', async () => {
    body = listText(['192.0.2.1']);
    await run('nginx');
    body = listText(['192.0.2.1', '198.51.100.7']);
    writeFileSync(join(root, 'refuse'), '');
    const outcome = await run('nginx');
    expect(outcome.code).toBe(1);
    expect(outcome.said).toContain('configuration test failed');
    expect(file('etc/nginx/conf.d/00-wizmoni-blocked.conf')).toBe('deny 192.0.2.1;\n');
    expect(asked[asked.length - 1]).toBe(`"${posixSum(listText(['192.0.2.1']))}"`);
  });

  it('changes nothing for a list that holds anything but addresses, or when wizmoni does not answer well', async () => {
    body = '192.0.2.1\n192.0.2.2; } server { listen 81\n';
    const strange = await run('nginx');
    expect([strange.code, strange.said.trim()]).toEqual([1, 'The list holds a line that is not an address, so nothing was changed']);
    status = 503;
    const down = await run('nginx');
    expect([down.code, down.said.trim()]).toEqual([1, 'wizmoni answered 503']);
    expect([file('etc/nginx/conf.d/00-wizmoni-blocked.conf'), log()]).toEqual([null, []]);
  });

  it('lifts every address when the list is empty', async () => {
    body = listText(['192.0.2.1']);
    await run('nginx');
    body = '';
    expect((await run('nginx')).code).toBe(0);
    expect(file('etc/nginx/conf.d/00-wizmoni-blocked.conf')).toBe('');
    expect(asked[asked.length - 1]).toBe('"4294967295-0"');
  });

  it('tells HAProxy only once its configuration reads the list', async () => {
    writeFileSync(join(root, 'etc/haproxy/wizmoni-blocked.lst'), '');
    body = listText(['192.0.2.1', '2001:db8::7']);
    const early = await run('haproxy');
    expect([early.code, early.said.replaceAll(root, '').trim()]).toEqual([1, 'haproxy.cfg does not read /etc/haproxy/wizmoni-blocked.lst yet']);
    expect([file('etc/haproxy/wizmoni-blocked.lst'), log()]).toEqual(['', []]);
    writeFileSync(join(root, 'etc/haproxy/haproxy.cfg'), `frontend web\n    tcp-request connection reject if { src -f ${root}/etc/haproxy/wizmoni-blocked.lst }\n`);
    expect((await run('haproxy')).code).toBe(0);
    expect(file('etc/haproxy/wizmoni-blocked.lst')).toBe(body);
    expect(log()).toEqual(['haproxy -c -f /etc/haproxy/haproxy.cfg', 'systemctl reload haproxy']);
  });

  it('writes one section per fifty addresses for Apache', async () => {
    const many = Array.from({ length: 51 }, (_, index) => `192.0.2.${index + 1}`);
    body = listText(many);
    expect((await run('apache')).code).toBe(0);
    const lines = (file('etc/httpd/conf.d/wizmoni-blocked.conf') ?? '').split('\n');
    expect(lines.filter((line) => line.startsWith('<If "-R \'')).map((line) => line.split(' || ').length)).toEqual([50, 1]);
    expect(lines.slice(-5)).toEqual(["</If>", "<If \"-R '192.0.2.51'\">", '    Require all denied', '</If>', '']);
    expect(lines.filter((line) => line === '</If>')).toHaveLength(2);
    expect(log()).toEqual(['apachectl -t', 'apachectl graceful']);
  });

  it('keeps two sets in the firewall of the server and loads them again after a restart', async () => {
    body = listText(ADDRESSES);
    expect((await run('firewall')).code).toBe(0);
    const rules = file('etc/wizmoni/blocked.nft') ?? '';
    expect(rules).toContain('elements = { 192.0.2.1,198.51.100.7,203.0.113.0/24 }');
    expect(rules).toContain('elements = { 2001:db8:5::/48 }');
    expect(rules.indexOf('delete table inet wizmoni_blocked')).toBeLessThan(rules.indexOf('table inet wizmoni_blocked {'));
    rmSync(join(root, 'loaded'));
    await run('firewall');
    expect(log().filter((line) => line.startsWith('nft -f'))).toHaveLength(2);
    body = '';
    await run('firewall');
    expect(file('etc/wizmoni/blocked.nft')).not.toContain('elements');
  });
});
