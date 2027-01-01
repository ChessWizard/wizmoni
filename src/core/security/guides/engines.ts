import { indent } from './model';
import type { EngineText } from './places';

export const NAME = 'YOUR_DOMAIN';

export const caddySite = (name: string, lines: string): string => `${name} {\n${indent(lines, 4)}\n}`;
export const nginxServer = (lines: string): string => `server {\n${indent(lines, 4)}\n}`;
export const nginxHttp = (lines: string): string => `http {\n${indent(lines, 4)}\n}`;
const apacheBoth = (action: string): string => `Header ${action}\nHeader always ${action}`;
const apacheSet = (line: string, value: string): string => `Header unset ${line}\nHeader always set ${line} "${value}"`;
export const haproxyFrontend = (lines: string): string => `frontend YOUR_FRONTEND\n${indent(lines, 4)}`;
export const traefikHttp = (lines: string): string => `http:\n${indent(lines, 2)}`;
export const envoyRoutes = (routes: string, domains = '"*"'): string => `route_config:\n  virtual_hosts:\n    - name: YOUR_SITE\n      domains: [${domains}]\n      routes:\n${indent(routes, 8)}`;

export const traefikMiddleware = (name: string, lines: string): string => traefikHttp(`middlewares:\n  ${name}:\n${indent(lines, 4)}\nrouters:\n  YOUR_ROUTER:\n    middlewares: [${name}]`);

/** Traefik keeps the routes for plain and for encrypted requests apart, so a refusal needs one of each. */
export function traefikRefusal(rule: string): string {
  const router = (name: string, more: string) => `${name}:\n  rule: '${rule}'\n  priority: 100000\n  service: noop@internal\n  middlewares: [nobody]${more}`;
  return traefikHttp(`routers:\n${indent(router('refused', ''), 2)}\n${indent(router('refused-tls', '\n  tls: {}'), 2)}\nmiddlewares:\n  nobody:\n    ipAllowList:\n      sourceRange: ["127.0.0.1/32"]`);
}

export interface HeaderLine {
  name: string;
  value: string;
  beside?: true;
}

const envoyHeaders = (lines: readonly HeaderLine[]): string => `response_headers_to_add:\n${lines.map((line) => `  - header: { key: "${line.name}", value: "${line.value}" }\n    append_action: ${line.beside ? 'APPEND_IF_EXISTS_OR_ADD' : 'OVERWRITE_IF_EXISTS_OR_ADD'}`).join('\n')}`;

/** Headers of the answer; a header marked `beside` joins one that is already there instead of taking its place. */
export function headerText(lines: readonly HeaderLine[], name = NAME): EngineText {
  const beside = lines.some((line) => line.beside);
  return {
    nginx: nginxServer(lines.map((line) => `add_header ${line.name} "${line.value}" always;`).join('\n')),
    apache: lines.map((line) => (line.beside ? `Header always add ${line.name} "${line.value}"` : apacheSet(line.name, line.value))).join('\n'),
    caddy: caddySite(name, `header {\n${indent(lines.map((line) => `${line.beside ? '+' : ''}${line.name} "${line.value}"`).join('\n'), 4)}\n}`),
    traefik: beside ? undefined : traefikMiddleware('own-headers', `headers:\n  customResponseHeaders:\n${indent(lines.map((line) => `${line.name}: "${line.value}"`).join('\n'), 4)}`),
    haproxy: haproxyFrontend(lines.map((line) => `http-response ${line.beside ? 'add' : 'set'}-header ${line.name} "${line.value}"`).join('\n')),
    envoy: `route_config:\n${indent(envoyHeaders(lines), 2)}`,
  };
}

