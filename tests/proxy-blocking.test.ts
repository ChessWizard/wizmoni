import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { APACHE_FILE, planApache } from '@/core/proxies/blocking/apache';
import type { CaddyServer } from '@/core/proxies/blocking/caddy';
import { caddyRoute, planCaddy } from '@/core/proxies/blocking/caddy';
import { HAPROXY_LIST, planHaproxy } from '@/core/proxies/blocking/haproxy';
import type { KubeContainer, KubeVolume } from '@/core/proxies/blocking/kube';
import { kubeFiles, kubeWay, mapKeyOf, mapPlaces, mergedCidrs, mergedSnippet, traefikObjects } from '@/core/proxies/blocking/kube';
import type { FilePlan, ProxyFiles } from '@/core/proxies/blocking/model';
import { OWN_MARK, globMatches, locksOf, treeOf, withoutOwnBlock } from '@/core/proxies/blocking/model';
import { NGINX_FILE, nginxUnread, planNginx } from '@/core/proxies/blocking/nginx';
import { TRAEFIK_FILE, planTraefik, traefikConfig, traefikFiles } from '@/core/proxies/blocking/traefik';

const BOTH = ['2001:db8::7', '203.0.113.9', '198.51.100.0/24', 'junk; allow all', '203.0.113.9'];

function proxy(files: Record<string, string>, more: Partial<Omit<ProxyFiles, 'files' | 'folders' | 'locked'>> & { folders?: string[]; locked?: string[] } = {}): ProxyFiles {
  const { folders = [], locked = [], ...rest } = more;
  return {
    files: new Map(Object.entries(files)),
    folders: new Set(folders),
    command: [],
    env: {},
    locked: (path) => locked.find((item) => path === item || path.startsWith(`${item}/`)) ?? null,
    ...rest,
  };
}

function after(source: ProxyFiles, plan: FilePlan): ProxyFiles {
  const files = new Map(source.files);
  for (const change of plan.changes) {
    if (change.after === null) files.delete(change.path);
    else files.set(change.path, change.after);
  }
  return { ...source, files };
}

const paths = (plan: FilePlan) => plan.changes.map((change) => change.path);
const written = (plan: FilePlan, path: string) => plan.changes.find((change) => change.path === path)?.after ?? null;

