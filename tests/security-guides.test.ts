import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { NginxDirective } from '@/core/proxies/nginx';
import { parseNginx, walkNginx } from '@/core/proxies/nginx';
import { isRepairId } from '@/core/cloudsec/repairs';
import { SECURITY_CHECKS } from '@/core/security/checks';
import type { Guide, GuideCode, GuideFacts, GuideSubject } from '@/core/security/guides';
import { GUIDE_CARES, GUIDE_CHOICES, GUIDE_PLACES, NO_SUBJECT, guideFor, guideSubject, hasGuide, unfinished } from '@/core/security/guides';
import { postgresConfigSchema, proxyConfigSchema, webappConfigSchema } from '@/core/resources/kinds';
import { readXml } from '@/core/security/imports/xml';
import { SECURITY_SAMPLES, sampleSubjects } from './helpers/security-samples';

const subjects = sampleSubjects();
const everyCode = (guide: Guide): GuideCode[] => [...guide.change, ...guide.apply, ...guide.verify];

function guidesOf(check: (typeof SECURITY_CHECKS)[number]): { name: string; guide: Guide }[] {
  const { kinds } = check;
  const fitting = Object.entries(subjects).filter(([, subject]) => (kinds === 'project' ? subject === NO_SUBJECT : subject.kind !== null && kinds.includes(subject.kind)));
  return fitting.map(([name, subject]) => ({ name, guide: guideFor(check.key, subject, SECURITY_SAMPLES[check.key])! }));
}

const all = SECURITY_CHECKS.flatMap((check) => guidesOf(check).map((item) => ({ check: check.key, ...item })));

function uniqueCodes(lang: string): { where: string; code: string }[] {
  const seen = new Map<string, string>();
  for (const { check, name, guide } of all) for (const item of everyCode(guide)) if (item.lang === lang && !seen.has(item.code)) seen.set(item.code, `${check} | ${name} | ${item.place}`);
  return [...seen].map(([code, where]) => ({ where, code }));
}

const problems = (lang: string, broken: (code: string) => string | null) => uniqueCodes(lang).flatMap(({ where, code }) => {
  const said = broken(code);
  return said ? [`${where}: ${said}\n${code}`] : [];
});

const thrown = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

function bash(script: string): string | null {
  const result = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
  return result.status === 0 ? null : result.stderr;
}

const guide = (check: string, subject: GuideSubject, facts: Partial<GuideFacts> = SECURITY_SAMPLES[check]) => guideFor(check, subject, facts)!;
const texts = (codes: readonly GuideCode[]) => codes.map((item) => item.code).join('\n');