/** Lets only the team's own addresses reach some paths; everyone else is told that they do not exist. */
export function closedPaths(paths: readonly string[], name = NAME): EngineText {
  const starts = paths.map((path) => path.replace(/\/$/, '') || '/');
  return {
    nginx: nginxServer(`${starts.map((path) => `location ^~ ${path} {\n    allow YOUR_ADDRESS;\n    deny all;\n    error_page 403 = @hidden;\n    proxy_pass http://YOUR_SERVICE;\n}`).join('\n')}\nlocation @hidden {\n    return 404;\n}`),
    apache: starts.map((path) => `<Location "${path}">\n    Require ip YOUR_ADDRESS\n</Location>`).join('\n'),
    caddy: caddySite(name, `@closed {\n    path ${starts.map((path) => `${path}*`).join(' ')}\n    not remote_ip YOUR_ADDRESS\n}\nrespond @closed 404`),
    traefik: traefikRefusal(`(${starts.map((path) => `PathPrefix(\`${path}\`)`).join(' || ')}) && !ClientIP(\`YOUR_ADDRESS\`)`),
    haproxy: haproxyFrontend(`acl closed_path path_beg ${starts.join(' ')}\nacl own_address src YOUR_ADDRESS\nhttp-request deny deny_status 404 if closed_path !own_address`),
    envoy: envoyRoutes(starts.map((path) => `- match: { prefix: "${path}" }\n  direct_response: { status: 404 }`).join('\n')),
  };
}

const COPIES = 'sql|bak|old|orig|swp|dump|log|zip|tar|gz';

/** Refuses files whose name begins with a dot and the usual endings of copies and exports. */
export function hiddenFiles(name = NAME): EngineText {
  return {
    nginx: nginxServer(`location ~ /\\.(?!well-known) {\n    return 404;\n}\nlocation ~* \\.(${COPIES})$ {\n    return 404;\n}`),
    apache: `RedirectMatch 404 "/\\.(?!well-known)"\nRedirectMatch 404 "\\.(${COPIES})$"`,
    caddy: caddySite(name, `@hidden {\n    path */.* ${COPIES.split('|').map((ending) => `*.${ending}`).join(' ')}\n    not path /.well-known/*\n}\nrespond @hidden 404`),
    traefik: traefikRefusal(`(PathRegexp(\`/\\.\`) && !PathPrefix(\`/.well-known\`)) || PathRegexp(\`\\.(${COPIES})$\`)`),
    haproxy: haproxyFrontend(`acl hidden_file path_reg '/\\.'\nacl copied_file path_reg -i '\\.(${COPIES})$'\nacl known_file path_beg /.well-known/\nhttp-request deny deny_status 404 if hidden_file !known_file\nhttp-request deny deny_status 404 if copied_file`),
    envoy: envoyRoutes(`- match: { prefix: "/.well-known/" }\n  route: { cluster: YOUR_SERVICE }\n- match: { safe_regex: { regex: '/(.*/)?\\..*' } }\n  direct_response: { status: 404 }\n- match: { safe_regex: { regex: '.*\\.(${COPIES})' } }\n  direct_response: { status: 404 }`),
  };
}

export function pathEnding(ending: string, name = NAME): EngineText {
  return {
    nginx: nginxServer(`location ~ \\.${ending}$ {\n    return 404;\n}`),
    apache: `RedirectMatch 404 "\\.${ending}$"`,
    caddy: caddySite(name, `@closed path *.${ending}\nrespond @closed 404`),
    traefik: traefikRefusal(`PathRegexp(\`\\.${ending}$\`)`),
    haproxy: haproxyFrontend(`http-request deny deny_status 404 if { path_end .${ending} }`),
    envoy: envoyRoutes(`- match: { safe_regex: { regex: '.*\\.${ending}' } }\n  direct_response: { status: 404 }`),
  };
}

const METHODS = ['PROPFIND', 'PROPPATCH', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'TRACE'];

export function refusedMethods(name = NAME): EngineText {
  const either = METHODS.join('|');
  return {
    nginx: nginxServer(`if ($request_method ~ ^(${either})$) {\n    return 405;\n}`),
    apache: `TraceEnable off\nRewriteEngine On\nRewriteCond %{REQUEST_METHOD} ^(${either})$\nRewriteRule ^ - [R=405,L]`,
    caddy: caddySite(name, `@refused method ${METHODS.join(' ')}\nrespond @refused 405`),
    traefik: traefikRefusal(METHODS.map((method) => `Method(\`${method}\`)`).join(' || ')),
    haproxy: haproxyFrontend(`http-request deny deny_status 405 if { method ${METHODS.join(' ')} }`),
    envoy: envoyRoutes(`- match:\n    prefix: "/"\n    headers:\n      - name: ":method"\n        string_match: { safe_regex: { regex: "${either}" } }\n  direct_response: { status: 405 }`),
  };
}

export function encryptedOnly(name = NAME): EngineText {
  const files = `/etc/letsencrypt/live/${name}`;
  return {
    nginx: `server {\n    listen 80;\n    server_name ${name};\n    location /.well-known/acme-challenge/ {\n        root /var/www/certbot;\n    }\n    location / {\n        return 301 https://$host$request_uri;\n    }\n}\n\nserver {\n    listen 443 ssl;\n    server_name ${name};\n    ssl_certificate ${files}/fullchain.pem;\n    ssl_certificate_key ${files}/privkey.pem;\n    location / {\n        proxy_pass http://YOUR_SERVICE;\n    }\n}`,
    apache: `<VirtualHost *:80>\n    ServerName ${name}\n    Redirect permanent "/" "https://${name}/"\n</VirtualHost>\n\n<VirtualHost *:443>\n    ServerName ${name}\n    SSLEngine on\n    SSLCertificateFile "${files}/fullchain.pem"\n    SSLCertificateKeyFile "${files}/privkey.pem"\n    ProxyPass "/" "http://YOUR_SERVICE/"\n    ProxyPassReverse "/" "http://YOUR_SERVICE/"\n</VirtualHost>`,
    caddy: caddySite(name, 'reverse_proxy YOUR_SERVICE:YOUR_PORT'),
    traefik: 'entryPoints:\n  web:\n    address: ":80"\n    http:\n      redirections:\n        entryPoint:\n          to: websecure\n          scheme: https\n  websecure:\n    address: ":443"',
    haproxy: `frontend YOUR_FRONTEND\n    bind :80\n    bind :443 ssl crt /etc/haproxy/certs/${name}.pem\n    http-request redirect scheme https code 301 unless { ssl_fc }`,
    envoy: envoyRoutes('- match: { prefix: "/" }\n  redirect: { https_redirect: true }', `"${name}"`),
  };
}

const CIPHERS = 'ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305';
const GO_CIPHERS = ['TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256', 'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256', 'TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384', 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384', 'TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305', 'TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305'];

export function tlsText(ciphers: boolean, name = NAME): EngineText {
  return {
    nginx: nginxServer(`ssl_protocols TLSv1.2 TLSv1.3;${ciphers ? `\nssl_ciphers ${CIPHERS};\nssl_prefer_server_ciphers off;` : ''}`),
    apache: `SSLProtocol -all +TLSv1.2 +TLSv1.3${ciphers ? `\nSSLCipherSuite ${CIPHERS}\nSSLHonorCipherOrder off` : ''}`,
    caddy: caddySite(name, 'tls {\n    protocols tls1.2 tls1.3\n}'),
    traefik: `tls:\n  options:\n    default:\n      minVersion: VersionTLS12${ciphers ? `\n      cipherSuites:\n${GO_CIPHERS.map((cipher) => `        - ${cipher}`).join('\n')}` : ''}`,
    haproxy: `global\n    ssl-default-bind-options ssl-min-ver TLSv1.2 no-tls-tickets${ciphers ? `\n    ssl-default-bind-ciphers ${CIPHERS}` : ''}`,
    envoy: `common_tls_context:\n  tls_params:\n    tls_minimum_protocol_version: TLSv1_2${ciphers ? `\n    cipher_suites:\n${CIPHERS.split(':').map((cipher) => `      - ${cipher}`).join('\n')}` : ''}`,
  };
}

export function rateText(paths: readonly string[], name = NAME): EngineText {
  const match = paths.length ? paths : ['/YOUR_LOGIN_PATH'];
  return {
    nginx: nginxHttp(`limit_req_zone $binary_remote_addr zone=visitors:10m rate=10r/s;\nlimit_req_zone $binary_remote_addr zone=logins:10m rate=10r/m;\nlimit_req_status 429;\n\n${nginxServer(`limit_req zone=visitors burst=40 nodelay;\n\n${match.map((path) => `location ${path} {\n    limit_req zone=logins burst=5 nodelay;\n    proxy_pass http://YOUR_SERVICE;\n}`).join('\n')}`)}`),
    apache: '<IfModule mod_evasive20.c>\n    DOSPageCount 10\n    DOSPageInterval 1\n    DOSSiteCount 100\n    DOSSiteInterval 10\n    DOSBlockingPeriod 60\n</IfModule>',
    caddy: caddySite(name, `rate_limit {\n    zone visitors {\n        key {remote_host}\n        events 100\n        window 10s\n    }\n    zone logins {\n        match {\n            path ${match.map((path) => `${path}*`).join(' ')}\n        }\n        key {remote_host}\n        events 10\n        window 1m\n    }\n}`),
    traefik: traefikHttp(`middlewares:\n  visitors:\n    rateLimit:\n      average: 10\n      period: 1s\n      burst: 40\n  logins:\n    rateLimit:\n      average: 10\n      period: 1m\n      burst: 5\nrouters:\n  YOUR_ROUTER:\n    middlewares: [visitors]\n  YOUR_LOGIN_ROUTER:\n    rule: 'Host(\`${name}\`) && (${match.map((path) => `PathPrefix(\`${path}\`)`).join(' || ')})'\n    service: YOUR_SERVICE\n    middlewares: [logins]\n    tls: {}`),
    haproxy: haproxyFrontend(`stick-table type ipv6 size 100k expire 10m store http_req_rate(10s)\nhttp-request track-sc0 src\nhttp-request deny deny_status 429 if { sc_http_req_rate(0) gt 100 }\nhttp-request deny deny_status 429 if { path_beg ${match.join(' ')} } { sc_http_req_rate(0) gt 20 }`),
    envoy: 'http_filters:\n  - name: envoy.filters.http.local_ratelimit\n    typed_config:\n      "@type": type.googleapis.com/envoy.extensions.filters.http.local_ratelimit.v3.LocalRateLimit\n      stat_prefix: visitors\n      token_bucket: { max_tokens: 1000, tokens_per_fill: 1000, fill_interval: 1s }\n      filter_enabled: { default_value: { numerator: 100, denominator: HUNDRED } }\n      filter_enforced: { default_value: { numerator: 100, denominator: HUNDRED } }',
  };
}

export const STATUS_TEXT: EngineText = {
  nginx: nginxServer('location = /nginx_status {\n    stub_status;\n    allow 127.0.0.1;\n    allow YOUR_ADDRESS;\n    deny all;\n}'),
  apache: '<Location "/server-status">\n    SetHandler server-status\n    Require local\n    Require ip YOUR_ADDRESS\n</Location>',
  caddy: '{\n    admin localhost:2019\n}',
  traefik: 'api:\n  dashboard: true\n  insecure: false',
  haproxy: 'frontend stats\n    mode http\n    bind 127.0.0.1:8404\n    stats enable\n    stats uri /stats\n    stats auth YOUR_USER:NEW_PASSWORD',
  envoy: 'admin:\n  address:\n    socket_address: { address: 127.0.0.1, port_value: 9901 }',
};

export function unknownNames(names: readonly string[]): EngineText {
  const list = names.length ? names : [NAME];
  return {
    nginx: 'server {\n    listen 80 default_server;\n    listen 443 ssl default_server;\n    ssl_reject_handshake on;\n    server_name _;\n    return 444;\n}',
    apache: '<VirtualHost _default_:80>\n    ServerName unknown.invalid\n    Redirect 404 "/"\n</VirtualHost>',
    caddy: ':80 {\n    respond 404\n}',
    traefik: traefikHttp(`routers:\n  YOUR_ROUTER:\n    rule: '${list.map((name) => `Host(\`${name}\`)`).join(' || ')}'\n    service: YOUR_SERVICE`),
    haproxy: haproxyFrontend(`acl own_name req.hdr(host),host_only -i ${list.join(' ')}\nhttp-request deny deny_status 404 if !own_name`),
    envoy: envoyRoutes('- match: { prefix: "/" }\n  route: { cluster: YOUR_SERVICE }', list.map((name) => `"${name}"`).join(', ')),
  };
}

export function quietErrors(name = NAME): EngineText {
  return {
    nginx: nginxServer('proxy_intercept_errors on;\nerror_page 500 502 503 504 /error.html;\nlocation = /error.html {\n    root /usr/share/nginx/html;\n    internal;\n}'),
    apache: 'ProxyErrorOverride On\nErrorDocument 500 "Something went wrong"\nErrorDocument 502 "Something went wrong"\nErrorDocument 503 "Something went wrong"',
    caddy: caddySite(name, 'reverse_proxy YOUR_SERVICE:YOUR_PORT {\n    @error status 5xx\n    handle_response @error {\n        respond "Something went wrong" 500\n    }\n}'),
    traefik: traefikMiddleware('quiet-errors', 'errors:\n  status: ["500-599"]\n  service: YOUR_ERROR_SERVICE\n  query: "/{status}.html"'),
    haproxy: haproxyFrontend('http-response return status 500 content-type text/plain string "Something went wrong" if { status ge 500 }'),
  };
}

export function allowedOrigins(name = NAME): EngineText {
  return {
    nginx: nginxHttp(`map $http_origin $allowed_origin {\n    default "";\n    "https://YOUR_SITE" $http_origin;\n}\n\n${nginxServer('proxy_hide_header Access-Control-Allow-Origin;\nadd_header Access-Control-Allow-Origin $allowed_origin always;\nadd_header Vary Origin always;')}`),
    apache: 'SetEnvIf Origin "^https://YOUR_SITE$" ALLOWED_ORIGIN=$0\nHeader unset Access-Control-Allow-Origin\nHeader always unset Access-Control-Allow-Origin\nHeader always set Access-Control-Allow-Origin "%{ALLOWED_ORIGIN}e" env=ALLOWED_ORIGIN\nHeader merge Vary Origin',
    caddy: caddySite(name, '@own header Origin https://YOUR_SITE\nheader @own Access-Control-Allow-Origin https://YOUR_SITE\nheader Vary Origin\nreverse_proxy YOUR_SERVICE:YOUR_PORT {\n    header_down -Access-Control-Allow-Origin\n}'),
    traefik: traefikMiddleware('origins', 'headers:\n  accessControlAllowOriginList: ["https://YOUR_SITE"]\n  accessControlAllowMethods: [GET, POST]\n  addVaryHeader: true'),
    haproxy: haproxyFrontend('http-request set-var(txn.origin) req.hdr(origin)\nhttp-response del-header Access-Control-Allow-Origin\nhttp-response set-header Access-Control-Allow-Origin %[var(txn.origin)] if { var(txn.origin) -m str https://YOUR_SITE }\nhttp-response add-header Vary Origin'),
    envoy: envoyRoutes('- match: { prefix: "/" }\n  route: { cluster: YOUR_SERVICE }\n  typed_per_filter_config:\n    envoy.filters.http.cors:\n      "@type": type.googleapis.com/envoy.extensions.filters.http.cors.v3.CorsPolicy\n      allow_origin_string_match: [{ exact: "https://YOUR_SITE" }]\n      allow_methods: "GET, POST"'),
  };
}

export function quietHeaders(names: readonly string[], name = NAME): EngineText {
  const list = names.length ? names : ['Server', 'X-Powered-By'];
  const others = list.filter((header) => header.toLowerCase() !== 'server');
  const server = others.length < list.length;
  return {
    nginx: nginxHttp([...(server ? ['server_tokens off;'] : []), ...others.map((header) => `proxy_hide_header ${header};`)].join('\n')),
    apache: [...(server ? ['ServerTokens Prod', 'ServerSignature Off'] : []), ...others.map((header) => apacheBoth(`unset ${header}`))].join('\n'),
    caddy: caddySite(name, `header {\n${indent(list.map((header) => `-${header}`).join('\n'), 4)}\n}`),
    traefik: traefikMiddleware('quiet', `headers:\n  customResponseHeaders:\n${indent(list.map((header) => `${header}: ""`).join('\n'), 4)}`),
    haproxy: haproxyFrontend(list.map((header) => `http-response del-header ${header}`).join('\n')),
    envoy: `${server ? 'server_header_transformation: PASS_THROUGH\n' : ''}route_config:\n  response_headers_to_remove: [${list.map((header) => `"${header.toLowerCase()}"`).join(', ')}]`,
  };
}

export function safeCookies(name = NAME): EngineText {
  return {
    nginx: nginxServer('proxy_cookie_flags ~ secure httponly samesite=lax;'),
    apache: apacheBoth('edit Set-Cookie "^(.*)$" "$1; Secure; HttpOnly; SameSite=Lax"'),
    caddy: caddySite(name, 'header >Set-Cookie (.*) "$1; Secure; HttpOnly; SameSite=Lax"'),
    haproxy: haproxyFrontend("http-response replace-header Set-Cookie '^(.*)$' '\\1; Secure; HttpOnly; SameSite=Lax'"),
  };
}

export function uncached(name = NAME): EngineText {
  return {
    nginx: nginxServer('location /YOUR_PATH {\n    proxy_hide_header Cache-Control;\n    add_header Cache-Control "no-store" always;\n    proxy_pass http://YOUR_SERVICE;\n}'),
    apache: `<Location "/YOUR_PATH">\n${indent(apacheSet('Cache-Control', 'no-store'), 4)}\n</Location>`,
    caddy: caddySite(name, 'header /YOUR_PATH* >Cache-Control "no-store"'),
    traefik: traefikHttp(`middlewares:\n  private:\n    headers:\n      customResponseHeaders:\n        Cache-Control: "no-store"\nrouters:\n  private:\n    rule: 'Host(\`${name}\`) && PathPrefix(\`/YOUR_PATH\`)'\n    service: YOUR_SERVICE\n    middlewares: [private]\n    tls: {}`),
    haproxy: haproxyFrontend('http-request set-var(txn.path) path\nhttp-response set-header Cache-Control "no-store" if { var(txn.path) -m beg /YOUR_PATH }'),
    envoy: envoyRoutes(`- match: { prefix: "/YOUR_PATH" }\n  route: { cluster: YOUR_SERVICE }\n${indent(envoyHeaders([{ name: 'Cache-Control', value: 'no-store' }]), 2)}`),
  };
}

export const TRUSTED_TEXT: EngineText = {
  nginx: nginxHttp('set_real_ip_from YOUR_BALANCER_NETWORK;\nreal_ip_header X-Forwarded-For;\nreal_ip_recursive on;'),
  apache: 'RemoteIPHeader X-Forwarded-For\nRemoteIPInternalProxy YOUR_BALANCER_NETWORK',
  caddy: '{\n    servers {\n        trusted_proxies static YOUR_BALANCER_NETWORK\n        trusted_proxies_strict\n    }\n}',
  traefik: 'entryPoints:\n  websecure:\n    address: ":443"\n    forwardedHeaders:\n      insecure: false\n      trustedIPs: ["YOUR_BALANCER_NETWORK"]',
  haproxy: haproxyFrontend('acl own_balancer src YOUR_BALANCER_NETWORK\nhttp-request set-src req.hdr(x-forwarded-for) if own_balancer\nhttp-request del-header X-Forwarded-For unless own_balancer'),
  envoy: 'use_remote_address: true\nxff_num_trusted_hops: 1',
};

export function accessLogs(name = NAME): EngineText {
  return {
    nginx: nginxHttp('access_log /var/log/nginx/access.log combined;'),
    apache: 'LogFormat "%h %l %u %t \\"%r\\" %>s %b \\"%{Referer}i\\" \\"%{User-Agent}i\\"" combined\nCustomLog "logs/access_log" combined',
    caddy: caddySite(name, 'log {\n    output stdout\n    format json\n}'),
    traefik: 'accessLog:\n  format: json',
    haproxy: 'global\n    log stdout format raw local0\n\ndefaults\n    mode http\n    log global\n    option httplog',
    envoy: 'access_log:\n  - name: envoy.access_loggers.stdout\n    typed_config:\n      "@type": type.googleapis.com/envoy.extensions.access_loggers.stream.v3.StdoutAccessLog',
  };
}
