import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { ownPlaceOf, placeSchema } from '@/core/onprem/model';
import type { ReportedTool, ServiceName, ToolPlace } from '@/core/onprem/tool';
import {
  carriedCommand,
  checkDraft,
  chosenPlace,
  cleanFolder,
  cleanScript,
  cleanServices,
  draftOf,
  enrolCommand,
  fetchCommand,
  isOlderScript,
  likelyPlace,
  pasteCommand,
  placeOf,
  placesOf,
  scriptPath,
  scriptUrl,
  serviceOf,
  setupCommand,
  shellWord,
  toolCommand,
} from '@/core/onprem/tool';

vi.mock('@/services/db/client', () => ({ prisma: {} }));

const SUM = 'a'.repeat(64);
const PLACE: ToolPlace = { folder: '/opt/orders', script: 'orders.sh' };
const reported = (over: Partial<ReportedTool> = {}): ReportedTool => ({ tool: '1.1.0', file: 'scripts/orders.sh', folder: '/srv/orders', ...over });
const service = (word: string) => serviceOf(word) as ServiceName;

describe('the name and place of the script', () => {
  it('takes any plain file name, also in a subfolder, and refuses what could end up elsewhere', () => {
    for (const name of ['orders.sh', 'orders-suite_2.sh', 'scripts/orders.sh', 'a/b/c/orders.sh', 'orders', './orders.sh', '  orders.sh ']) expect(cleanScript(name), name).toBe(name.trim().replace(/^\.\//, ''));
    for (const name of ['', '/orders.sh', '../orders.sh', 'scripts/../../orders.sh', '.orders.sh', 'scripts/.orders.sh', '-orders.sh', 'orders suite.sh', 'orders.txt', 'orders.sh/', 'a//b.sh', 'a/b/c/d/orders.sh', 'licence/orders.sh', 'licence', "o'rders.sh", 'orders$(id).sh', 'ordérs.sh', 'orders.sh\nid', `${'a'.repeat(120)}.sh`]) expect(cleanScript(name), name).toBeNull();
  });

  it('takes an absolute folder and nothing that climbs or needs quoting', () => {
    for (const [given, kept] of [['/opt/orders', '/opt/orders'], ['/opt/orders/', '/opt/orders'], [' /srv/orders suite ', null], ['/home/ops/orders-1.2_x', '/home/ops/orders-1.2_x'], ['opt/orders', null], ['/', null], ['', null], ['/opt/../etc', null], ['/opt/./orders', null], ['/opt//orders', null], ['/opt/$HOME', null], [`/${'a'.repeat(200)}`, null]] as const) expect(cleanFolder(given), given).toBe(kept);
  });

  it('keeps services with their kind and drops what is empty or named twice', () => {
    expect(cleanServices([service('project:shop'), service('unit:orders-api.service'), service('project:shop'), { kind: 'stack', name: '  ' }, { kind: 'container', name: ' orders-* ' }])).toEqual(['project:shop', 'unit:orders-api.service', 'container:orders-*']);
    for (const name of ['two words', 'a,b', '-x', 'a;id', 'a/b', '$(id)', 'a'.repeat(201)]) expect(cleanServices([{ kind: 'project', name }]), name).toBeNull();
    expect(cleanServices(Array.from({ length: 51 }, (_, index) => ({ kind: 'unit' as const, name: `u${index}` })))).toBeNull();
    for (const word of ['shop', 'pod:shop', 'project:', ':shop', 'project:a b']) expect(serviceOf(word), word).toBeNull();
  });

  it('fills in what was left empty and says which field is wrong', () => {
    const empty = { script: '', folder: ' ', services: [] };
    expect(checkDraft('orders-suite', empty)).toEqual({ place: { script: 'onprem.sh', folder: '/opt/orders-suite', services: [] }, wrong: [] });
    expect(checkDraft('orders-suite', { script: 'a b.sh', folder: 'opt', services: [{ kind: 'unit', name: 'a b' }] })).toEqual({ place: null, wrong: ['script', 'folder', 'services'] });
    expect(checkDraft('orders-suite', { ...empty, script: 'tools/orders.sh', folder: '/srv/x/', services: [{ kind: 'stack', name: 'shop' }] })).toEqual({ place: { script: 'tools/orders.sh', folder: '/srv/x', services: ['stack:shop'] }, wrong: [] });
    const kept = { script: 'orders.sh', folder: '', services: ['project:shop', 'broken'] };
    expect(chosenPlace('orders-suite', kept)).toEqual({ script: 'orders.sh', folder: '/opt/orders-suite', services: ['project:shop'] });
    expect(draftOf(kept)).toEqual({ script: 'orders.sh', folder: '', services: [{ kind: 'project', name: 'shop' }] });
  });

  it('is checked the same way when it is saved', () => {
    expect(placeSchema.parse({ script: ' ', folder: '' })).toEqual({ script: 'onprem.sh', folder: '', services: [] });
    expect(placeSchema.parse({ script: './tools/orders.sh', folder: '/srv/orders/', services: [{ kind: 'unit', name: 'orders-api' }] })).toEqual({ script: 'tools/orders.sh', folder: '/srv/orders', services: ['unit:orders-api'] });
    const wrong = (over: object) => placeSchema.safeParse({ script: '', folder: '', services: [], ...over }).error?.issues[0]?.message;
    expect([wrong({ script: '../x.sh' }), wrong({ folder: 'x' }), wrong({ services: [{ kind: 'unit', name: 'a b' }] })]).toEqual(['products.error.script', 'products.error.folder', 'products.error.services']);
    expect(ownPlaceOf(null)).toBeNull();
    expect(ownPlaceOf({ script: 'orders.sh' })).toBeNull();
    expect(ownPlaceOf({ script: 'orders.sh', folder: '', services: ['unit:x'], more: 1 })).toEqual({ script: 'orders.sh', folder: '', services: ['unit:x'] });
  });
});

describe('where the script is on each server', () => {
  it('goes by what the server says itself, then by the settings', () => {
    expect(placeOf(PLACE, null)).toEqual(PLACE);
    expect(placeOf(PLACE, reported({ tool: '' }))).toEqual(PLACE);
    expect(placeOf(PLACE, reported())).toEqual({ folder: '/srv/orders', script: 'scripts/orders.sh' });
    expect(placeOf(PLACE, reported({ file: '' }))).toEqual({ folder: '/srv/orders', script: 'orders.sh' });
    expect(placeOf(PLACE, reported({ tool: '1.0.0', file: '', folder: '' }))).toEqual({ folder: null, script: 'wizmoni-onprem.sh' });
  });

  it('puts servers with the same place together', () => {
    const servers = [
      { name: 'app-1', facts: reported() },
      { name: 'db-1', facts: reported({ folder: '/data/orders' }) },
      { name: 'app-2', facts: reported() },
      { name: 'old-1', facts: reported({ tool: '1.0.0', file: '', folder: '' }) },
    ];
    expect(placesOf(PLACE, servers)).toEqual([
      { folder: '/srv/orders', script: 'scripts/orders.sh', servers: ['app-1', 'app-2'] },
      { folder: '/data/orders', script: 'scripts/orders.sh', servers: ['db-1'] },
      { folder: null, script: 'wizmoni-onprem.sh', servers: ['old-1'] },
    ]);
    expect(placesOf({ ...PLACE, ...{ services: ['unit:x'] } }, [])).toEqual([{ ...PLACE, servers: [] }]);
  });

  it('names the new script for a command the former one does not know', () => {
    const old = { name: 'old-1', facts: reported({ tool: '1.0.0', file: '', folder: '' }) };
    const fresh = { name: 'app-1', facts: reported() };
    for (const words of ['access enable', 'access', 'services add orders-worker']) expect(placesOf(PLACE, [old], [words]), words).toEqual([{ ...PLACE, servers: ['old-1'] }]);
    expect(placesOf(PLACE, [old, fresh], ['access enable'])).toEqual([{ folder: '/srv/orders', script: 'scripts/orders.sh', servers: ['old-1', 'app-1'] }]);
    for (const words of ['upgrade', 'report', 'rollback', 'allow-managed yes']) expect(placesOf(PLACE, [old], [words]), words).toEqual([{ folder: null, script: 'wizmoni-onprem.sh', servers: ['old-1'] }]);
  });

  it('expects a server nobody heard from to be like the others of this customer', () => {
    const silent = { name: 'new-1', facts: reported({ tool: '', file: '', folder: '' }) };
    expect(placesOf(PLACE, [silent])).toEqual([{ ...PLACE, servers: ['new-1'] }]);
    expect(placesOf(PLACE, [silent, { name: 'app-1', facts: reported() }])).toEqual([{ folder: '/srv/orders', script: 'scripts/orders.sh', servers: ['new-1', 'app-1'] }]);
    expect(likelyPlace(PLACE, null, [reported({ tool: '1.0.0', file: '', folder: '' }), reported()])).toEqual({ folder: '/srv/orders', script: 'scripts/orders.sh' });
    expect(likelyPlace(PLACE, reported({ folder: '/mine' }), [reported()])).toEqual({ folder: '/mine', script: 'scripts/orders.sh' });
    expect(likelyPlace(PLACE, null, [reported({ tool: '1.0.0', file: '', folder: '' })])).toEqual(PLACE);
  });

  it('knows an older script by its version', () => {
    expect([isOlderScript(reported({ tool: '1.0.0' }), '1.1.0'), isOlderScript(reported(), '1.1.0'), isOlderScript(reported({ tool: '1.2.0' }), '1.1.0'), isOlderScript(reported({ tool: '' }), '1.1.0')]).toEqual([true, false, false, false]);
  });
});

describe('the commands that are shown', () => {
  it('run the script from anywhere and quote only what needs it', () => {
    expect(toolCommand(PLACE, 'check')).toBe('sudo sh /opt/orders/orders.sh check');
    expect(toolCommand({ folder: null, script: 'orders.sh' }, 'check')).toBe('sudo sh orders.sh check');
    expect(scriptPath({ folder: '/srv/orders', script: 'scripts/orders.sh' })).toBe('/srv/orders/scripts/orders.sh');
    expect([shellWord('/opt/a-b_c.1'), shellWord('two words'), shellWord("it's"), shellWord('orders-*'), shellWord('')]).toEqual(['/opt/a-b_c.1', "'two words'", "'it'\\''s'", "'orders-*'", "''"]);
  });

  it('connect a server with its folder, services and keys', () => {
    expect(enrolCommand(PLACE, 'https://updates.example.com', 'ABCD-EFGH', { keys: ['aa', 'bb'], services: ['project:shop', 'container:orders-*'] })).toBe(
      "sudo sh /opt/orders/orders.sh enroll https://updates.example.com ABCD-EFGH --app /opt/orders --services 'project:shop,container:orders-*' --key aa --key bb",
    );
    expect(enrolCommand({ folder: null, script: 'orders.sh' }, 'https://updates.example.com', 'ABCD-EFGH')).toBe('sudo sh orders.sh enroll https://updates.example.com ABCD-EFGH');
  });

  it('prepare a server from a package', () => {
    expect(setupCommand({ folder: '/opt/orders', script: 'tools/orders.sh' }, 'orders-suite-1.6.0.tar', { server: 'db 1', services: ['unit:orders-api'] })).toBe(
      "tar -xf orders-suite-1.6.0.tar orders.sh &&\nsudo mkdir -p /opt/orders &&\nsudo sh orders.sh setup orders-suite-1.6.0.tar --app /opt/orders --server 'db 1' --services unit:orders-api",
    );
    expect(setupCommand({ folder: null, script: 'orders.sh' }, 'a.tar')).toBe('tar -xf a.tar orders.sh &&\nsudo sh orders.sh setup a.tar');
  });

  it('put the script on a server in each of the three ways', () => {
    const place = { folder: '/opt/orders', script: 'tools/orders.sh' };
    expect(scriptUrl('https://updates.example.com/', 'server', 'orders.sh')).toBe('https://updates.example.com/api/onprem/tool/server/orders.sh');
    expect(fetchCommand('https://updates.example.com/api/onprem/tool/server/orders.sh', SUM, place).split(' &&\n')).toEqual([
      'curl -fsSL https://updates.example.com/api/onprem/tool/server/orders.sh -o orders.sh.new',
      `echo "${SUM}  orders.sh.new" | sha256sum -c`,
      'sudo sh orders.sh.new place /opt/orders/tools/orders.sh',
      'rm -f orders.sh.new',
    ]);
    expect(carriedCommand(SUM, place)).toBe(`echo "${SUM}  orders.sh" | sha256sum -c &&\nsudo sh orders.sh place /opt/orders/tools/orders.sh`);
    const pasted = pasteCommand('A'.repeat(200), SUM, place).split('\n');
    expect(pasted.at(4)).toBe(`' sh ${SUM} /opt/orders/tools/orders.sh <<'END'`);
    expect(pasted.slice(5)).toEqual(['A'.repeat(76), 'A'.repeat(76), 'A'.repeat(48), 'END', '']);
  });
});

describe('the files a server fetches', () => {
  const load = async () => ({ short: (await import('@/app/api/onprem/tool/[name]/route')).GET, long: (await import('@/app/api/onprem/tool/[name]/[file]/route')).GET });
  const request = new Request('https://updates.example.com/');
  const read = (name: string) => readFileSync(`public/${name}`);

  it('arrive under the name that was asked for, with their checksum', async () => {
    const { long } = await load();
    for (const [kind, source] of [['server', 'onprem-server.sh'], ['release', 'onprem-release.sh']] as const) {
      const response = await long(request, { params: Promise.resolve({ name: kind, file: 'orders-suite.sh' }) });
      const data = Buffer.from(await response.arrayBuffer());
      expect([response.status, data.equals(read(source)), response.headers.get('content-disposition'), response.headers.get('x-file-sha256')]).toEqual([200, true, 'attachment; filename="orders-suite.sh"', createHash('sha256').update(data).digest('hex')]);
    }
  });

  it('keep their former addresses, for servers that are out there', async () => {
    const { short } = await load();
    for (const [name, source] of [['wizmoni-onprem.sh', 'onprem-server.sh'], ['wizmoni-release.sh', 'onprem-release.sh'], ['onprem-access.mjs', 'onprem-access.mjs']] as const) {
      const response = await short(request, { params: Promise.resolve({ name }) });
      expect([response.status, Buffer.from(await response.arrayBuffer()).equals(read(source)), response.headers.get('content-disposition')]).toEqual([200, true, `attachment; filename="${name}"`]);
    }
  });

  it('are the only ones, whatever is asked for', async () => {
    const { short, long } = await load();
    for (const name of ['onprem-server.sh', 'server', 'favicon.ico', '../package.json', 'constructor', '__proto__', '']) expect((await short(request, { params: Promise.resolve({ name }) })).status, name).toBe(404);
    for (const [name, file] of [['agent', 'orders.sh'], ['server', '../orders.sh'], ['server', 'tools/orders.sh'], ['server', 'orders".sh'], ['server', 'orders.txt'], ['server', '-orders.sh'], ['server', './orders.sh'], ['constructor', 'orders.sh'], ['wizmoni-onprem.sh', 'orders.sh'], ['onprem-access.mjs', 'orders.sh']]) {
      expect((await long(request, { params: Promise.resolve({ name, file }) })).status, `${name}/${file}`).toBe(404);
    }
  });

  it('can be shown as text and as the packed text of the paste command', async () => {
    const { scriptFacts, scriptText } = await import('@/services/onprem/tool');
    const [facts, text] = [await scriptFacts(), await scriptText()];
    const script = read('onprem-server.sh');
    expect(facts).toEqual({ sha256: createHash('sha256').update(script).digest('hex'), version: /^TOOL_VERSION=(.*)$/m.exec(script.toString())?.[1], size: script.byteLength });
    expect(text && [text.text, gunzipSync(Buffer.from(text.packed, 'base64')).equals(script), text.sha256]).toEqual([script.toString(), true, facts?.sha256]);
  });
});