describe('action catalogue', () => {
  it('knows every check, and only checks that exist', () => {
    expect(SECURITY_CHECKS.filter((check) => !hasGuide(check.key)).map((check) => check.key)).toEqual([]);
    expect(Object.keys(SECURITY_SAMPLES).sort()).toEqual(SECURITY_CHECKS.map((check) => check.key).sort());
    expect(guideFor('own.abc', NO_SUBJECT, {})).toBeNull();
    expect(guideFor('import.zap|1', NO_SUBJECT, {})).toBeNull();
    expect(all.length).toBeGreaterThan(1000);
  });

  it('gives something to do for every kind of resource a check looks at', () => {
    const silent = all.filter(({ guide: made }) => !made.change.length && !made.links.length).map(({ check, name }) => `${check} | ${name}`);
    expect(silent).toEqual([]);
  });

  it('has clean lines, known places, known cautions and links to follow', () => {
    const wrong = all.flatMap(({ check, name, guide: made }) => {
      const at = `${check} | ${name}`;
      return [
        ...everyCode(made).flatMap((item) => [
          ...(item.code.trim() ? [] : [`${at}: empty`]),
          ...(/undefined|\[object|NaN/.test(item.code) ? [`${at}: ${item.code}`] : []),
          ...(/[ \t]+$/m.test(item.code) ? [`${at}: blank at the end of a line`] : []),
          ...((GUIDE_PLACES as readonly string[]).includes(item.place) ? [] : [`${at}: place ${item.place}`]),
        ]),
        ...(made.care.length && made.care.every((care) => (GUIDE_CARES as readonly string[]).includes(care)) ? [] : [`${at}: care ${made.care.join()}`]),
        ...(new Set(made.care).size === made.care.length ? [] : [`${at}: a caution twice`]),
        ...(new Set(made.links.map((link) => link.url)).size === made.links.length ? [] : [`${at}: a link twice`]),
        ...made.links.filter((link) => !link.name || !/^https:\/\/[a-z0-9.-]+\/?/.test(link.url)).map((link) => `${at}: link ${link.url}`),
      ];
    });
    expect([...new Set(wrong)]).toEqual([]);
  });

  it('offers a choice only between things that can stand in for each other', () => {
    for (const { check, name, guide: made } of all) {
      for (const choice of GUIDE_CHOICES) {
        const ways = new Set(made.change.filter((item) => item.choice === choice).map((item) => `${item.place}/${item.lang}`));
        expect(ways.size === 1 ? `${check} | ${name}: ${choice}` : '').toBe('');
      }
      if (!made.change.length) expect(made.apply).toEqual([]);
    }
  });
});

describe('the lines themselves', () => {
  it('are shell commands that a shell can read', () => {
    const codes = uniqueCodes('bash');
    expect(codes.length).toBeGreaterThan(200);
    const together = codes.map(({ code }) => code).join('\n');
    if (bash(together) !== null) expect(codes.filter(({ code }) => bash(code) !== null).map(({ where, code }) => `${where}\n${code}`)).toEqual([]);
  });

  it('are valid YAML', () => {
    expect(problems('yaml', (code) => thrown(() => parse(code, { strict: true, uniqueKeys: true })))).toEqual([]);
  });

  it('are nginx directives that end where they should', () => {
    const blocks = new Set(['http', 'server', 'location', 'map', 'if', 'upstream', 'geo']);
    expect(
      problems('nginx', (code) => {
        const found: string[] = [];
        const open = (code.replace(/\$\{/g, '').match(/\{/g) ?? []).length;
        const close = (code.match(/\}/g) ?? []).length;
        if (open !== close) found.push('brackets');
        const list: NginxDirective[] = parseNginx(code);
        if (!list.length) found.push('nothing read');
        walkNginx(list, (directive) => {
          if (Boolean(directive.block) !== blocks.has(directive.name)) found.push(directive.name);
          if (/[{}]/.test(directive.name)) found.push(directive.name);
        });
        return found.length ? found.join() : null;
      }),
    ).toEqual([]);
  });

  it('are well-formed XML', () => {
    expect(uniqueCodes('xml').length).toBeGreaterThan(2);
    expect(problems('xml', (code) => thrown(() => readXml(code, { take: new Set(['clickhouse']), onNode: () => undefined })))).toEqual([]);
  });

  it('are TypeScript, Python and SQL that can be read', () => {
    expect(problems('ts', (code) => ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).diagnostics?.map((item) => ts.flattenDiagnosticMessageText(item.messageText, ' ')).join() || null)).toEqual([]);
    expect(problems('sql', (code) => (code.split('\n').filter((line) => line && !line.startsWith('\\')).at(-1)?.endsWith(';') === false ? 'no end' : null))).toEqual([]);
    expect(problems('json', (code) => thrown(() => JSON.parse(code)))).toEqual([]);
  });

  it('balance the brackets of Apache, Caddy, HAProxy and Envoy', () => {
    const count = (code: string, sign: RegExp) => (code.match(sign) ?? []).length;
    expect(problems('caddy', (code) => (count(code, /\{/g) === count(code, /\}/g) ? null : 'brackets'))).toEqual([]);
    expect(
      problems('apache', (code) => {
        const open = [...code.matchAll(/^\s*<([A-Za-z]+)[\s>]/gm)].map((match) => match[1]);
        const close = [...code.matchAll(/^\s*<\/([A-Za-z]+)>/gm)].map((match) => match[1]);
        return open.sort().join() === close.sort().join() ? null : 'sections';
      }),
    ).toEqual([]);
    expect(problems('haproxy', (code) => (/"[^"\n]*\$"/.test(code) ? 'a dollar sign in double quotes' : count(code, /"/g) % 2 ? 'quotes' : null))).toEqual([]);
  });
});