describe('nginx', () => {
  const MAIN = 'user nginx;\nevents { worker_connections 1024; }\n\nhttp {\n    include /etc/nginx/mime.types;\n    include /etc/nginx/conf.d/*.conf;\n}\n';
  const SITE = 'server {\n    listen 80;\n    server_name shop.acme.test;\n    location / { proxy_pass http://shop:8080; }\n}\n';
  const official = () => proxy({ '/etc/nginx/nginx.conf': MAIN, '/etc/nginx/conf.d/default.conf': SITE });

  it('writes one file into the folder the http block reads, IPv4 first, and tests it before loading it', () => {
    const plan = planNginx(official(), BOTH);
    const path = `/etc/nginx/conf.d/${NGINX_FILE}`;
    expect(plan.problem).toBeNull();
    expect(paths(plan)).toEqual([path]);
    expect(written(plan, path)?.split('\n').slice(1)).toEqual(['deny 198.51.100.0/24;', 'deny 203.0.113.9;', 'deny 2001:db8::7;', '']);
    expect(plan.changes[0]).toMatchObject({ before: null, own: true });
    expect(plan.changes[0].added).toContain('deny 203.0.113.9;');
    expect([plan.test, plan.shows, plan.reload]).toEqual([['nginx', '-T'], `# configuration file ${path}:`, { command: ['nginx', '-s', 'reload'] }]);
  });

  it('changes nothing twice, follows the list and leaves no trace when it goes', () => {
    const start = official();
    const once = after(start, planNginx(start, BOTH));
    expect(planNginx(once, BOTH).changes).toEqual([]);
    const fewer = planNginx(once, ['203.0.113.9']);
    expect(written(fewer, `/etc/nginx/conf.d/${NGINX_FILE}`)).not.toContain('198.51.100');
    const none = after(once, planNginx(once, null));
    expect(Object.fromEntries(none.files)).toEqual(Object.fromEntries(start.files));
  });

  it('keeps the file with no rule in it while nothing is blocked', () => {
    expect(written(planNginx(official(), []), `/etc/nginx/conf.d/${NGINX_FILE}`)).not.toContain('deny');
  });

  it('puts one include line into the main file when the folder cannot be written to, and takes exactly that out again', () => {
    const start = proxy({ '/etc/nginx/nginx.conf': MAIN, '/etc/nginx/conf.d/default.conf': SITE }, { locked: ['/etc/nginx/conf.d'] });
    const plan = planNginx(start, ['203.0.113.9']);
    expect(paths(plan)).toEqual(['/etc/nginx/wizmoni-blocked.conf', '/etc/nginx/nginx.conf']);
    expect(written(plan, '/etc/nginx/nginx.conf')).toBe(MAIN.replace('http {\n', `http {\n    include /etc/nginx/wizmoni-blocked.conf; ${OWN_MARK}\n`));
    expect(plan.shows).toBe('# configuration file /etc/nginx/wizmoni-blocked.conf:');
    const done = after(start, plan);
    expect(planNginx(done, ['203.0.113.9']).changes).toEqual([]);
    expect(Object.fromEntries(after(done, planNginx(done, null)).files)).toEqual(Object.fromEntries(start.files));
  });

  it('writes the rules themselves when only the main file can be written to', () => {
    const start = proxy({ '/etc/nginx/nginx.conf': MAIN }, { locked: ['/etc/nginx/conf.d', '/etc/nginx/wizmoni-blocked.conf'] });
    const plan = planNginx(start, ['203.0.113.9']);
    expect(paths(plan)).toEqual(['/etc/nginx/nginx.conf']);
    expect(plan.shows).toBeNull();
    expect(written(plan, '/etc/nginx/nginx.conf')).toContain('http {\n    # wizmoni: blocked addresses, start\n    deny 203.0.113.9;\n    # wizmoni: blocked addresses, end\n    include /etc/nginx/mime.types;');
    const done = after(start, plan);
    expect(after(done, planNginx(done, null)).files.get('/etc/nginx/nginx.conf')).toBe(MAIN);
  });

  it('says what stands in the way when nothing can be written', () => {
    const locked = planNginx(proxy({ '/etc/nginx/nginx.conf': MAIN, '/etc/nginx/conf.d/default.conf': SITE }, { locked: ['/etc/nginx'] }), BOTH);
    expect(locked.problem).toEqual({ key: 'security.place.problem.readOnly', params: { place: '/etc/nginx', file: `/etc/nginx/conf.d/${NGINX_FILE}` } });
    const alone = planNginx(proxy({ '/etc/nginx/nginx.conf': 'events {}\nhttp { server { listen 80; } }\n' }, { locked: ['/etc/nginx'] }), BOTH);
    expect(alone.problem).toMatchObject({ key: 'security.place.problem.nginxInclude', code: { lang: 'nginx' } });
    expect(planNginx(proxy({}), BOTH).problem).toMatchObject({ key: 'security.place.problem.noMain', params: { file: '/etc/nginx/nginx.conf' } });
    expect(planNginx(proxy({ '/etc/nginx/nginx.conf': 'events {}\nstream { }\n' }), BOTH).problem?.key).toBe('security.place.problem.noHttp');
  });

  it('is not confused by braces in comments and strings', () => {
    const text = '# http { }\nevents {}\nlog_format x "http {";\nhttp { # the sites {\n    server { listen 80; }\n}\n';
    const plan = planNginx(proxy({ '/etc/nginx/nginx.conf': text }), ['203.0.113.9']);
    expect(written(plan, '/etc/nginx/nginx.conf')).toContain(`\nhttp {\n    include /etc/nginx/wizmoni-blocked.conf; ${OWN_MARK} # the sites {\n`);
  });

  it('names the places whose own rules win over the list', () => {
    const site = 'server {\n  server_name shop.acme.test;\n  location /health { allow all; }\n  location /office { allow 10.0.0.0/8; deny all; }\n  location /partner { allow 203.0.113.0/24; deny all; }\n}\nserver { server_name open.acme.test; deny 192.0.2.1; }\n';
    const holes = (addresses: string[]) => planNginx(proxy({ '/etc/nginx/nginx.conf': MAIN, '/etc/nginx/conf.d/default.conf': site }), addresses).notes.find((note) => note.key === 'security.place.note.ownRules')?.params;
    expect(holes(['203.0.113.9'])).toEqual({ places: 'shop.acme.test · location /health, shop.acme.test · location /partner, open.acme.test', count: 3 });
    expect(holes(['192.0.2.1'])).toEqual({ places: 'shop.acme.test · location /health', count: 1 });
  });

  it('mentions the visitor address only while nginx does not read it, and TCP ports only when there are some', () => {
    const keys = (text: string) => planNginx(proxy({ '/etc/nginx/nginx.conf': text }), ['203.0.113.9']).notes.map((note) => note.key);
    expect(keys('http { }\n')).toEqual(['security.place.note.nginxVisitor']);
    expect(keys('http { real_ip_header X-Forwarded-For; }\nstream { server { listen 5432; } }\n')).toEqual(['security.place.note.stream']);
  });

  it('follows the configuration the container was started with', () => {
    const plan = planNginx(proxy({ '/srv/edge/main.conf': 'http { include sites/*.conf; }\n', '/srv/edge/sites/a.conf': SITE }, { command: ['nginx', '-c', '/srv/edge/main.conf', '-g', 'daemon off;'] }), ['203.0.113.9']);
    expect(paths(plan)).toEqual([`/srv/edge/sites/${NGINX_FILE}`]);
    expect(plan.test).toEqual(['nginx', '-T', '-c', '/srv/edge/main.conf']);
    expect(plan.reload).toEqual({ command: ['nginx', '-c', '/srv/edge/main.conf', '-s', 'reload'] });
    const resty = planNginx(proxy({ '/usr/local/openresty/nginx/conf/nginx.conf': 'http { include /etc/nginx/conf.d/*.conf; }\n' }, { folders: ['/etc/nginx/conf.d'] }), ['203.0.113.9']);
    expect(resty.test?.[0]).toBe('/usr/local/openresty/nginx/sbin/nginx');
    expect(paths(resty)).toEqual([`/etc/nginx/conf.d/${NGINX_FILE}`]);
  });

  it('asks for the folders it has not read yet', () => {
    const source = proxy({ '/etc/nginx/nginx.conf': 'http { include /srv/sites/*.conf; include extra.conf; include conf.d/*.conf; }\n' }, { folders: ['/etc/nginx/conf.d'] });
    expect(nginxUnread(source)).toEqual(['/srv/sites', '/etc/nginx/extra.conf']);
  });
});

