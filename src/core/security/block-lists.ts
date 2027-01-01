import { blockedRanges } from '../proxies/blocking/model';
import { traefikConfig } from '../proxies/blocking/traefik';
import type { ListReader } from './block-places';

export const LIST_FORMATS = ['text', 'json', 'traefik'] as const;
export type ListFormat = (typeof LIST_FORMATS)[number];

export type ProgramReader = Exclude<ListReader, 'traefik' | 'other'>;

export const LIST_MEDIA: Record<ListFormat, string> = {
  text: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  traefik: 'application/json; charset=utf-8',
};

export function isListFormat(value: unknown): value is ListFormat {
  return (LIST_FORMATS as readonly unknown[]).includes(value);
}

export function hasProgram(reader: ListReader): reader is ProgramReader {
  return reader !== 'traefik' && reader !== 'other';
}

const CRC = Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit += 1) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
  return value >>> 0;
});

/** What the POSIX `cksum` program says about a plain ASCII text, so that a server can tell which list it has without keeping anything besides the list. */
export function posixSum(text: string): string {
  let crc = 0;
  const step = (byte: number) => {
    crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  };
  for (let index = 0; index < text.length; index += 1) step(text.charCodeAt(index) & 0xff);
  for (let size = text.length; size > 0; size = Math.floor(size / 256)) step(size % 256);
  return `${~crc >>> 0}-${text.length}`;
}

export function listText(addresses: readonly string[]): string {
  return blockedRanges(addresses)
    .map((range) => `${range}\n`)
    .join('');
}

export function listVersion(addresses: readonly string[]): string {
  return posixSum(listText(addresses));
}

export function renderList(format: ListFormat, addresses: readonly string[]): string {
  switch (format) {
    case 'traefik':
      return `${JSON.stringify(traefikConfig(addresses))}\n`;
    case 'json':
      return `${JSON.stringify({ version: listVersion(addresses), addresses: blockedRanges(addresses) })}\n`;
    default:
      return listText(addresses);
  }
}

export function listTag(format: ListFormat, version: string): string {
  return format === 'text' ? `"${version}"` : `"${version}-${format}"`;
}

const TAG = /"(\d+-\d+)(?:-[a-z]+)?"/;

export function readTag(header: string | null | undefined): string | null {
  return TAG.exec(header ?? '')?.[1] ?? null;
}

const HEAD = String.raw`#!/bin/sh
set -eu
list=/etc/wizmoni/blocked.txt
`;

const PARTS: Record<ProgramReader, string> = {
  nginx: String.raw`target=/etc/nginx/conf.d/00-wizmoni-blocked.conf
made_from() { sed 's/.*/deny &;/' "$1"; }
in_place() { [ -f "$target" ]; }
load() { nginx -t && nginx -s reload; }
`,
  haproxy: String.raw`target=/etc/haproxy/wizmoni-blocked.lst
made_from() { cat "$1"; }
in_place() { grep -q "$target" /etc/haproxy/haproxy.cfg; }
load() {
  if ! in_place; then
    echo "haproxy.cfg does not read $target yet"
    return 1
  fi
  haproxy -c -f /etc/haproxy/haproxy.cfg && systemctl reload haproxy
}
`,
  apache: String.raw`target=/etc/httpd/conf.d/wizmoni-blocked.conf
if [ -d /etc/apache2/conf-enabled ]; then target=/etc/apache2/conf-enabled/wizmoni-blocked.conf; fi
made_from() {
  awk -v q="'" '
    NR % 50 == 1 { if (NR > 1) print "\">\n    Require all denied\n</If>"; printf "<If \"-R %s%s%s", q, $0, q; next }
    { printf " || -R %s%s%s", q, $0, q }
    END { if (NR) print "\">\n    Require all denied\n</If>" }
  ' "$1"
}
in_place() { [ -f "$target" ]; }
load() { apachectl -t && apachectl graceful; }
`,
  firewall: String.raw`target=/etc/wizmoni/blocked.nft
made_from() {
  four=$(grep -v : "$1" | paste -sd, -)
  six=$(grep : "$1" | paste -sd, -)
  if [ -n "$four" ]; then four="elements = { $four }"; fi
  if [ -n "$six" ]; then six="elements = { $six }"; fi
  cat <<RULES
table inet wizmoni_blocked
delete table inet wizmoni_blocked
table inet wizmoni_blocked {
  set four {
    type ipv4_addr
    flags interval
    auto-merge
    $four
  }
  set six {
    type ipv6_addr
    flags interval
    auto-merge
    $six
  }
  chain arriving {
    type filter hook prerouting priority -300; policy accept;
    ip saddr @four drop
    ip6 saddr @six drop
  }
}
RULES
}
in_place() { nft list table inet wizmoni_blocked > /dev/null 2>&1; }
load() { nft -f "$target"; }
`,
};