describe('lines for one resource', () => {
  it('name what the scan found', () => {
    expect(texts(guide('security.postgres.superusers', subjects['postgres docker']).change)).toMatch(/ALTER|CREATE/);
    expect(texts(guide('security.repository.branch', NO_SUBJECT).change)).toContain('repos/acme/shop/branches/main/protection');
    expect(texts(guide('security.web.files', subjects['nginx docker']).verify)).toContain("https://shop.acme.dev/.env");
    expect(texts(guide('security.version.behind', subjects['nginx docker']).change)).toContain(`image: nginx:${SECURITY_SAMPLES['security.version.behind'].params.latest}`);
    expect(texts(guide('security.attack.exploit', subjects['nginx docker']).change)).toContain('deny 192.0.2.44;');
  });

  it('follow the way the server runs', () => {
    const restart = (name: string) => texts(guide('security.redis.no_password', subjects[name]).apply) + texts(guide('security.clickhouse.logging', subjects[name.replace('redis', 'clickhouse')]).apply);
    expect(restart('redis docker')).toContain('docker restart orders-1');
    expect(restart('redis kubernetes')).toContain('kubectl -n shop rollout restart');
    expect(restart('redis other')).toContain('sudo systemctl restart clickhouse-server');
    expect(texts(guide('security.admin.open', subjects['nats docker']).change)).toContain('127.0.0.1:8222:8222');
    expect(texts(guide('security.admin.open', subjects['nats other']).change)).toContain('http: "YOUR_PRIVATE_ADDRESS:8222"');
    expect(guide('security.version.unsupported', subjects['postgres docker']).care).toEqual(['majorUpgrade']);
    expect(texts(guide('security.version.unsupported', subjects['postgres docker']).change)).toContain(`postgres-${String(SECURITY_SAMPLES['security.version.unsupported'].params.newest).split('.')[0]}:/var/lib/postgresql`);
    expect(texts(guide('security.version.unsupported', subjects.memorystore).change)).not.toContain('gcloud redis');
  });

  it('close ports of a container in the compose file, because Docker goes past ufw', () => {
    const ports = guide('security.host.ports', subjects['postgres docker']);
    expect(texts(ports.change)).not.toContain('ufw');
    expect(texts(ports.change)).toContain('orders:\n    ports:\n      - "127.0.0.1:5432:5432"');
    expect(texts(guide('security.attack.login', subjects['postgres docker']).change)).toContain('DOCKER-USER -s 192.0.2.44');
    expect(texts(guide('security.attack.login', subjects['postgres other']).change)).toContain('ufw prepend deny from 192.0.2.44');
    expect(texts(guide('security.attack.login', subjects['postgres gce']).change)).toContain('--source-ranges=2001:db8::7/128');
  });

  it('show the proxy in front, or every kind when it is not known', () => {
    const places = (name: string, check = 'security.web.headers') => guide(check, subjects[name]).change.map((item) => item.place);
    expect(places('nginx docker')).toEqual(['nginx']);
    expect(places('api run')).toEqual(['caddy']);
    expect(places('webapp nextjs none')[0]).toBe('next');
    expect(new Set(places('webapp auto none')).size).toBeGreaterThan(1);
    expect(guide('security.web.headers', subjects['caddy other']).care).not.toContain('inherit');
    expect(guide('security.web.headers', subjects['nginx docker']).care).toContain('inherit');
  });

  it('refuse on both the plain and the encrypted entrance of Traefik', () => {
    const made = parse(texts(guide('security.web.files', subjects['traefik docker']).change)) as { http: { routers: Record<string, { tls?: object }> } };
    expect(Object.values(made.http.routers).map((router) => Boolean(router.tls))).toEqual([false, true]);
  });

  it('write both header tables of Apache, so that headers of the application behind it change too', () => {
    const cookies = texts(guide('security.web.cookies', subjects['apache other']).change);
    expect(cookies).toContain('Header edit Set-Cookie');
    expect(cookies).toContain('Header always edit Set-Cookie');
  });

  it('never let a policy that is already there disappear', () => {
    expect(texts(guide('security.web.mixed', subjects['haproxy docker']).change)).toContain('add-header Content-Security-Policy');
    expect(texts(guide('security.web.mixed', subjects['caddy other']).change)).toContain('+Content-Security-Policy');
  });

  it('say where something still has to be filled in', () => {
    expect(unfinished(guide('security.host.ports', subjects['postgres docker']))).toBe(true);
    expect(unfinished(guide('security.redis.commands', subjects['redis docker']))).toBe(false);
  });
});