describe('HAProxy', () => {
  const CONFIG = 'global\n  log stdout format raw local0\n\ndefaults\n  mode http\n\nfrontend web\n  bind :80\n  default_backend shop\n\nlisten stats\n  bind :8404\n  stats enable\n\nbackend shop\n  server one shop:8080\n';
  const MAIN = '/usr/local/etc/haproxy/haproxy.cfg';
  const entry = ['docker-entrypoint.sh', 'haproxy', '-f', MAIN];
  const start = () => proxy({ [MAIN]: CONFIG }, { command: entry });

  it('keeps a list and one line in front of everything else in every entrance', () => {
    const plan = planHaproxy(start(), BOTH);
    const list = `/usr/local/etc/haproxy/${HAPROXY_LIST}`;
    expect(paths(plan)).toEqual([list, MAIN]);
    expect(written(plan, list)?.split('\n').slice(1)).toEqual(['198.51.100.0/24', '203.0.113.9', '2001:db8::7', '']);
    const line = `  tcp-request connection reject if { src -f ${list} } ${OWN_MARK}\n`;
    expect(written(plan, MAIN)).toBe(CONFIG.replace('frontend web\n', `frontend web\n${line}`).replace('listen stats\n', `listen stats\n${line}`));
    expect([plan.test, plan.reload]).toEqual([['haproxy', '-c', '-f', MAIN], { signal: 'HUP' }]);
  });

  it('touches only the list from then on, and puts the configuration back byte for byte', () => {
    const once = after(start(), planHaproxy(start(), BOTH));
    expect(planHaproxy(once, BOTH).changes).toEqual([]);
    expect(paths(planHaproxy(once, ['203.0.113.9']))).toEqual([`/usr/local/etc/haproxy/${HAPROXY_LIST}`]);
    expect(Object.fromEntries(after(once, planHaproxy(once, null)).files)).toEqual({ [MAIN]: CONFIG });
  });

  it('compares the visitor behind another proxy', () => {
    const lines = (frontend: string) => written(planHaproxy(proxy({ [MAIN]: frontend }, { command: entry }), ['203.0.113.9']), MAIN)?.split('\n').map((line) => line.trim());
    expect(lines('frontend web\n  bind :80 accept-proxy\n')?.[1]).toMatch(/^tcp-request session reject/);
    const behind = lines('frontend web\n  bind :80\n  http-request set-src req.hdr(X-Real-IP) if { src 10.0.0.0/8 }\n  http-request deny if { path /x }\n');
    expect(behind?.[2]).toMatch(/^http-request set-src/);
    expect(behind?.[3]).toMatch(/^http-request deny if \{ src -f/);
    expect(planHaproxy(start(), ['203.0.113.9']).notes.map((note) => note.key)).toEqual(['security.place.note.haproxyVisitor']);
  });

  it('writes the addresses into the configuration when no list can stand beside it', () => {
    const many = Array.from({ length: 45 }, (_, index) => `203.0.113.${index + 1}`);
    const source = proxy({ [MAIN]: CONFIG }, { command: entry, locked: [`/usr/local/etc/haproxy/${HAPROXY_LIST}`] });
    const plan = planHaproxy(source, many);
    expect(paths(plan)).toEqual([MAIN]);
    expect(written(plan, MAIN)?.match(/tcp-request connection reject/g)).toHaveLength(4);
    expect(after(source, planHaproxy(after(source, plan), null)).files.get(MAIN)).toBe(CONFIG);
  });

  it('refuses one that would stop instead of reloading, one without an entrance and one that cannot be written to', () => {
    expect(planHaproxy(proxy({ [MAIN]: CONFIG }, { command: ['haproxy', '-f', MAIN] }), BOTH).problem).toMatchObject({ key: 'security.place.problem.haproxyReload', code: { text: 'global\n    master-worker' } });
    expect(planHaproxy(proxy({ [MAIN]: `${CONFIG}\n` }, { command: ['haproxy', '-W', '-f', MAIN] }), BOTH).problem).toBeNull();
    expect(planHaproxy(proxy({ [MAIN]: CONFIG.replace('global\n', 'global\n  master-worker\n') }, { command: ['haproxy', '-f', MAIN] }), BOTH).problem).toBeNull();
    expect(planHaproxy(proxy({ [MAIN]: 'backend shop\n  server one shop:80\n' }, { command: entry }), BOTH).problem?.key).toBe('security.place.problem.noFrontend');
    expect(planHaproxy(proxy({ [MAIN]: CONFIG }, { command: entry, locked: ['/usr/local/etc/haproxy'] }), BOTH).problem?.key).toBe('security.place.problem.readOnly');
    expect(planHaproxy(proxy({}, { command: entry }), BOTH).problem?.key).toBe('security.place.problem.noMain');
  });
});

describe('Apache', () => {
  const HTTPD = '/usr/local/apache2/conf/httpd.conf';
  const PLAIN = 'ServerRoot "/usr/local/apache2"\nListen 80\n#IncludeOptional conf/extra/*.conf\n<IfModule proxy_html_module>\nInclude conf/extra/proxy-html.conf\n</IfModule>\n';

  it('adds one line to a configuration that reads no folder, and takes it out again', () => {
    const start = proxy({ [HTTPD]: PLAIN });
    const plan = planApache(start, BOTH);
    const own = `/usr/local/apache2/conf/${APACHE_FILE}`;
    expect(paths(plan)).toEqual([own, HTTPD]);
    expect(written(plan, own)).toContain(`<If "-R '198.51.100.0/24' || -R '203.0.113.9' || -R '2001:db8::7'">\n    Require all denied\n</If>\n`);
    expect(written(plan, HTTPD)).toBe(`${PLAIN}\n# wizmoni: blocked addresses, start\nIncludeOptional "${own}"\n# wizmoni: blocked addresses, end\n`);
    expect([plan.test, plan.reload]).toEqual([['httpd', '-t'], { command: ['httpd', '-k', 'graceful'] }]);
    const once = after(start, plan);
    expect(planApache(once, BOTH).changes).toEqual([]);
    const cleared = after(once, planApache(once, null));
    expect([...cleared.files.keys()]).toEqual([HTTPD]);
    expect(cleared.files.get(HTTPD)?.trimEnd()).toBe(PLAIN.trimEnd());
  });

  it('uses a folder the server reads for every site, but not one that only a single site reads', () => {
    const debian = proxy({ '/etc/apache2/apache2.conf': '<VirtualHost *:80>\n  IncludeOptional /etc/apache2/one-site/*.conf\n</VirtualHost>\nIncludeOptional conf-enabled/*.conf\nIncludeOptional sites-enabled/*.conf\n' }, { folders: ['/etc/apache2/one-site', '/etc/apache2/conf-enabled', '/etc/apache2/sites-enabled'] });
    const plan = planApache(debian, ['203.0.113.9']);
    expect(paths(plan)).toEqual([`/etc/apache2/conf-enabled/${APACHE_FILE}`]);
    expect(plan.test?.[0]).toBe('apache2ctl');
  });

  it('splits a long list, and says what is missing when nothing can be written', () => {
    const many = Array.from({ length: 120 }, (_, index) => `203.0.113.${index + 1}`);
    expect(written(planApache(proxy({ [HTTPD]: PLAIN }), many), `/usr/local/apache2/conf/${APACHE_FILE}`)?.match(/<If /g)).toHaveLength(3);
    expect(planApache(proxy({ [HTTPD]: PLAIN }, { locked: ['/usr/local/apache2/conf'] }), many).problem).toMatchObject({ key: 'security.place.problem.apacheInclude', code: { lang: 'apache' } });
    expect(planApache(proxy({}), many).problem?.key).toBe('security.place.problem.noMain');
  });
});

describe('Traefik', () => {
  const STATIC = 'entryPoints:\n  web:\n    address: ":80"\nproviders:\n  file:\n    directory: /etc/traefik/dynamic\n    watch: true\n';
  const start = () => proxy({ '/etc/traefik/traefik.yml': STATIC }, { folders: ['/etc/traefik/dynamic'] });

  it('writes a router in front of all others that lets nobody through', () => {
    const plan = planTraefik(start(), BOTH, '3.3.0');
    const path = `/etc/traefik/dynamic/${TRAEFIK_FILE}`;
    expect(paths(plan)).toEqual([path]);
    const file = parse(written(plan, path)!) as { http: { routers: Record<string, { rule: string; priority: number; tls?: object }> } };
    expect(file).toEqual(traefikConfig(BOTH, '3.3.0'));
    expect(file.http.routers['wizmoni-blocked'].rule).toBe('ClientIP(`198.51.100.0/24`) || ClientIP(`203.0.113.9`) || ClientIP(`2001:db8::7`)');
    expect(Object.values(file.http.routers).map((router) => router.tls)).toEqual([undefined, {}]);
    expect(plan.reload).toEqual({ itself: true });
    const once = after(start(), plan);
    expect(planTraefik(once, BOTH, '3.3.0').changes).toEqual([]);
    expect(paths(planTraefik(once, null))).toEqual([path]);
    expect(parse(written(planTraefik(once, []), path)!)).toBeNull();
  });

  it('uses the name older versions know', () => {
    expect(written(planTraefik(start(), BOTH, '2.10.7'), `/etc/traefik/dynamic/${TRAEFIK_FILE}`)).toContain('ipWhiteList');
    expect(written(planTraefik(start(), BOTH, '2.11.0'), `/etc/traefik/dynamic/${TRAEFIK_FILE}`)).toContain('ipAllowList');
  });

  it('finds its folder in the start options, the environment and a TOML file', () => {
    expect(traefikFiles(proxy({}, { command: ['traefik', '--providers.file.directory=/rules', '--providers.file.watch=false'] }))).toEqual({ folder: '/rules', file: '', watch: false });
    expect(traefikFiles(proxy({}, { env: { TRAEFIK_PROVIDERS_FILE_DIRECTORY: '/rules' } }))).toEqual({ folder: '/rules', file: '', watch: true });
    expect(traefikFiles(proxy({ '/etc/traefik/traefik.toml': '[providers.docker]\n  directory = "/no"\n[providers.file]\n  directory = "/rules"\n[log]\n  level = "INFO"\n' }))).toEqual({ folder: '/rules', file: '', watch: true });
  });

  it('says what the static configuration lacks', () => {
    const problem = (text: string) => planTraefik(proxy({ '/etc/traefik/traefik.yml': text }), BOTH).problem;
    expect(problem('providers:\n  docker: {}\n')).toMatchObject({ key: 'security.place.problem.traefikFolder', code: { lang: 'yaml' } });
    expect(problem('providers:\n  file:\n    filename: /etc/traefik/dynamic.yml\n')).toMatchObject({ key: 'security.place.problem.traefikFile', params: { file: '/etc/traefik/dynamic.yml' } });
    expect(problem('providers:\n  file:\n    directory: /rules\n    watch: false\n')).toMatchObject({ key: 'security.place.problem.traefikWatch', code: { text: 'providers:\n  file:\n    directory: /rules\n    watch: true' } });
    expect(planTraefik({ ...start(), locked: () => '/etc/traefik/dynamic' }, BOTH).problem?.key).toBe('security.place.problem.readOnly');
  });
});

describe('Caddy', () => {
  const route = { match: [{ host: ['shop.acme.test'] }], handle: [{ handler: 'reverse_proxy' }] };
  const servers = (): Record<string, CaddyServer> => ({ srv0: { listen: [':443'], routes: [route] }, 'admin site': { listen: [':8443'], routes: null, trusted_proxies: { source: 'static' } } });

  it('puts one route in front of every server and looks at the visitor where Caddy knows it', () => {
    const plan = planCaddy(servers(), BOTH);
    expect(plan.steps.map((step) => [step.method, step.path])).toEqual([
      ['PUT', '/config/apps/http/servers/admin%20site/routes'],
      ['PUT', '/config/apps/http/servers/srv0/routes/0'],
    ]);
    expect(plan.steps[0].body).toEqual([caddyRoute('admin site', BOTH, true)]);
    expect(plan.steps[1].body).toMatchObject({ '@id': 'wizmoni-blocked-srv0', match: [{ remote_ip: { ranges: ['198.51.100.0/24', '203.0.113.9', '2001:db8::7'] } }], terminal: true });
    expect(plan.notes.map((note) => note.key)).toEqual(['security.place.note.caddyVisitor']);
  });

  it('keeps the route current, in first place, and takes it away with the last address', () => {
    const ours = caddyRoute('srv0', BOTH, false);
    const steps = (routes: CaddyServer['routes'], addresses: string[]) => planCaddy({ srv0: { routes } }, addresses).steps.map((step) => [step.method, step.path]);
    expect(steps([ours, route], BOTH)).toEqual([]);
    expect(steps([ours, route], ['203.0.113.9'])).toEqual([['PATCH', '/id/wizmoni-blocked-srv0']]);
    expect(steps([route, ours], BOTH)).toEqual([['DELETE', '/id/wizmoni-blocked-srv0'], ['PUT', '/config/apps/http/servers/srv0/routes/0']]);
    expect(steps([ours, route], [])).toEqual([['DELETE', '/id/wizmoni-blocked-srv0']]);
    expect(steps([route], [])).toEqual([]);
    expect(planCaddy(null, BOTH).problem?.key).toBe('security.place.problem.caddyServers');
    expect(planCaddy({}, BOTH).problem?.key).toBe('security.place.problem.caddyServers');
  });
});

describe('Kubernetes', () => {
  const nginx: KubeContainer = { name: 'web', image: 'nginx:1.29', volumeMounts: [{ name: 'sites', mountPath: '/etc/nginx/conf.d' }] };
  const volumes: KubeVolume[] = [{ name: 'sites', configMap: { name: 'web-sites' } }];

  it.each([
    [{ name: 'controller', image: 'registry.k8s.io/ingress-nginx/controller:v1.14.0', args: ['/nginx-ingress-controller', '--configmap=$(POD_NAMESPACE)/ingress-nginx-controller'] }, 'nginx', { way: 'block-cidrs', namespace: 'edge', map: 'ingress-nginx-controller' }],
    [{ name: 'nginx-ingress', image: 'nginx/nginx-ingress:5', args: ['-nginx-configmaps=nginx-ingress/nginx-config'] }, 'nginx', { way: 'http-snippets', namespace: 'nginx-ingress', map: 'nginx-config' }],
    [{ name: 'traefik', args: ['--providers.kubernetescrd', '--providers.kubernetescrd.ingressclass=public'] }, 'traefik', { way: 'routes', namespace: 'edge', ingressClass: 'public' }],
    [{ name: 'traefik', args: ['--providers.kubernetescrd', '--providers.kubernetescrd.namespaces=shop,blog'] }, 'traefik', { way: 'routes', namespace: 'shop', ingressClass: '' }],
    [{ name: 'traefik', args: ['--providers.file.directory=/rules'] }, 'traefik', { way: 'files' }],
    [nginx, 'nginx', { way: 'files' }],
  ] as const)('finds the way into %j', (container, engine, way) => {
    expect(kubeWay(container as unknown as KubeContainer, engine, 'edge')).toEqual(way);
  });

  it('writes into the ConfigMap that holds the folder nginx reads', () => {
    const places = mapPlaces(nginx, volumes);
    const { source, assumed } = kubeFiles(nginx, places, { 'web-sites': { 'default.conf': 'server { listen 80; }\n' } }, 'nginx');
    const plan = planNginx(source, ['203.0.113.9']);
    expect(assumed).toBe(true);
    expect(plan.problem).toBeNull();
    expect(plan.changes.map((change) => mapKeyOf(places, change.path))).toEqual([{ map: 'web-sites', key: NGINX_FILE }]);
  });

  it('edits the one key a pod mounts as a file, and cannot add files next to it', () => {
    const container: KubeContainer = { name: 'web', volumeMounts: [{ name: 'main', mountPath: '/etc/nginx/nginx.conf', subPath: 'nginx.conf' }] };
    const places = mapPlaces(container, [{ name: 'main', configMap: { name: 'web-main' } }]);
    const { source } = kubeFiles(container, places, { 'web-main': { 'nginx.conf': 'http { server { listen 80; } }\n' } }, 'nginx');
    const plan = planNginx(source, ['203.0.113.9']);
    expect(plan.changes.map((change) => [mapKeyOf(places, change.path), change.after?.includes('deny 203.0.113.9;')])).toEqual([[{ map: 'web-main', key: 'nginx.conf' }, true]]);
  });

  it('leaves the entries of other people in the list of the controller alone', () => {
    const first = mergedCidrs('192.0.2.0/24, 203.0.113.9/32', undefined, ['203.0.113.9', '198.51.100.7']);
    expect(first).toEqual({ value: '192.0.2.0/24,203.0.113.9/32,198.51.100.7', ours: '198.51.100.7' });
    expect(mergedCidrs(first.value, first.ours, [])).toEqual({ value: '192.0.2.0/24,203.0.113.9/32', ours: '' });
    const snippet = mergedSnippet('map $x $y { }\n', ['203.0.113.9']);
    expect(snippet).toContain('map $x $y { }\n# wizmoni: blocked addresses, start\ndeny 203.0.113.9;\n');
    expect(mergedSnippet(snippet, [])).toBe('map $x $y { }\n');
  });

  it('describes the objects Traefik watches', () => {
    const [middleware, plain, tls] = traefikObjects('edge', ['203.0.113.9'], 'public');
    expect(middleware).toMatchObject({ path: '/apis/traefik.io/v1alpha1/namespaces/edge/middlewares/wizmoni-blocked', body: { spec: { ipAllowList: { sourceRange: ['255.255.255.255/32'] } } } });
    expect(plain.body).toMatchObject({ metadata: { annotations: { 'kubernetes.io/ingress.class': 'public' } }, spec: { routes: [{ match: 'ClientIP(`203.0.113.9`)', services: [{ kind: 'TraefikService', name: 'noop@internal' }] }] } });
    expect([(plain.body.spec as { tls?: object }).tls, (tls.body.spec as { tls?: object }).tls]).toEqual([undefined, {}]);
  });
});

describe('files of a container', () => {
  it('follows links to files and folders', () => {
    const tree = treeOf([
      { root: '/etc/nginx', files: [{ path: 'nginx/nginx.conf', text: 'main' }, { path: 'nginx/sites-available/shop', text: 'site' }], folders: ['nginx', 'nginx/sites-available', 'nginx/sites-enabled'], links: [{ path: 'nginx/sites-enabled/shop', to: '../sites-available/shop' }, { path: 'nginx/current', to: 'sites-available' }] },
    ]);
    expect(tree.files.get('/etc/nginx/sites-enabled/shop')).toBe('site');
    expect(tree.files.get('/etc/nginx/current/shop')).toBe('site');
    expect(tree.folders.has('/etc/nginx/current')).toBe(true);
  });

  it('knows what keeps a path from being written', () => {
    const locked = locksOf([{ path: '/etc/nginx/conf.d/', writable: false }, { path: '/etc/nginx/conf.d/own', writable: true }], false);
    expect([locked('/etc/nginx/nginx.conf'), locked('/etc/nginx/conf.d/a.conf'), locked('/etc/nginx/conf.d/own/a.conf'), locked('/etc/nginx/conf.dx/a.conf')]).toEqual([null, '/etc/nginx/conf.d', null, null]);
    expect(locksOf([], true)('/etc/nginx/nginx.conf')).toBe('/');
  });

  it('matches names the way a shell does', () => {
    expect([globMatches('/a/*.conf', '/a/x.conf'), globMatches('/a/*.conf', '/a/b/x.conf'), globMatches('/a/[0-9]*.conf', '/a/00-x.conf'), globMatches('/a/[!0]*.conf', '/a/00-x.conf'), globMatches('/a/x+(1).conf', '/a/x+(1).conf')]).toEqual([true, false, true, false, true]);
  });

  it('never cuts a file whose own block has no end', () => {
    const broken = 'a\n# wizmoni: blocked addresses, start\nb\n';
    expect(withoutOwnBlock(broken)).toBe(broken);
  });
});
