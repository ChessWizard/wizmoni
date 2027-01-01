import { cloudCertificate, cloudTls } from './clouds';
import { NAME, STATUS_TEXT, TRUSTED_TEXT, accessLogs, allowedOrigins, caddySite, closedPaths, encryptedOnly, haproxyFrontend, headerText, hiddenFiles, nginxHttp, nginxServer, pathEnding, quietErrors, quietHeaders, rateText, refusedMethods, safeCookies, tlsText, uncached, unknownNames } from './engines';
import type { HeaderLine } from './engines';
import type { GuideBuilder, GuideCare, GuideCode, GuideDraft, GuideLink, GuideSubject } from './model';
import { code, hostName, named, options, quoted, records, shell, textOf, words } from './model';
import type { EngineText } from './places';
import { containerName, engineCodes, kubectl, reloadCodes } from './places';
import { natsMonitor } from './stores';

const DOCS = {
  mozillaTls: { name: 'Mozilla: SSL configuration generator', url: 'https://ssl-config.mozilla.org/' },
  acme: { name: 'Let’s Encrypt: getting started', url: 'https://letsencrypt.org/getting-started/' },
  certbot: { name: 'Certbot: instructions', url: 'https://certbot.eff.org/instructions' },
  headers: { name: 'OWASP: HTTP headers cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html' },
  csp: { name: 'MDN: Content Security Policy', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP' },
  hsts: { name: 'MDN: Strict-Transport-Security', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security' },
  mixed: { name: 'MDN: mixed content', url: 'https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Mixed_content' },
  cookies: { name: 'MDN: Set-Cookie', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie' },
  cors: { name: 'MDN: CORS', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS' },
  sri: { name: 'MDN: subresource integrity', url: 'https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Subresource_Integrity' },
  cache: { name: 'MDN: Cache-Control', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control' },
  jwt: { name: 'RFC 8725: JSON Web Token best practices', url: 'https://www.rfc-editor.org/info/rfc8725/' },
  graphql: { name: 'OWASP: GraphQL cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html' },
  redirects: { name: 'OWASP: unvalidated redirects', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html' },
  xss: { name: 'OWASP: cross-site scripting prevention', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html' },
  sql: { name: 'OWASP: SQL injection prevention', url: 'https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html' },
  command: { name: 'OWASP: OS command injection defense', url: 'https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html' },
  ssrf: { name: 'OWASP: server-side request forgery prevention', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html' },
  template: { name: 'OWASP: testing for template injection', url: 'https://wstg.owasp.org/latest/11-Injection/07-Server-side_Template_Injection/' },
  files: { name: 'OWASP: path traversal', url: 'https://community.owasp.org/attacks/Path_Traversal' },
  errors: { name: 'OWASP: error handling', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html' },
  secrets: { name: 'OWASP: secrets management', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html' },
  transport: { name: 'OWASP: transport layer security', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html' },
  hostHeader: { name: 'OWASP: testing for host header injection', url: 'https://wstg.owasp.org/latest/11-Injection/21-Host_Header_Injection/' },
  npmAudit: { name: 'npm: audit', url: 'https://docs.npmjs.com/cli/commands/npm-audit/' },
  nginxCore: { name: 'nginx: core module', url: 'https://nginx.org/en/docs/http/ngx_http_core_module.html' },
  nextHeaders: { name: 'Next.js: headers', url: 'https://nextjs.org/docs/app/api-reference/config/next-config-js/headers' },
  nextMaps: { name: 'Next.js: source maps', url: 'https://nextjs.org/docs/app/api-reference/config/next-config-js/productionBrowserSourceMaps' },
  nextProduction: { name: 'Next.js: production checklist', url: 'https://nextjs.org/docs/app/guides/production-checklist' },
} as const;

function siteUrls(subject: GuideSubject, evidence: Record<string, unknown>): string[] {
  const found = [...records(evidence.sites).map((item) => textOf(item.url)), ...records(evidence.answers).map((item) => textOf(item.site) && `https://${textOf(item.site)}`), ...words(evidence.plainAddresses), ...records(evidence.answersWithoutTls).map((item) => textOf(item.url))].filter((url): url is string => Boolean(url));
  return [...new Set(found.length ? found : subject.sites)].slice(0, 4);
}

function names(subject: GuideSubject, evidence: Record<string, unknown>): string[] {
  const list = [...new Set(siteUrls(subject, evidence).map((url) => named(hostName(url), 'host', '')).filter(Boolean))];
  return list.length ? list : [NAME];
}

const curl = (subject: GuideSubject, evidence: Record<string, unknown>, flags: string, path = ''): GuideCode => {
  const urls = siteUrls(subject, evidence);
  return shell((urls.length ? urls : [`https://${NAME}`]).map((url) => `curl ${flags} ${quoted(`${url.replace(/\/$/, '')}${path || '/'}`)}`).join('\n'), 'client');
};

const nextHeaders = (lines: readonly HeaderLine[], source = '/:path*'): GuideCode =>
  code('next', 'ts', `const nextConfig = {\n  async headers() {\n    return [\n      {\n        source: '${source}',\n        headers: [\n${lines.map((line) => `          { key: '${line.name}', value: "${line.value}" },`).join('\n')}\n        ],\n      },\n    ];\n  },\n};\n\nexport default nextConfig;`);

const nextOption = (line: string): GuideCode => code('next', 'ts', `const nextConfig = {\n  ${line},\n};\n\nexport default nextConfig;`);

/** The lines for the framework of the application, when it has its own way, and those for the proxy in front of it. */
function ways(subject: GuideSubject, text: EngineText, own: readonly GuideCode[] = []): Pick<GuideDraft, 'change' | 'apply'> {
  return { change: options([...own, ...engineCodes(subject, text)], 'proxy'), apply: reloadCodes(subject) };
}

const inherits = (subject: GuideSubject): GuideCare[] => (!subject.fronts.length || subject.fronts.includes('nginx') ? ['inherit'] : []);

const forNext = (subject: GuideSubject, item: GuideCode): GuideCode[] => (subject.framework === 'nextjs' ? [item] : []);

function answerPaths(evidence: Record<string, unknown>, params: Record<string, unknown>): string[] {
  const found = records(evidence.answers).map((item) => textOf(item.path).split('?')[0]).filter((path) => path.startsWith('/') && path.length > 1 && /^[\w./~%+@-]+$/.test(path));
  const list = [...new Set(found)].slice(0, 8);
  return list.length ? list : textOf(params.what).startsWith('/') ? [textOf(params.what)] : ['/YOUR_PATH'];
}

const HEADERS: Record<string, HeaderLine> = {
  'Strict-Transport-Security': { name: 'Strict-Transport-Security', value: 'max-age=31536000' },
  'Content-Security-Policy': { name: 'Content-Security-Policy-Report-Only', value: "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'" },
  'X-Content-Type-Options': { name: 'X-Content-Type-Options', value: 'nosniff' },
  'X-Frame-Options': { name: 'X-Frame-Options', value: 'SAMEORIGIN' },
  'Referrer-Policy': { name: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  'Permissions-Policy': { name: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
};

const tlsGuide =
  (ciphers: boolean): GuideBuilder =>
  (subject, { evidence }) => {
    const hosts = names(subject, evidence);
    const balancer = subject.kind === 'proxy' ? { change: [], links: [] } : cloudTls(subject);
    return {
      change: options([...engineCodes(subject, tlsText(ciphers, hosts[0])), ...balancer.change], 'proxy'),
      apply: reloadCodes(subject),
      verify: [shell(hosts.map((host) => (ciphers ? `openssl s_client -connect ${quoted(host)}:443 -servername ${quoted(host)} -tls1_2 -cipher 'AES128-SHA:DES-CBC3-SHA' </dev/null` : `curl --verbose --head --tlsv1.0 --tls-max 1.1 ${quoted(`https://${host}/`)}`)).join('\n'), 'client')],
      care: ['oldClients', 'proxy'],
      links: [DOCS.mozillaTls, ...balancer.links],
    };
  };

const RATE_LINKS: Partial<Record<string, GuideLink>> = {
  nginx: { name: 'nginx: limit_req', url: 'https://nginx.org/en/docs/http/ngx_http_limit_req_module.html' },
  traefik: { name: 'Traefik: RateLimit', url: 'https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/ratelimit/' },
  haproxy: { name: 'HAProxy: configuration manual', url: 'https://docs.haproxy.org/3.2/configuration.html' },
  apache: { name: 'mod_evasive', url: 'https://github.com/jzdziarski/mod_evasive' },
  caddy: { name: 'Caddy: rate limit module', url: 'https://github.com/mholt/caddy-ratelimit' },
  envoy: { name: 'Envoy: local rate limit', url: 'https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/local_rate_limit_filter' },
};

export const adminGuide: GuideBuilder = (subject, { params }) => {
  const address = textOf(params.address) || 'YOUR_SERVER';
  const verify = [shell(`curl --include --max-time 5 ${quoted(/^https?:\/\//.test(address) ? address : `http://${address}/`)}`, 'client')];
  if (subject.kind === 'nats') return { ...natsMonitor(subject), verify, care: ['natsRestart', 'watched'], links: [{ name: 'NATS: monitoring', url: 'https://docs.nats.io/learn/monitoring/monitoring-endpoints' }] };
  return { ...ways(subject, STATUS_TEXT), verify, care: ['proxy', 'watched'] };
};

const example = (body: string): GuideCode => code('code', 'ts', body);
const page = (body: string): GuideCode => code('page', 'html', body);
const attribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const parameterOf = (what: string): string => /^[\w-]{1,40}$/.exec(what.split(',')[0].trim())?.[0] ?? 'YOUR_PARAMETER';
const variable = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : 'YOUR_PARAMETER');

/** The way the application has to treat what visitors send it, for each kind of attack on it. */
export const SAFE_CODE = {
  sql: (field = 'id'): GuideCode[] => options([example(`const result = await database.query('SELECT * FROM products WHERE ${field} = $1', [request.query.${field}]);`), code('code', 'python', `cursor.execute("SELECT * FROM products WHERE ${field} = %s", (request.args["${field}"],))`)], 'code'),
  html: (name = 'q'): GuideCode[] => [example(`const safe = (text) => text.replace(/[&<>"']/g, (sign) => \`&#\${sign.charCodeAt(0)};\`);\n\nresponse.send(\`<h1>\${safe(String(request.query.${name} ?? ''))}</h1>\`);`)],
  template: (): GuideCode[] => options([example("response.render('greeting', { name: String(request.query.name ?? '') });"), code('code', 'python', 'return render_template("greeting.html", name=request.args.get("name", ""))')], 'code'),
  command: (): GuideCode[] => [example("import { execFile } from 'node:child_process';\n\nif (!/^[a-z0-9.-]{1,253}$/i.test(host)) throw new Error('Not a host name');\nexecFile('ping', ['-c', '1', '--', host], (error, output) => done(error, output));")],
  path: (): GuideCode[] => [example("import path from 'node:path';\n\nconst ROOT = path.resolve('/srv/files');\nconst file = path.resolve(ROOT, String(request.query.file));\nif (!file.startsWith(ROOT + path.sep)) return response.status(404).end();")],
  request: (): GuideCode[] => [example("const ALLOWED = new Set(['api.YOUR_PARTNER']);\n\nconst target = new URL(String(request.body.url));\nif (target.protocol !== 'https:' || !ALLOWED.has(target.hostname)) return response.status(400).end();\nconst answer = await fetch(target, { redirect: 'error' });")],
} as const;

export const SAFE_LINKS = { sql: DOCS.sql, html: DOCS.xss, template: DOCS.template, command: DOCS.command, path: DOCS.files, request: DOCS.ssrf } as const;

function certificateLog(subject: GuideSubject, engine: 'caddy' | 'traefik'): GuideCode {
  const { host } = subject;
  const at = subject.kind === 'proxy';
  const read = at && host.type === 'docker' && !host.unit ? `docker logs --since 24h ${containerName(subject)} 2>&1` : at && host.type === 'kubernetes' ? `${kubectl(subject)} logs ${host.workload}/${quoted(host.name || 'YOUR_WORKLOAD')} --since=24h` : `sudo journalctl --unit=${engine} --since=yesterday`;
  return shell(`${read} | grep -iE 'acme|certificate'`);
}

export const webGuides: Record<string, GuideBuilder> = {
  'security.web.consoles': (subject, { evidence, params }) => ({ ...ways(subject, closedPaths(answerPaths(evidence, params), names(subject, evidence)[0])), verify: [curl(subject, evidence, '--include --max-time 5', answerPaths(evidence, params)[0])], care: 'proxy', links: [DOCS.nginxCore] }),
  'security.web.debug': (subject, { evidence, params }) => ({ ...ways(subject, closedPaths(answerPaths(evidence, params), names(subject, evidence)[0])), verify: [curl(subject, evidence, '--include --max-time 5', answerPaths(evidence, params)[0])], care: 'proxy', links: [DOCS.errors] }),
  'security.web.files': (subject, { evidence, params }) => ({ ...ways(subject, hiddenFiles(names(subject, evidence)[0])), verify: [curl(subject, evidence, '--include --max-time 5', answerPaths(evidence, params)[0])], care: ['leak', 'proxy'], links: [DOCS.secrets] }),
  'security.web.https': (subject, { evidence }) => ({ ...ways(subject, encryptedOnly(names(subject, evidence)[0])), verify: [shell(names(subject, evidence).map((host) => `curl --head http://${host}/`).join('\n'), 'client')], care: 'proxy', links: [DOCS.acme, DOCS.certbot] }),
  'security.web.tls': tlsGuide(false),
  'security.tls.ciphers': tlsGuide(true),
  'security.proxy.tls': tlsGuide(true),
  'security.web.mixed': (subject, { evidence }) => {
    const lines: HeaderLine[] = [{ name: 'Content-Security-Policy', value: 'upgrade-insecure-requests', beside: true }];
    return { ...ways(subject, headerText(lines, names(subject, evidence)[0]), forNext(subject, nextHeaders(lines))), verify: [shell(`curl --silent ${quoted(siteUrls(subject, evidence)[0] ?? `https://${NAME}/`)} | grep -Eo '(src|href)="http://[^"]+'`, 'client')], care: ['code', ...inherits(subject)], links: [DOCS.mixed] };
  },
  'security.web.headers': (subject, { evidence }) => {
    const missing = [...new Set(records(evidence.sites).flatMap((item) => records(item.headers).map((header) => textOf(header.name))))].filter((name) => HEADERS[name]);
    const lines = (missing.length ? missing : Object.keys(HEADERS)).map((name) => HEADERS[name]);
    const hsts = lines.some((line) => line.name === 'Strict-Transport-Security');
    const policy = lines.some((line) => line.name.startsWith('Content-Security-Policy'));
    return {
      ...ways(subject, headerText(lines, names(subject, evidence)[0]), forNext(subject, nextHeaders(lines))),
      verify: [curl(subject, evidence, '--silent --head')],
      care: [...(hsts ? (['hsts'] as const) : []), ...(policy ? (['csp'] as const) : []), ...inherits(subject)],
      links: [DOCS.headers, ...(policy ? [DOCS.csp] : []), ...(hsts ? [DOCS.hsts] : []), ...(subject.framework === 'nextjs' ? [DOCS.nextHeaders] : [])],
    };
  },
  'security.web.cookies': (subject, { evidence }) => {
    const name = textOf(records(evidence.sites)[0]?.cookies).split(',')[0].trim();
    return { ...ways(subject, safeCookies(names(subject, evidence)[0]), [example(`response.setHeader('Set-Cookie', \`${/^[\w.-]+$/.test(name) ? name : 'session'}=\${value}; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Lax\`);`)]), verify: [curl(subject, evidence, '--silent --head')], care: 'cookies', links: [DOCS.cookies] };
  },
  'security.web.cors': (subject, { evidence }) => ({ ...ways(subject, allowedOrigins(names(subject, evidence)[0])), verify: [curl(subject, evidence, "--silent --head --header 'Origin: https://security-check.example'")], care: 'cors', links: [DOCS.cors] }),
  'security.web.disclosure': (subject, { evidence }) => {
    const found = [...new Set(records(evidence.sites).flatMap((item) => records(item.headers).map((header) => textOf(header.name))))].filter((name) => /^[A-Za-z][\w-]*$/.test(name));
    return { ...ways(subject, quietHeaders(found, names(subject, evidence)[0]), found.some((name) => name.toLowerCase() === 'x-powered-by') ? forNext(subject, nextOption('poweredByHeader: false')) : []), verify: [curl(subject, evidence, '--silent --head')], care: 'nothing', links: [DOCS.headers] };
  },
  'security.web.source_maps': (subject, { evidence }) => ({ ...ways(subject, pathEnding('map', names(subject, evidence)[0]), forNext(subject, nextOption('productionBrowserSourceMaps: false'))), care: 'nothing', links: subject.framework === 'nextjs' ? [DOCS.nextMaps] : [] }),
  'security.web.development': (subject) => ({ change: [code('dockerfile', 'dockerfile', `ENV NODE_ENV=production\nRUN npm run build${subject.framework === 'nextjs' ? '\nCMD ["npm", "run", "start"]' : ''}`)], care: 'container', links: subject.framework === 'nextjs' ? [DOCS.nextProduction] : [] }),
  'security.web.listing': (subject, { evidence, params }) => ({ ...ways(subject, { nginx: nginxServer('autoindex off;'), apache: '<Directory "/var/www">\n    Options -Indexes\n</Directory>', caddy: caddySite(names(subject, evidence)[0], 'root * /srv\nfile_server') }), verify: [curl(subject, evidence, '--include --max-time 5', answerPaths(evidence, params)[0])], care: 'proxy', links: [DOCS.nginxCore] }),
  'security.web.errors': (subject, { evidence, params }) => ({
    change: [
      example("app.use((error, request, response, next) => {\n  const id = crypto.randomUUID();\n  logger.error({ id, error, path: request.path });\n  response.status(500).json({ error: 'Something went wrong', id });\n});"),
      code('app', 'env', 'NODE_ENV=production\nDJANGO_DEBUG=False\nAPP_DEBUG=false\nSERVER_ERROR_INCLUDE_STACKTRACE=never\nSERVER_ERROR_INCLUDE_MESSAGE=never'),
      ...engineCodes(subject, quietErrors(names(subject, evidence)[0])),
    ],
    apply: reloadCodes(subject),
    verify: [curl(subject, evidence, '--include --max-time 5', answerPaths(evidence, params)[0])],
    care: 'code',
    links: [DOCS.errors],
  }),
  'security.web.redirects': (subject, { evidence }) => ({
    change: [example("const HOME = 'https://YOUR_SITE';\n\nfunction safeReturn(value) {\n  try {\n    const target = new URL(value, HOME);\n    return target.origin === HOME ? target.pathname + target.search : '/';\n  } catch {\n    return '/';\n  }\n}")],
    verify: [curl(subject, evidence, '--silent --head', textOf(records(evidence.answers)[0]?.path) || '/?next=https://security-check.example')],
    care: 'code',
    links: [DOCS.redirects],
  }),
  'security.web.methods': (subject, { evidence }) => ({ ...ways(subject, refusedMethods(names(subject, evidence)[0])), verify: [curl(subject, evidence, '--include --request PROPFIND'), curl(subject, evidence, '--include --request TRACE')], care: 'proxy' }),
  'security.web.scripts': (subject, { evidence }) => {
    const urls = records(evidence.sites).flatMap((item) => words(item.found)).filter((url) => /^https?:\/\//.test(url)).slice(0, 5);
    const list = urls.length ? urls : ['https://YOUR_CDN/YOUR_SCRIPT.js'];
    return {
      change: [shell(list.map((url) => `curl --silent ${quoted(url)} | openssl dgst -sha384 -binary | openssl base64 -A`).join('\n'), 'value'), page(list.map((url) => (/\.css(\?|$)/.test(url) ? `<link rel="stylesheet" href="${attribute(url)}" integrity="sha384-YOUR_HASH" crossorigin="anonymous">` : `<script src="${attribute(url)}" integrity="sha384-YOUR_HASH" crossorigin="anonymous"></script>`)).join('\n'))],
      verify: [shell(`curl --silent ${quoted(siteUrls(subject, evidence)[0] ?? `https://${NAME}/`)} | grep -Eo '<script[^>]+src="https?://[^>]+>' | grep -v integrity`, 'client')],
      care: 'code',
      links: [DOCS.sri],
    };
  },
  'security.web.forms': (subject, { evidence }) => ({
    change: [page(`<form method="post" action="https://${names(subject, evidence)[0]}/YOUR_LOGIN_PATH">\n  <input name="username" autocomplete="username" required>\n  <input name="password" type="password" autocomplete="current-password" required>\n  <button>Sign in</button>\n</form>`)],
    care: 'leak',
    links: [DOCS.transport],
  }),
  'security.web.cache': (subject, { evidence }) => ({ ...ways(subject, uncached(names(subject, evidence)[0]), forNext(subject, nextHeaders([{ name: 'Cache-Control', value: 'no-store' }], '/YOUR_PATH/:path*'))), verify: [curl(subject, evidence, '--silent --head')], care: 'nothing', links: [DOCS.cache] }),
  'security.web.internal': (subject, { evidence }) => ({ ...ways(subject, quietHeaders(['X-Backend-Server', 'X-Upstream'], names(subject, evidence)[0]), [code('app', 'env', `PUBLIC_URL=https://${names(subject, evidence)[0]}`)]), verify: [curl(subject, evidence, '--silent --include')], care: 'code', links: [DOCS.errors] }),
  'security.web.jwt': () => ({
    change: [example("import { jwtVerify } from 'jose';\n\nconst { payload } = await jwtVerify(token, publicKey, {\n  algorithms: ['RS256'],\n  issuer: 'https://YOUR_ISSUER',\n  audience: 'YOUR_API',\n  maxTokenAge: '15 minutes',\n});"), example("response.setHeader('Set-Cookie', `session=${token}; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Lax`);")],
    care: 'login',
    links: [DOCS.jwt],
  }),
  'security.web.graphql': (subject, { evidence, params }) => ({
    change: [example("const server = new ApolloServer({\n  typeDefs,\n  resolvers,\n  introspection: process.env.NODE_ENV !== 'production',\n  validationRules: [depthLimit(8)],\n});")],
    verify: [curl(subject, evidence, '--silent', `${answerPaths(evidence, params)[0]}?query=%7B__schema%7BqueryType%7Bname%7D%7D%7D`)],
    care: 'code',
    links: [DOCS.graphql],
  }),
  'security.web.host_header': (subject, { evidence }) => {
    const [name] = names(subject, evidence);
    const engines: EngineText = {
      nginx: `server {\n    listen 80 default_server;\n    server_name _;\n    return 444;\n}\n\nserver {\n    listen 80;\n    server_name ${name};\n    location / {\n        proxy_set_header Host $host;\n        proxy_set_header X-Forwarded-Host $host;\n        proxy_pass http://YOUR_SERVICE;\n    }\n}`,
      apache: 'RequestHeader unset X-Forwarded-Host early',
      caddy: caddySite(name, 'reverse_proxy YOUR_SERVICE:YOUR_PORT {\n    header_up X-Forwarded-Host {host}\n}'),
      traefik: unknownNames([name]).traefik,
      haproxy: haproxyFrontend(`acl own_name req.hdr(host),host_only -i ${name}\nhttp-request deny deny_status 404 if !own_name\nhttp-request set-header X-Forwarded-Host %[req.hdr(host)]`),
      envoy: unknownNames([name]).envoy,
    };
    return { change: [code('app', 'env', `PUBLIC_URL=https://${name}`), ...engineCodes(subject, engines)], apply: reloadCodes(subject), verify: [curl(subject, evidence, "--silent --include --header 'X-Forwarded-Host: security-check.example'")], care: 'proxy', links: [DOCS.hostHeader] };
  },
  'security.web.reflection': (subject, { evidence }) => ({
    change: [...SAFE_CODE.html(variable(parameterOf(textOf(records(evidence.answers)[0]?.what)))), ...engineCodes(subject, headerText([{ name: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'", beside: true }], names(subject, evidence)[0]))],
    apply: reloadCodes(subject),
    care: ['code', 'csp'],
    links: [DOCS.xss, DOCS.csp],
  }),
  'security.web.sql_error': (_subject, { evidence }) => ({ change: SAFE_CODE.sql(variable(/[?&]([\w-]+)=/.exec(textOf(records(evidence.answers)[0]?.path))?.[1] ?? 'id')), care: 'breach', links: [DOCS.sql] }),
  'security.web.template': () => ({ change: SAFE_CODE.template(), care: 'breach', links: [DOCS.template] }),
  'security.web.command': (subject, { evidence }) => {
    const name = parameterOf(textOf(records(evidence.answers)[0]?.what));
    return {
      change: [...SAFE_CODE.command(), ...engineCodes(subject, { nginx: nginxServer(`if ($arg_${variable(name)} ~* "[;|\`]|%3B|%7C|%60|%26|%24%28") {\n    return 403;\n}`), haproxy: haproxyFrontend(`http-request deny if { url_param(${name}),url_dec -m reg '[;|&\`]' }`) })],
      apply: reloadCodes(subject),
      care: 'breach',
      links: [DOCS.command],
    };
  },
  'security.web.traversal': (subject) => ({ change: [...SAFE_CODE.path(), ...(subject.fronts.includes('nginx') ? [code('nginx', 'nginx', nginxServer('location /static/ {\n    alias /srv/static/;\n}'))] : [])], apply: subject.fronts.includes('nginx') ? reloadCodes(subject) : [], care: 'breach', links: [DOCS.files] }),
  'security.web.splitting': (subject, { evidence }) => ({ ...ways(subject, { nginx: nginxServer('return 301 https://$host$request_uri;'), haproxy: haproxyFrontend('http-request deny if { path_sub -i %0d %0a }') }), verify: [curl(subject, evidence, '--silent --include', '/%0d%0aX-Security-Check:%20yes')], care: 'proxy', links: [DOCS.nginxCore] }),
  'security.web.default_page': (subject, { evidence }) => ({ ...ways(subject, unknownNames(names(subject, evidence))), care: 'proxy', links: [DOCS.nginxCore] }),
  'security.web.leak': () => ({
    change: [example("const route = '/api/YOUR_ROUTE';\nconst response = await fetch(route, { method: 'POST', body: JSON.stringify(input) });"), example("export async function POST(request) {\n  const answer = await fetch('https://YOUR_PROVIDER/v1/YOUR_PATH', {\n    method: 'POST',\n    headers: { Authorization: `Bearer ${process.env.PROVIDER_KEY}` },\n    body: await request.text(),\n  });\n  return new Response(answer.body, { status: answer.status });\n}")],
    care: ['leak', 'code'],
    links: [DOCS.secrets],
  }),
  'security.web.libraries': (_subject, { evidence, params }) => {
    const found = records(evidence.sites)
      .flatMap((item) => records(item.found))
      .map((item) => ({
        name: textOf(item.name),
        fixed: records(item.problems).map((problem) => textOf(problem.fixed)).filter(Boolean).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] ?? '',
      }));
    const list = [...new Map((found.length ? found : [{ name: textOf(params.name) || 'YOUR_PACKAGE', fixed: '' }]).map((item) => [item.name, item])).values()].slice(0, 10);
    return { change: [shell(list.map(({ name, fixed }) => `npm install ${quoted(`${name}@${fixed ? `>=${fixed}` : 'latest'}`)}`).join('\n'), 'package')], verify: [shell('npm audit --omit=dev', 'package')], care: 'upgrade', links: [DOCS.npmAudit] };
  },
  'security.certificate': (subject, { evidence }) => {
    const places = subject.address ? [subject.address] : names(subject, evidence).map((name) => `${name}:443`);
    const [front] = subject.fronts;
    const own = front === 'caddy' || front === 'traefik';
    const kept = cloudCertificate(subject);
    const named = (address: string) => {
      const host = hostName(`tcp://${address}`) || NAME;
      return /^[\d.]+$|:/.test(host) ? '' : ` -servername ${quoted(host)}`;
    };
    return {
      change: options([...(kept?.change ?? []), ...(kept?.only ? [] : [own ? certificateLog(subject, front) : shell('sudo certbot renew --dry-run\nsudo certbot renew')]), ...(subject.host.type === 'kubernetes' ? [shell(`kubectl -n ${quoted(subject.host.namespace)} get certificate\ncmctl renew YOUR_CERTIFICATE --namespace ${quoted(subject.host.namespace)}`, 'certManager')] : [])]),
      apply: kept?.only ? (kept.apply ?? []) : reloadCodes(subject),
      verify: [shell(places.map((address) => (subject.kind === 'nats' ? `nats --server ${quoted(`tls://${address}`)} rtt` : `openssl s_client -connect ${quoted(address)}${named(address)}${subject.kind === 'postgres' ? ' -starttls postgres' : ''} </dev/null | openssl x509 -noout -issuer -subject -dates`)).join('\n'), 'client')],
      care: subject.kind === 'nats' ? 'natsRestart' : 'proxy',
      links: [...(kept?.links ?? []), ...(kept?.only ? [] : [own ? DOCS.acme : DOCS.certbot])],
    };
  },
  'security.proxy.rate_limit': (subject, { evidence }) => ({ change: engineCodes(subject, rateText([], names(subject, evidence)[0])), apply: reloadCodes(subject), care: 'rateLimit', links: subject.fronts.flatMap((engine) => RATE_LINKS[engine] ?? []) }),
  'security.proxy.paths': (subject, { evidence }) => ({ ...ways(subject, { nginx: nginxServer('location /files/ {\n    alias /srv/files/;\n    autoindex off;\n}'), apache: '<Directory "/srv/files">\n    Options -Indexes\n    AllowOverride None\n</Directory>', caddy: caddySite(names(subject, evidence)[0], 'root * /srv/site\nfile_server {\n    hide .git .env\n}') }), care: 'proxy', links: [DOCS.nginxCore] }),
  'security.proxy.injection': (subject) => ({
    ...ways(subject, {
      nginx: nginxHttp(`map $arg_service $upstream_name {\n    default http://YOUR_SERVICE;\n    reports http://YOUR_REPORTS;\n}\n\n${nginxServer('location /old/ {\n    return 301 https://$host$request_uri;\n}\nlocation / {\n    proxy_pass $upstream_name;\n}')}`),
      apache: 'RewriteMap services "txt:/etc/apache2/services.txt"\nRewriteRule "^/go/([a-z]+)$" "${services:$1|/not-found}" [P,L]',
      haproxy: haproxyFrontend('use_backend %[path,map_beg(/etc/haproxy/services.map,YOUR_BACKEND)]'),
    }),
    care: 'proxy',
    links: [DOCS.nginxCore],
  }),
  'security.proxy.trust': (subject) => ({ ...ways(subject, TRUSTED_TEXT), care: ['realIp', 'proxy'], links: [{ name: 'nginx: real_ip', url: 'https://nginx.org/en/docs/http/ngx_http_realip_module.html' }] }),
  'security.proxy.status': (subject, facts) => ({ ...adminGuide(subject, facts), verify: [] }),
  'security.proxy.logs': (subject, { evidence }) => ({ ...ways(subject, accessLogs(names(subject, evidence)[0])), care: 'nothing' }),
  'security.logs.unreadable': (subject, { evidence }) => ({ ...ways(subject, accessLogs(names(subject, evidence)[0])), care: 'nothing' }),
};

export const loginRates = (subject: GuideSubject, paths: readonly string[]): GuideCode[] => engineCodes(subject, rateText(paths, names(subject, {})[0]));

export const closedCodes = (subject: GuideSubject, paths: readonly string[]): GuideCode[] => engineCodes(subject, closedPaths(paths, names(subject, {})[0]));