const REST = String.raw`work=$(mktemp -d)
clean() {
  rm -f "$work/new" "$work/made" "$work/before" "$work/said"
  rmdir "$work"
}
trap clean EXIT
version_of() {
  set -- $(cksum < "$1")
  echo "$1-$2"
}
ask() {
  curl --silent --show-error --max-time 20 --config /etc/wizmoni/blocked.curl --header "If-None-Match: \"$1\"" --output "$2" --write-out '%{http_code}'
}

have=none
if [ -f "$list" ] && in_place; then have=$(version_of "$list"); fi
code=$(ask "$have" "$work/new")
case $code in
  200) ;;
  304) exit 0 ;;
  *)
    echo "wizmoni answered $code" >&2
    exit 1
    ;;
esac
if grep -Evq '^[0-9A-Fa-f:.]+(/[0-9]+)?$' "$work/new"; then
  echo 'The list holds a line that is not an address, so nothing was changed' >&2
  exit 1
fi
made_from "$work/new" > "$work/made"
if [ -f "$target" ]; then cp "$target" "$work/before"; fi
cp "$work/made" "$target"
if load > "$work/said" 2>&1; then
  cp "$work/new" "$list"
  ask "$(version_of "$list")" "$work/new" > /dev/null
else
  cat "$work/said" >&2
  if [ -f "$work/before" ]; then cp "$work/before" "$target"; else rm -f "$target"; fi
  exit 1
fi
`;

/** The program that keeps a server in step with the list: it takes addresses only, writes the proxy's own lines itself, tries them, loads them and puts the earlier ones back when they are refused. */
export function readerProgram(reader: ProgramReader): string {
  return `${HEAD}${PARTS[reader]}${REST}`;
}

const SERVICE = `[Unit]
Description=Addresses blocked in wizmoni
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/wizmoni-blocked
`;

const TIMER = `[Unit]
Description=Reads the addresses blocked in wizmoni every minute

[Timer]
OnBootSec=30
OnUnitActiveSec=60
AccuracySec=5

[Install]
WantedBy=timers.target
`;

function written(path: string, mark: string, text: string): string {
  return `cat > ${path} <<'WIZMONI_${mark}'\n${text}WIZMONI_${mark}\n`;
}

/** What is run once, as root, on a server that reads the list by itself. */
export function readerSetup(reader: ProgramReader, url: string): string {
  return `#!/bin/sh
set -eu
if [ "$(id -u)" != 0 ]; then
  echo 'Run this as root' >&2
  exit 1
fi
install -d -m 0700 /etc/wizmoni
install -m 0600 /dev/null /etc/wizmoni/blocked.curl
${written('/etc/wizmoni/blocked.curl', 'ADDRESS', `url = "${url}"\n`)}${reader === 'haproxy' ? 'touch /etc/haproxy/wizmoni-blocked.lst\n' : ''}${written('/usr/local/sbin/wizmoni-blocked', 'PROGRAM', readerProgram(reader))}chmod 0755 /usr/local/sbin/wizmoni-blocked
if [ -d /run/systemd/system ]; then
${written('/etc/systemd/system/wizmoni-blocked.service', 'SERVICE', SERVICE)}${written('/etc/systemd/system/wizmoni-blocked.timer', 'TIMER', TIMER)}  systemctl daemon-reload
  systemctl enable --now wizmoni-blocked.timer
else
  echo '* * * * * root /usr/local/sbin/wizmoni-blocked' > /etc/cron.d/wizmoni-blocked
fi
/usr/local/sbin/wizmoni-blocked
echo 'The addresses blocked in wizmoni are in place'
`;
}

const UNDO: Record<ProgramReader, string> = {
  nginx: 'rm -f /etc/nginx/conf.d/00-wizmoni-blocked.conf\nnginx -t && nginx -s reload\n',
  haproxy: 'rm -f /etc/haproxy/wizmoni-blocked.lst\nhaproxy -c -f /etc/haproxy/haproxy.cfg && systemctl reload haproxy\n',
  apache: 'rm -f /etc/apache2/conf-enabled/wizmoni-blocked.conf /etc/httpd/conf.d/wizmoni-blocked.conf\napachectl -t && apachectl graceful\n',
  firewall: 'nft delete table inet wizmoni_blocked\n',
};

export function readerRemoval(reader: ProgramReader): string {
  return `if [ -d /run/systemd/system ]; then systemctl disable --now wizmoni-blocked.timer; fi
rm -f /etc/systemd/system/wizmoni-blocked.service /etc/systemd/system/wizmoni-blocked.timer /etc/cron.d/wizmoni-blocked
rm -f /usr/local/sbin/wizmoni-blocked /etc/wizmoni/blocked.curl /etc/wizmoni/blocked.txt /etc/wizmoni/blocked.nft
${UNDO[reader]}`;
}

export function traefikProvider(url: string): string {
  return `providers:\n  http:\n    endpoint: "${url}"\n    pollInterval: "60s"\n`;
}

export const HAPROXY_LINE = 'tcp-request connection reject if { src -f /etc/haproxy/wizmoni-blocked.lst }';