describe('names that come from outside', () => {
  const HOSTILE = ["x'; touch /tmp/marker #", '$(touch /tmp/marker)', '`marker`', '"; touch /tmp/marker; "', 'a\ntouch /tmp/marker', '</script><script>marker', 'marker;x', 'a|marker', 'a&marker', '{marker}'];

  const poisoned = (value: unknown, text: string): unknown => {
    if (typeof value === 'string') return isRepairId(value) ? value : text;
    if (Array.isArray(value)) return value.map((item) => poisoned(item, text));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, poisoned(item, text)])) : value;
  };

  const outsideQuotes = (script: string) => script.replace(/<<'JSON'\n[\s\S]*?\nJSON/g, '').replace(/'(?:[^']|'\\'')*'/g, "''").replace(/[\w./-]*(?:%[0-9A-F]{2}[\w./-]*)+/g, '');

  it.each(HOSTILE)('never become commands: %j', (text) => {
    const loose: string[] = [];
    for (const check of SECURITY_CHECKS) {
      const facts = poisoned(SECURITY_SAMPLES[check.key], text) as Partial<GuideFacts>;
      for (const { name } of guidesOf(check).filter((_item, index) => index % 5 === 0)) {
        for (const item of everyCode(guideFor(check.key, subjects[name], facts)!)) {
          if (item.lang === 'bash' && /marker/.test(outsideQuotes(item.code))) loose.push(`${check.key} | ${name}\n${item.code}`);
          if (item.lang !== 'bash' && item.lang !== 'sql' && /marker/.test(item.code) && !/^(html|ts)$/.test(item.lang)) loose.push(`${check.key} | ${name} | ${item.lang}\n${item.code}`);
        }
      }
    }
    expect([...new Set(loose)]).toEqual([]);
  });

  it('are quoted when the resource itself has an odd name', () => {
    const odd = guideSubject({ name: "Shop's database; rm", kind: 'postgres', config: postgresConfigSchema.parse({ address: '203.0.113.10', port: 5432, host: 'docker', docker: { container: "o'rders; touch marker" } }) }, []);
    const edge = guideSubject({ name: '$(marker)', kind: 'proxy', config: proxyConfigSchema.parse({ engine: 'nginx', sites: [{ url: 'https://shop.acme.dev' }], host: 'kubernetes', kubernetes: { apiUrl: 'https://192.0.2.9', namespace: 'a;marker', workload: 'deployment', name: '`marker`' } }) }, []);
    const web = guideSubject({ name: 'Web', kind: 'webapp', config: webappConfigSchema.parse({ url: "https://shop.acme.dev/'marker" }) }, []);
    const cloud = guideSubject({ name: 'Orders', kind: 'worker', config: { platform: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop; marker', name: "o'rders; touch marker" } } });
    const vm = guideSubject({ name: 'Orders', kind: 'postgres', config: { host: 'azure_vm', azure: { subscription: '11111111-2222-4333-8444-555555555555', group: '$(marker)', name: '`marker`' }, address: '203.0.113.10', port: 5432 } });
    const codes = SECURITY_CHECKS.flatMap((check) => [odd, edge, web, cloud, vm].filter((subject) => check.kinds === 'project' || check.kinds.includes(subject.kind!)).flatMap((subject) => everyCode(guideFor(check.key, subject, SECURITY_SAMPLES[check.key])!).filter((item) => item.lang === 'bash').map((item) => ({ check: check.key, code: item.code }))));
    expect(codes.filter(({ code }) => /[^\s\w/:@.=-]\s*marker/.test(outsideQuotes(code))).map(({ check, code }) => `${check}\n${code}`)).toEqual([]);
    const lines = [...new Set(codes.map(({ code }) => code))];
    if (bash(lines.join('\n')) !== null) expect(lines.filter((code) => bash(code) !== null)).toEqual([]);
  });
});
