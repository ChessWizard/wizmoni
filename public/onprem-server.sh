#!/bin/sh
set -u
USUAL=$(umask)
umask 077
LC_ALL=C
COPYFILE_DISABLE=1
export LC_ALL COPYFILE_DISABLE

TOOL_VERSION=1.2.0
STATE_NAME=.onprem
AGENT_FILE=onprem-access.mjs
AGENT_SHA256=f639a269033ae3ca5dbe4e62abd5bd1731269be20c1efc40235320a85985d87b
AGENT_IMAGE=node:22-alpine3.24@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
GRANTS='observe logs config data export operate settings commands assistant'
UNITS=/etc/systemd/system
STEADY=10
SPOKEN=en
ME=${0##*/}
SELF=''
APP=''
STATE=''
TMP=''
LOG=''
QUIET=no
YES=no
FORCE=no
LOCKED=no
RENEWED=no
STOPPED=no
RUN=''
TASK=''
ACCESS=''
TURN=''
KEEPER=''
RUNNER=docker
IMAGE=''

usage() {
  printf '%s - licence, upgrades, health and remote access of one installation\n\n' "${0##*/}"
  cat <<'EOF'
Connected to the vendor:
  enroll <address> <code> [--version 1.5.0] [--services name,name]
                                              connect this server with a one-time code
  check                                       take a renewed licence, report the version and health
  timer on|off                                do that every five minutes
  allow-managed yes|no                        let the vendor start upgrades you approved

  place <file>                                put this script where it stays, for example
                                              /opt/orders/orders.sh, also over an older one

Without a connection:
  setup <package.tar> [--server name] [--services name,name]
                                              prepare this server from a package
  report [file]                               write a report file to send to the vendor
  pack <package.tar> [--platform linux/amd64] add the images, on a machine that reaches the registry

Every day:
  status                                      what is installed, licensed and available
  services [add|remove <name>]                what belongs to the product: a Compose project, a stack,
                                              a container (orders-*) or a systemd service
  upgrade [version] [--bundle package.tar]    install the next version
  install [version] [--bundle package.tar]    first installation on an empty server
  rollback [--bundle package.tar]             go back to the previous version
  licence install <file> | licence show       install or show the licence
  set-version <version>                       say which version runs, when it is not known

Remote access, closed until you open it:
  access                                      what your vendor may do here, and how to change it
  access enable [--allow observe,logs] [--until 90d]
  access allow|deny <permission>              one permission more or less
  access until <30d|2027-03-31|never>         when it ends by itself
  access pause | resume | disable             stop it for now, or for good
  access hide | show <service>                keep a service out of it
  access console <2h|off>                     commands inside the containers, for a limited time
  access log [50]                             what was done

Options: --app <folder> (default: the folder this file lies in, or the one you are in),
         --key <fingerprint> (trust only this release key), --yes, --force, --quiet
EOF
}

say() {
  if [ "$QUIET" = yes ]; then return 0; fi
  if [ "$SPOKEN" = tr ] && [ -n "${2:-}" ]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi
}

warn() {
  if [ "$SPOKEN" = tr ] && [ -n "${2:-}" ]; then printf '%s\n' "$2" >&2; else printf '%s\n' "$1" >&2; fi
}

die() {
  warn "$1" "${2:-}"
  exit 1
}

clean_up() {
  code=$?
  trap - EXIT
  if [ "$LOCKED" = yes ]; then rm -rf "$STATE/lock"; fi
  if [ -n "$TURN" ]; then rm -rf "$TURN"; fi
  if [ -n "$TMP" ]; then rm -rf "$TMP"; fi
  exit "$code"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

need() {
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is needed and was not found." "$tool gerekli ama bulunamadı."
  done
}

open_tmp() {
  TMP=$(mktemp -d 2>/dev/null || mktemp -d -t onprem) || die 'No temporary folder could be created.' 'Geçici klasör oluşturulamadı.'
}

flatten() {
  awk '
    function fail(why) { bad = 1; exit 1 }
    function skip(  c) { while (p <= n) { c = substr(s, p, 1); if (c == " " || c == "\t" || c == "\n" || c == "\r") p++; else return } }
    function hex(part,  i, v, d) { v = 0; for (i = 1; i <= 4; i++) { d = index("0123456789abcdef", tolower(substr(part, i, 1))); if (d == 0) fail("hex"); v = v * 16 + d - 1 } return v }
    function octal(byte) { return sprintf("\\0%03o", byte) }
    function utf8(code) {
      if (code == 10) return "\\n"
      if (code == 9) return "\\t"
      if (code == 13) return "\\r"
      if (code < 32 || code == 127) return " "
      if (code < 128) return octal(code)
      if (code < 2048) return octal(192 + int(code / 64)) octal(128 + code % 64)
      if (code < 65536) return octal(224 + int(code / 4096)) octal(128 + int(code / 64) % 64) octal(128 + code % 64)
      return octal(240 + int(code / 262144)) octal(128 + int(code / 4096) % 64) octal(128 + int(code / 64) % 64) octal(128 + code % 64)
    }
    function text(  out, w, i, c, code, low) {
      p++; out = ""
      while (1) {
        w = substr(s, p, 512)
        if (w == "") fail("string")
        i = match(w, /["\\]/)
        if (i == 0) i = length(w) + 1
        w = substr(w, 1, i - 1)
        if (index(w, "\n") || index(w, "\t") || index(w, "\r")) fail("control")
        out = out w; p += i - 1
        c = substr(s, p, 1)
        if (c == "\"") { p++; return out }
        if (c != "\\") continue
        c = substr(s, p + 1, 1); p += 2
        if (c == "n") out = out "\\n"
        else if (c == "t") out = out "\\t"
        else if (c == "r") out = out "\\r"
        else if (c == "b" || c == "f") out = out " "
        else if (c == "\"" || c == "/") out = out c
        else if (c == "\\") out = out "\\\\"
        else if (c == "u") {
          code = hex(substr(s, p, 4)); p += 4
          if (code >= 55296 && code < 56320 && substr(s, p, 2) == "\\u") {
            low = hex(substr(s, p + 2, 4))
            if (low >= 56320 && low < 57344) { p += 6; code = 65536 + (code - 55296) * 1024 + low - 56320 }
          }
          out = out utf8(code)
        } else fail("escape")
      }
    }
    function value(path, depth,  c, key, i, word) {
      if (depth > 24) fail("depth")
      skip(); c = substr(s, p, 1)
      if (c == "{") {
        p++; skip()
        if (substr(s, p, 1) == "}") { p++; return }
        while (1) {
          skip(); if (substr(s, p, 1) != "\"") fail("key")
          key = text(); if (key == "" || index(key, "/") || index(key, "\\")) fail("key")
          key = path == "" ? key : path "/" key
          if (key in known) fail("twice")
          known[key] = 1
          skip(); if (substr(s, p, 1) != ":") fail("colon")
          p++; value(key, depth + 1); skip()
          c = substr(s, p, 1); p++
          if (c == ",") continue
          if (c == "}") return
          fail("object")
        }
      }
      if (path == "") fail("top")
      if (c == "[") {
        p++; i = 0; skip()
        if (substr(s, p, 1) == "]") { p++; printf "%s/#\t0\n", path; return }
        while (1) {
          value(path "/" i, depth + 1); i++; skip()
          c = substr(s, p, 1); p++
          if (c == ",") continue
          if (c == "]") { printf "%s/#\t%d\n", path, i; return }
          fail("array")
        }
      }
      if (c == "\"") { word = text(); printf "%s\t%s\n", path, word; return }
      word = substr(s, p, 40)
      if (!match(word, /^(true|false|null|-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?)/)) fail("value")
      word = substr(word, 1, RLENGTH); p += RLENGTH
      if (word != "null") printf "%s\t%s\n", path, word
    }
    { s = s $0 "\n" }
    END { if (bad) exit 1; n = length(s); p = 1; value("", 0); skip(); if (p <= n) exit 1 }
  ' "$1"
}

get() {
  awk -F '\t' -v key="$2" '$1 == key { print substr($0, length(key) + 2); exit }' "$1"
}

count() {
  found=$(get "$1" "$2/#")
  printf '%s' "${found:-0}"
}

plain() {
  printf '%s' "$1" | tr -d '\000-\037"\\<>\177' | cut -c "1-${2:-120}"
}

conf() {
  [ -f "$STATE/config" ] || return 0
  awk -v key="$1" 'index($0, key "=") == 1 { print substr($0, length(key) + 2); exit }' "$STATE/config"
}

conf_set() {
  touch "$STATE/config"
  cp "$STATE/config" "$STATE/config.new" || return 1
  while [ $# -gt 1 ]; do
    KEY=$1 VALUE=$(printf '%s' "$2" | tr -d '\n\r') awk '
      index($0, ENVIRON["KEY"] "=") == 1 { next }
      { print }
      END { print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }
    ' "$STATE/config.new" >"$STATE/config.next" || return 1
    mv "$STATE/config.next" "$STATE/config.new" || return 1
    shift 2
  done
  mv "$STATE/config.new" "$STATE/config"
}

digits() {
  printf '%s' "$1" | cut -c 1-10 | tr -d '-'
}

today() {
  date -u +%Y-%m-%d
}

now_utc() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

is_version() {
  printf '%s' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$'
}

compare() {
  A=$1 B=$2 awk 'BEGIN {
    a = ENVIRON["A"]; b = ENVIRON["B"]
    x = index(a, "-"); y = index(b, "-")
    pa = x ? substr(a, x + 1) : ""; pb = y ? substr(b, y + 1) : ""
    if (x) a = substr(a, 1, x - 1)
    if (y) b = substr(b, 1, y - 1)
    split(a, m, "."); split(b, k, ".")
    for (i = 1; i <= 3; i++) { if (m[i] + 0 < k[i] + 0) { print -1; exit } if (m[i] + 0 > k[i] + 0) { print 1; exit } }
    if (pa == pb) { print 0; exit }
    if (pa == "") { print 1; exit }
    if (pb == "") { print -1; exit }
    c = split(pa, q, "."); d = split(pb, r, ".")
    for (i = 1; i <= c || i <= d; i++) {
      if (i > c) { print -1; exit }
      if (i > d) { print 1; exit }
      u = q[i] ~ /^[0-9]+$/; v = r[i] ~ /^[0-9]+$/
      if (u && v) { if (q[i] + 0 != r[i] + 0) { print (q[i] + 0 < r[i] + 0 ? -1 : 1); exit } }
      else if (u != v) { print (u ? -1 : 1); exit }
      else if ((q[i] "") != (r[i] "")) { print ((q[i] "") < (r[i] "") ? -1 : 1); exit }
    }
    print 0
  }'
}

unbase64() {
  { tr -d '\n\r \t' | tr '_-' '/+' | awk '{ while (length($0) % 4) $0 = $0 "="; print }' | fold -w 64; printf '\n'; } | openssl base64 -d 2>/dev/null
}

sha256() {
  openssl dgst -sha256 -r "$1" | cut -d ' ' -f 1
}

write_key() {
  { printf '%s\n' '-----BEGIN PUBLIC KEY-----'; printf '%s\n' "$1" | fold -w 64; printf '%s\n' '-----END PUBLIC KEY-----'; } >"$2"
  openssl pkey -pubin -in "$2" -noout 2>/dev/null || { rm -f "$2"; return 1; }
}

fingerprint() {
  openssl pkey -pubin -in "$1" -outform DER 2>/dev/null | openssl dgst -sha256 -r | cut -d ' ' -f 1
}

save_keys() {
  flat=$1
  purpose=$2
  total=$(count "$flat" "keys/$purpose")
  mkdir -p "$STATE/keys/$purpose"
  at=0
  while [ "$at" -lt "$total" ]; do
    kid=$(get "$flat" "keys/$purpose/$at/kid")
    spki=$(get "$flat" "keys/$purpose/$at/spki")
    at=$((at + 1))
    printf '%s' "$kid" | grep -Eq '^[a-z0-9-]{1,40}$' || continue
    [ -s "$STATE/keys/$purpose/$kid.pem" ] || write_key "$spki" "$STATE/keys/$purpose/$kid.pem"
  done
}

forget_old_keys() {
  flat=$1
  total=$(count "$flat" keys/licence)
  [ "$total" -gt 0 ] || return 0
  kid=''
  if [ -s "$APP/licence/licence.jwt" ]; then licence_open "$APP/licence/licence.jwt"; fi
  kept=" $kid "
  at=0
  while [ "$at" -lt "$total" ]; do
    kept="$kept$(get "$flat" "keys/licence/$at/kid") "
    at=$((at + 1))
  done
  for file in "$STATE"/keys/licence/*.pem; do
    [ -s "$file" ] || continue
    name=${file##*/}
    case $kept in *" ${name%.pem} "*) ;; *) rm -f "$file" ;; esac
  done
}

short_name() {
  printf 'rk-%s' "$(printf '%s' "$1" | cut -c 1-12)"
}

trust_release_keys() {
  flat=$1
  known=no
  mkdir -p "$STATE/keys/release"
  for file in "$STATE"/keys/release/*.pem; do if [ -s "$file" ]; then known=yes; fi; done
  matched=no
  others=''
  total=$(count "$flat" keys/release)
  at=0
  while [ "$at" -lt "$total" ]; do
    spki=$(get "$flat" "keys/release/$at/spki")
    at=$((at + 1))
    write_key "$spki" "$TMP/key.pem" || continue
    print=$(fingerprint "$TMP/key.pem")
    place=$STATE/keys/release/$(short_name "$print").pem
    case " $EXPECT " in *" $print "*) matched=yes; cp "$TMP/key.pem" "$place"; continue ;; esac
    if [ -s "$place" ]; then continue; fi
    if [ -z "$EXPECT" ] && [ "$known" = no ]; then cp "$TMP/key.pem" "$place"; else others="$others $print"; fi
  done
  if [ -n "$EXPECT" ] && [ "$matched" = no ]; then
    if [ "$FRESH" = yes ]; then rm -rf "$STATE"; LOCKED=no; fi
    die 'None of the keys matches the one given with --key. Nothing was set up.' 'Anahtarların hiçbiri --key ile verilenle eşleşmiyor. Hiçbir şey kurulmadı.'
  fi
  found=no
  for file in "$STATE"/keys/release/*.pem; do
    [ -s "$file" ] || continue
    if [ "$found" = no ]; then say 'Releases are accepted only when they are signed with this key. Compare it with the one your vendor gave you:' 'Sürümler yalnızca bu anahtarla imzalıysa kabul edilir. Sağlayıcınızın verdiğiyle karşılaştırın:'; fi
    found=yes
    say "  SHA256 $(fingerprint "$file")"
  done
  if [ "$found" = no ]; then say 'Your vendor has not given a release key yet, so no version can be installed for now.' 'Sağlayıcınız henüz bir sürüm anahtarı vermemiş; şimdilik sürüm kurulamaz.'; fi
  if [ -n "$others" ]; then
    warn 'Your vendor also offers a key this server does not trust. Add --key with it only if you know it:' 'Sağlayıcınız bu sunucunun güvenmediği bir anahtar daha sunuyor. Yalnızca tanıyorsanız --key ile ekleyin:'
    for print in $others; do warn "  SHA256 $print"; done
  fi
}

licence_open() {
  file=$1
  rm -f "$TMP/licence.flat"
  token=$(tr -d '\n\r \t' <"$file")
  case $token in *.*.*.*) return 1 ;; *.*.*) ;; *) return 1 ;; esac
  head=${token%%.*}
  rest=${token#*.}
  body=${rest%%.*}
  mark=${rest#*.}
  printf '%s' "$head" | unbase64 >"$TMP/licence.head" || return 1
  flatten "$TMP/licence.head" >"$TMP/licence.head.flat" || return 1
  [ "$(get "$TMP/licence.head.flat" alg)" = ES256 ] || return 1
  kid=$(get "$TMP/licence.head.flat" kid)
  printf '%s' "$kid" | grep -Eq '^[a-z0-9-]{1,40}$' || return 1
  [ -s "$STATE/keys/licence/$kid.pem" ] || return 2
  bytes=$(printf '%s' "$mark" | unbase64 | od -An -v -tx1 | tr -d ' \n') || return 1
  [ "${#bytes}" -eq 128 ] || return 1
  marks=$(printf '%s\n' "$bytes" | awk '
    function part(h) { while (length(h) > 2 && substr(h, 1, 2) == "00") h = substr(h, 3); if (index("89abcdef", substr(h, 1, 1))) h = "00" h; return "02" size(h) h }
    function size(h) { return sprintf("%02x", length(h) / 2) }
    function digit(c) { return index("0123456789abcdef", c) - 1 }
    { body = part(substr($0, 1, 64)) part(substr($0, 65, 64)); all = "30" size(body) body
      for (i = 1; i < length(all); i += 2) printf "\\%03o", digit(substr(all, i, 1)) * 16 + digit(substr(all, i + 1, 1)) }')
  # shellcheck disable=SC2059
  printf "$marks" >"$TMP/licence.sig"
  printf '%s.%s' "$head" "$body" >"$TMP/licence.signed"
  openssl dgst -sha256 -verify "$STATE/keys/licence/$kid.pem" -signature "$TMP/licence.sig" "$TMP/licence.signed" >/dev/null 2>&1 || return 1
  printf '%s' "$body" | unbase64 >"$TMP/licence.body" || return 1
  flatten "$TMP/licence.body" >"$TMP/licence.flat" || return 1
  [ "$(get "$TMP/licence.flat" sub)" = "$(conf installation)" ] || return 3
  [ "$(get "$TMP/licence.flat" iss)" = "$(conf product)" ] || return 3
}

licence_put() {
  licence_open "$1"
  case $? in
    0) ;;
    2) die 'The licence is signed with a key this server does not know yet. Run check, or install the release that brings the key.' 'Lisans, bu sunucunun henüz tanımadığı bir anahtarla imzalı. check çalıştırın veya anahtarı getiren sürümü kurun.' ;;
    3) die 'This licence belongs to another installation.' 'Bu lisans başka bir kuruluma ait.' ;;
    *) die 'The licence cannot be verified. Nothing was changed.' 'Lisans doğrulanamadı. Hiçbir şey değiştirilmedi.' ;;
  esac
  mkdir -p "$APP/licence"
  chmod 755 "$APP/licence"
  tr -d '\n\r \t' <"$1" >"$APP/licence/licence.new"
  chmod 644 "$APP/licence/licence.new"
  mv "$APP/licence/licence.new" "$APP/licence/licence.jwt"
}

newer_licence() {
  [ -s "$APP/licence/licence.jwt" ] && licence_open "$1" || return 0
  theirs=$(get "$TMP/licence.flat" iat)
  licence_open "$APP/licence/licence.jwt" || return 0
  ours=$(get "$TMP/licence.flat" iat)
  [ "${theirs:-0}" -gt "${ours:-0}" ]
}

licence_serial() {
  if [ -s "$APP/licence/licence.jwt" ] && licence_open "$APP/licence/licence.jwt"; then get "$TMP/licence.flat" jti; fi
}

licence_state() {
  if [ ! -s "$APP/licence/licence.jwt" ]; then printf none; return; fi
  licence_open "$APP/licence/licence.jwt" || { printf invalid; return; }
  day=$(digits "$(today)")
  ends=$(get "$TMP/licence.flat" expires)
  if [ "$day" -lt "$(digits "$(get "$TMP/licence.flat" starts)")" ]; then printf waiting
  elif [ -n "$ends" ] && [ "$day" -gt "$(digits "$ends")" ]; then printf expired
  else printf valid; fi
}

note_status() {
  mkdir -p "$APP/licence"
  chmod 755 "$APP/licence"
  if [ -n "${1:-}" ]; then
    printf '%b\n' "$1" >"$APP/licence/status.new"
  else
    serial=$(licence_serial)
    if [ -n "$serial" ]; then
      ends=$(get "$TMP/licence.flat" expires)
      until=$(get "$TMP/licence.flat" updatesUntil)
      held="{\"serial\":\"$serial\",\"expires\":$(quoted "$ends"),\"updatesUntil\":$(quoted "$until"),\"withdrawn\":false}"
    else held=null; fi
    printf '{"version":%s,"checkedAt":null,"licence":%s,"release":null,"maintenance":null}\n' "$(quoted "$(conf version)")" "$held" >"$APP/licence/status.new"
  fi
  chmod 644 "$APP/licence/status.new"
  mv "$APP/licence/status.new" "$APP/licence/status.json"
}

quoted() {
  if [ -n "$1" ]; then printf '"%s"' "$(plain "$1" 200)"; else printf null; fi
}

machine() {
  id=''
  for file in /etc/machine-id /var/lib/dbus/machine-id; do
    if [ -s "$file" ]; then id=$(cat "$file"); break; fi
  done
  if [ -z "$id" ]; then
    [ -s "$STATE/machine" ] || openssl rand -hex 16 >"$STATE/machine"
    id=$(cat "$STATE/machine")
  fi
  printf '%s:%s' "${STATE##*/.}" "$id" | openssl dgst -sha256 -r | cut -c 1-32
}

MEMBER='
  function within(place, folder) { return folder != "" && (place == folder || index(place, folder "/") == 1) }
  function here() { return $8 != "" && (within($11, ENVIRON["HERE"]) || within($11, ENVIRON["ALSO"])) }
  function like(name, pattern) { gsub(/[.]/, "[.]", pattern); gsub(/[*]/, ".*", pattern); return name ~ ("^" pattern "$") }
  function is(entry,  at, kind, value) {
    at = index(entry, ":"); kind = substr(entry, 1, at - 1); value = substr(entry, at + 1)
    return kind == "project" && $8 == value || kind == "stack" && $10 == value || kind == "container" && like($4, value)
  }
  function member(  i) {
    if (here()) return 1
    for (i = 1; i <= size; i++) if (is(chosen[i])) return 1
    return 0
  }
  function called() {
    if ($7 != "") return $7
    if ($9 == "") return $4
    return $10 != "" && index($9, $10 "_") == 1 ? substr($9, length($10) + 2) : $9
  }
  BEGIN { FS = "|"; size = split(ENVIRON["CHOSEN"], chosen, " ") }
  $5 != "" || $6 == "True" { next }
'

docker_here() {
  command -v docker >/dev/null 2>&1
}

listed() {
  docker_here || return 0
  docker ps -a --no-trunc --format '{{.ID}}|{{.State}}|{{.Status}}|{{.Names}}|{{.Label "access.spec"}}|{{.Label "com.docker.compose.oneoff"}}|{{.Label "com.docker.compose.service"}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.swarm.service.name"}}|{{.Label "com.docker.stack.namespace"}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Label "com.docker.compose.project.config_files"}}' 2>/dev/null
}

folder_projects() {
  listed | HERE=$APP ALSO=$ALIAS awk "$MEMBER"'here() && $8 ~ /^[a-z0-9][a-z0-9_-]*$/ && !seen[$8]++ { print "project:" $8 }'
}

members() {
  { folder_projects; conf members | tr ' ' '\n'; } | awk 'NF && !seen[$0]++ { printf "%s%s", (shown++ ? " " : ""), $0 }'
}

containers() {
  listed | HERE=$APP ALSO=$ALIAS CHOSEN=$(conf members) awk "$MEMBER"'
    $9 != "" && $9 in told && ($2 == "exited" || $2 == "dead") { next }
    member() { told[$9] = 1; print $1 "|" called() "|" $2 "|" $3 }'
  units
}

unit_names() {
  conf members | tr ' ' '\n' | awk 'sub(/^unit:/, "") { print $0 (/[.](service|timer|socket|path|target|mount)$/ ? "" : ".service") }'
}

units() {
  chosen_units=$(unit_names)
  [ -n "$chosen_units" ] && command -v systemctl >/dev/null 2>&1 || return 0
  (
    set -f
    # shellcheck disable=SC2086
    systemctl show -p Id -p LoadState -p ActiveState -p SubState -p Type -p UnitFileState -p ExecMainStatus -p ActiveEnterTimestampMonotonic -- $chosen_units 2>/dev/null
  ) | awk -v steady="$STEADY" '
    function out(  name, state, status, code, age) {
      name = held["Id"]; code = held["ExecMainStatus"] + 0
      if (name != "" && held["LoadState"] != "not-found" && !(name in seen)) {
        if (held["ActiveState"] == "failed") { state = "dead"; status = "failed, Exited (" code ")" }
        else if (held["SubState"] == "auto-restart") { state = "restarting"; status = "restarting, Exited (" code ")" }
        else if (held["ActiveState"] == "activating" && held["Type"] != "oneshot") { state = "running"; status = "health: starting" }
        else if (held["SubState"] == "exited" || held["ActiveState"] == "inactive" && (held["Type"] == "oneshot" || held["UnitFileState"] !~ /^enabled/)) { state = "exited"; status = "Exited (0)" }
        else if (held["ActiveState"] == "inactive") { state = "exited"; status = "stopped, Exited (" (code ? code : 143) ")" }
        else { state = "running"; status = held["ActiveState"] " (" held["SubState"] ")" }
        age = now - held["ActiveEnterTimestampMonotonic"] / 1000000
        seen[name] = 1
        id = name
        sub(/[.]service$/, "", name)
        print "unit:" id "|" name "|" state "|" status (state == "running" && now > 0 && age > -60 && age < steady ? "|new" : "")
      }
      split("", held)
    }
    BEGIN {
      if ((getline line < "/proc/self/stat") > 0) {
        sub(/^.*[)] /, "", line)
        split(line, part, " ")
        now = part[20] / 100
      }
    }
    /^$/ { out(); next }
    { at = index($0, "="); held[substr($0, 1, at - 1)] = substr($0, at + 1) }
    END { out() }'
}

apart() {
  listed | HERE=$APP ALSO=$ALIAS CHOSEN=$(conf members) awk "$MEMBER"'member() && !here() && $9 == "" { print $1 }' | sort
}

uses_docker() {
  if [ -s "${FLAT:-}" ] && [ "$(count "$FLAT" images)" -gt 0 ]; then return 0; fi
  case " $(conf members) " in *' project:'* | *' stack:'* | *' container:'*) return 0 ;; esac
  [ "$(conf docker)" = yes ] || composes
}

composes() {
  has_compose "$APP" || [ -n "$(folder_projects)" ] || grep -Eq '^[ 	]*(export[ 	]+)?COMPOSE_FILE=' "$APP/.env" 2>/dev/null
}

docker_answers() {
  ! uses_docker || docker info >/dev/null 2>&1
}

services_json() {
  containers | awk -F '|' '
    function clean(v) { gsub(/[^A-Za-z0-9._ -]/, "", v); return substr(v, 1, 80) }
    NF >= 4 {
      health = "none"; code = "null"
      if ($4 ~ /\(healthy\)/) health = "healthy"
      else if ($4 ~ /\(unhealthy\)/) health = "unhealthy"
      else if ($4 ~ /health: starting/) health = "starting"
      if (match($4, /Exited \([0-9]+\)/)) code = substr($4, RSTART + 8, RLENGTH - 9)
      if (code != "null" && code + 0 > 255) code = 255
      printf "%s{\"name\":\"%s\",\"state\":\"%s\",\"health\":\"%s\",\"code\":%s}", (shown++ ? "," : ""), clean($2), clean($3), health, code
    }'
}

free_mb() {
  spot=$APP
  best=$(df -Pk "$spot" 2>/dev/null | awk 'NR == 2 { print int($4 / 1024) }')
  root=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)
  if [ -n "$root" ] && [ -d "$root" ]; then
    other=$(df -Pk "$root" 2>/dev/null | awk 'NR == 2 { print int($4 / 1024) }')
    if [ -n "$other" ] && [ "$other" -lt "${best:-$other}" ]; then best=$other; fi
  fi
  printf '%s' "${best:-}"
}

can_go_back() {
  previous=$(conf previous)
  [ -n "$previous" ] && [ "$(conf change)" != upgrade ] && [ -d "$STATE/backup/$previous" ] && [ "$(conf reversible)" = yes ]
}

report_json() {
  name=$(awk -F '=' '$1 == "PRETTY_NAME" { print $2; exit }' /etc/os-release 2>/dev/null)
  [ -n "$name" ] || name=$(uname -sr)
  memory=$(awk '$1 == "MemTotal:" { print int($2 / 1024); exit }' /proc/meminfo 2>/dev/null)
  previous=''
  if can_go_back; then previous=$(conf previous); fi
  managed=false
  if [ "$(conf managed)" = yes ]; then managed=true; fi
  replies=null
  url=$(conf health_url)
  if [ -n "$url" ]; then
    replies=false
    if answers "$url" || { sleep 3; answers "$url"; }; then replies=true; fi
  fi
  free=$(free_mb)
  printf '"tool":"%s","file":%s,"folder":"%s","version":%s,"previous":%s,"machine":"%s","licence":%s,"managed":%s,"os":"%s","arch":"%s","docker":"%s","compose":"%s","diskFreeMb":%s,"memoryMb":%s,"answers":%s,"services":[%s]' \
    "$TOOL_VERSION" "$(quoted "$(conf tool)")" "$(plain "$APP" 300)" "$(quoted "$(conf version)")" "$(quoted "$previous")" "$(machine)" "$(quoted "$(licence_serial)")" "$managed" \
    "$(plain "$name")" "$(plain "$(uname -m)" 40)" "$(plain "$(docker version -f '{{.Server.Version}}' 2>/dev/null)" 40)" "$(plain "$(docker compose version --short 2>/dev/null)" 40)" \
    "${free:-null}" "${memory:-null}" "$replies" "$(services_json)"
}

address_ok() {
  case $1 in
    https://*) return 0 ;;
    http://localhost | http://localhost[:/]* | http://127.0.0.1 | http://127.0.0.1[:/]*) return 0 ;;
    *) return 1 ;;
  esac
}

in_turkish() {
  case $1 in
    401/code) REASON='Bağlantı kodu yanlış, daha önce kullanılmış ya da süresi dolmuş. Sağlayıcınızdan yeni bir kod isteyin.' ;;
    401/*) REASON='Bu sunucunun bağlantısı artık geçerli değil. Sağlayıcınızdan yeni bir kod isteyip yeniden bağlayın.' ;;
    5*) REASON="Sağlayıcınız şu an yanıt veremiyor (HTTP ${1%%/*}). Daha sonra yeniden deneyin." ;;
  esac
}

call() {
  method=$1
  path=$2
  body=${3:-}
  out=${4:-$TMP/reply}
  address=${ADDRESS:-$(conf address)}
  address_ok "$address" || die 'The address must start with https://.' 'Adres https:// ile başlamalı.'
  set -- -sS --max-time "${WAIT:-60}" --connect-timeout 15 -X "$method" -o "$out" -w '%{http_code}' -H 'Accept: application/json' -A "onprem-server/$TOOL_VERSION"
  case $address in https://*) set -- "$@" --proto '=https' ;; esac
  if [ -n "$body" ]; then set -- "$@" -H 'Content-Type: application/json' --data-binary "@$body"; fi
  proxy=$(conf proxy)
  if [ -n "$proxy" ]; then set -- "$@" --proxy "$proxy"; fi
  authority=$(conf ca)
  if [ -n "$authority" ]; then set -- "$@" --cacert "$authority"; fi
  secret=''
  if [ -s "$STATE/token" ] && [ "${OPEN:-no}" = no ]; then secret=$(cat "$STATE/token"); fi
  status=$({ if [ -n "$secret" ]; then printf 'header = "Authorization: Bearer %s"\n' "$secret"; fi; } | curl "$@" -K - "$address/api/onprem/$path" 2>"$TMP/curl.err") || {
    REASON=$(head -n 1 "$TMP/curl.err" 2>/dev/null)
    return 7
  }
  case $status in
    2??) return 0 ;;
    *)
      REASON="HTTP $status"
      if flatten "$out" >"$TMP/error.flat" 2>/dev/null; then
        message=$(get "$TMP/error.flat" error)
        if [ -n "$message" ]; then REASON=$(printf '%b' "$message"); fi
      fi
      if [ "$SPOKEN" = tr ]; then in_turkish "$status/$(get "$TMP/error.flat" code)"; fi
      case $status in 5?? | 429) return 7 ;; esac
      return 1
      ;;
  esac
}

connected() {
  [ -s "$STATE/token" ] && [ -n "$(conf address)" ]
}

command_of() {
  if [ -r "/proc/$1/cmdline" ]; then tr '\000' ' ' <"/proc/$1/cmdline"; else ps -o args= -p "$1" 2>/dev/null; fi
}

still_runs() {
  [ -n "$1" ] && [ "$1" != "$$" ] && kill -0 "$1" 2>/dev/null || return 1
  [ ! -s "${2:-$STATE/lock}/command" ] || [ "$(command_of "$1")" = "$(cat "${2:-$STATE/lock}/command")" ]
}

lock() {
  if ! mkdir "$STATE/lock" 2>/dev/null; then
    holder=$(cat "$STATE/lock/pid" 2>/dev/null)
    if still_runs "$holder"; then
      if [ "$QUIET" = yes ]; then exit 0; fi
      die 'Another run of this script is still working.' 'Bu betiğin başka bir çalıştırması sürüyor.'
    fi
    rm -rf "$STATE/lock"
    mkdir "$STATE/lock" 2>/dev/null || die 'The state folder cannot be locked.' 'Durum klasörü kilitlenemedi.'
  fi
  LOCKED=yes
  command_of "$$" >"$STATE/lock/command"
  printf '%s' "$$" >"$STATE/lock/pid"
}

real_path() {
  readlink -f "$1" 2>/dev/null || printf '%s/%s' "$(cd "$(dirname "$1")" 2>/dev/null && pwd -P)" "${1##*/}"
}

is_tool() {
  [ -f "$1" ] && grep -q '^TOOL_VERSION=[0-9]' "$1" 2>/dev/null && grep -q '^cmd_enroll() {$' "$1"
}

is_place() {
  case $1 in '' | [./-]* | */[./-]* | */ | licence | licence/* | *[!A-Za-z0-9._/-]*) return 1 ;; esac
}

state_in() {
  for den in "$1/$STATE_NAME" "$1"/.[a-z]*; do
    case ${den##*/} in *[!a-z0-9.-]*) continue ;; esac
    if grep -q '^installation=' "$den/config" 2>/dev/null; then return 0; fi
  done
  return 1
}

shut_state() {
  for den in "$1"/.[a-z]*onprem; do if [ -d "$den" ] && [ ! -x "$den" ]; then return 0; fi; done
  return 1
}

has_compose() {
  [ -f "$1/compose.yaml" ] || [ -f "$1/compose.yml" ] || [ -f "$1/docker-compose.yaml" ] || [ -f "$1/docker-compose.yml" ]
}

nearest() {
  near=$1
  for _ in 1 2 3 4; do
    case $near in '' | /) return 1 ;; esac
    if "$2" "$near"; then return 0; fi
    near=$(dirname "$near")
  done
  return 1
}

find_app() {
  SELF=$(real_path "$0")
  beside=$(cd "$(dirname "$0")" 2>/dev/null && pwd -L)
  if [ -n "$APP" ]; then
    [ -d "$APP" ] || die "The folder $APP does not exist." "$APP klasörü yok."
    ALIAS=$(cd "$APP" && pwd -L)
  elif nearest "$beside" state_in || nearest "${SELF%/*}" state_in || nearest "$(pwd -L)" state_in; then ALIAS=$near
  elif [ "${1:-}" = first ] && { nearest "$beside" has_compose || nearest "${SELF%/*}" has_compose || nearest "$(pwd -L)" has_compose; }; then ALIAS=$near
  elif [ "${1:-}" = first ] && [ "$(cd "$beside" && pwd -P)" != "$(pwd -P)" ]; then die "Say with --app which folder the product lives in, for example --app $beside" "Ürünün hangi klasörde olduğunu --app ile belirtin; örneğin --app $beside"
  else ALIAS=$(pwd -L); fi
  APP=$(cd "$ALIAS" && pwd -P)
  if state_in "$APP"; then STATE=$den; else STATE=$APP/$STATE_NAME; fi
  ACCESS=$STATE/access
}

open_state() {
  find_app
  if [ ! -f "$STATE/config" ]; then
    if nearest "$beside" shut_state || nearest "$APP" shut_state; then as_root; fi
    die "This folder is not set up yet. Run enroll or setup first, or name the folder with --app." 'Bu klasör henüz hazırlanmadı. Önce enroll veya setup çalıştırın ya da klasörü --app ile belirtin.'
  fi
  language=$(conf language)
  if [ "$language" = tr ]; then SPOKEN=tr; fi
  keep_alias
  keep_place
  ME=$(call_me)
}

keep_alias() {
  if [ "$ALIAS" = "$APP" ]; then
    detour=$(conf alias)
    if [ -n "$detour" ] && [ "$(cd "$detour" 2>/dev/null && pwd -P)" = "$APP" ]; then ALIAS=$detour; fi
  elif [ -w "$STATE" ] && [ "$ALIAS" != "$(conf alias)" ]; then conf_set alias "$ALIAS"; fi
}

copy_tool() {
  cp "$1" "$2.new" && chmod 755 "$2.new" && mv -f "$2.new" "$2"
}

keep_place() {
  case $SELF in "$STATE"/*) return 0 ;; esac
  [ -w "$STATE" ] && is_tool "$SELF" || return 0
  seat=$(conf tool)
  if [ -z "$seat" ] || [ ! -f "$APP/$seat" ]; then case $SELF in "$APP"/*) conf_set tool "${SELF#"$APP"/}" ;; esac; fi
  kept=$(tool_version "$STATE/tool.sh")
  if cmp -s "$SELF" "$STATE/tool.sh" || { is_version "$kept" && [ "$(compare "$TOOL_VERSION" "$kept")" = -1 ]; }; then return 0; fi
  copy_tool "$SELF" "$STATE/tool.sh" && renew_units
}

keep_tool() {
  case $SELF in
    "$APP"/*) ;;
    *)
      for seat in "$(conf tool_name)" "${SELF##*/}" onprem.sh onprem-server.sh; do
        if [ -z "$seat" ] || { [ -e "$APP/$seat" ] && ! is_tool "$APP/$seat"; }; then continue; fi
        if ! is_tool "$APP/$seat" || [ "$(compare "$TOOL_VERSION" "$(tool_version "$APP/$seat")")" != -1 ]; then (umask "$USUAL" && mkdir -p "$(dirname "$APP/$seat")") && copy_tool "$SELF" "$APP/$seat"; fi
        conf_set tool "$seat"
        break
      done
      ;;
  esac
  keep_alias
  keep_place
  ME=$(call_me)
}

cmd_place() {
  [ $# -eq 1 ] || die 'Usage: place <file>' 'Kullanım: place <dosya>'
  need awk
  SELF=$(real_path "$0")
  is_tool "$SELF" || die 'Save this script as a file first and run it from there.' 'Önce bu betiği dosya olarak kaydedin ve oradan çalıştırın.'
  case $1 in /*) aim=$1 ;; *) aim=$(pwd -L)/$1 ;; esac
  if [ -d "$aim" ]; then aim=${aim%/}/${SELF##*/}; fi
  if [ -L "$aim" ] && [ -f "$aim" ]; then aim=$(real_path "$aim"); fi
  if [ -e "$aim" ] || [ -L "$aim" ]; then
    is_tool "$aim" || die "$aim is another file. Nothing was changed." "$aim başka bir dosya. Hiçbir şey değiştirilmedi."
    kept=$(tool_version "$aim")
    if [ "$FORCE" = no ] && is_version "$kept" && [ "$(compare "$TOOL_VERSION" "$kept")" = -1 ]; then die "$aim is newer than this one: $kept. Nothing was changed." "$aim bundan daha yeni: $kept. Hiçbir şey değiştirilmedi."; fi
  fi
  if [ "$SELF" != "$(real_path "$aim")" ]; then
    { (umask "$USUAL" && mkdir -p "$(dirname "$aim")") && copy_tool "$SELF" "$aim"; } 2>/dev/null || die "$aim cannot be written. Run this with sudo." "$aim yazılamadı. Bunu sudo ile çalıştırın."
  fi
  aim=$(cd "$(dirname "$aim")" && pwd -P)/${aim##*/}
  if nearest "${aim%/*}" state_in; then
    APP=$near
    STATE=$den
    ACCESS=$STATE/access
    if [ "$(conf language)" = tr ]; then SPOKEN=tr; fi
    for file in "$APP"/*.sh "$APP/$(conf tool)"; do if [ "$file" != "$aim" ] && is_tool "$file"; then printf '%s\n' "$file"; fi; done | sort -u >"$TMP/elders"
    if [ -w "$STATE" ]; then
      conf_set tool "${aim#"$APP"/}"
      SELF=$aim
      keep_place
    fi
  fi
  say "The script is in place: $aim ($TOOL_VERSION)" "Betik yerinde: $aim ($TOOL_VERSION)"
  if [ -s "$TMP/elders" ]; then
    say 'These older copies are no longer needed and can be deleted:' 'Şu eski kopyalara artık gerek yok, silebilirsiniz:'
    while IFS= read -r file; do say "  $file"; done <"$TMP/elders"
  fi
}

call_me() {
  seat=$(conf tool)
  if [ -n "$seat" ] && [ -f "$APP/$seat" ]; then seat=$APP/$seat; else seat=$SELF; fi
  if [ "$(pwd -P)" = "$APP" ]; then seat=${seat#"$APP"/}; fi
  case $seat in *[!A-Za-z0-9._/@%+=:,-]*) seat="'$(printf '%s' "$seat" | sed "s/'/'\\\\''/g")'" ;; esac
  printf '%s' "$seat"
}

first_time() {
  told_app=$APP
  is_tool "$(real_path "$0")" || die 'Save this script as a file first and run it from there.' 'Önce bu betiği dosya olarak kaydedin ve oradan çalıştırın.'
  find_app first
  if [ -z "$told_app" ] && [ "$APP" != "$(pwd -P)" ]; then say "The folder of the product is $APP. Name another one with --app." "Ürünün klasörü $APP. Başka bir klasör için --app kullanın."; fi
}

remember() {
  flat=$1
  for field in id customer product name language; do
    text=$(printf '%b' "$(get "$flat" "installation/$field")")
    if [ "$field" = id ]; then conf_set installation "$text"; else conf_set "$field" "$text"; fi
  done
  text=$(get "$flat" installation/tool)
  if is_place "$text"; then conf_set tool_name "$text"; fi
  if [ "$(conf language)" = tr ]; then SPOKEN=tr; fi
}

cmd_enroll() {
  [ $# -eq 2 ] || die 'Usage: enroll <address> <code>' 'Kullanım: enroll <adres> <kod>'
  need curl openssl awk tar
  first_time
  choose_services
  ADDRESS=${1%/}
  address_ok "$ADDRESS" || die 'The address must start with https://.' 'Adres https:// ile başlamalı.'
  code=$(printf '%s' "$2" | tr -cd 'A-Za-z0-9')
  if [ -n "$VERSION" ]; then is_version "$VERSION" || die "$VERSION is not a version such as 1.5.0." "$VERSION, 1.5.0 gibi bir sürüm değil."; fi
  [ -d "$STATE" ] || FRESH=yes
  mkdir -p "$STATE"
  chmod 700 "$STATE"
  lock
  if [ -n "$VERSION" ]; then conf_set version "$VERSION"; fi
  if [ -n "$CHOSEN" ]; then conf_set members "$CHOSEN"; fi
  if [ -n "${HTTPS_PROXY:-${https_proxy:-}}" ]; then conf_set proxy "${HTTPS_PROXY:-${https_proxy:-}}"; fi
  if [ -n "${CURL_CA_BUNDLE:-}" ]; then conf_set ca "$CURL_CA_BUNDLE"; fi
  former=$(conf installation)
  { printf '{"code":"%s",' "$code"; if [ -n "$former" ]; then printf '"installation":"%s",' "$former"; fi; printf '"report":{'; report_json; printf '}}'; } >"$TMP/body"
  OPEN=yes
  if ! call POST enroll "$TMP/body"; then
    if [ "$FRESH" = yes ]; then rm -rf "$STATE"; LOCKED=no; fi
    die "The server could not be connected: $REASON" "Sunucu bağlanamadı: $REASON"
  fi
  OPEN=no
  flatten "$TMP/reply" >"$TMP/flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
  if [ -n "$former" ] && [ "$former" != "$(get "$TMP/flat" installation/id)" ]; then die 'This folder belongs to another installation. Nothing was changed here.' 'Bu klasör başka bir kuruluma ait. Burada hiçbir şey değiştirilmedi.'; fi
  remember "$TMP/flat"
  conf_set address "$ADDRESS"
  take_server "$TMP/flat"
  get "$TMP/flat" token >"$STATE/token"
  chmod 600 "$STATE/token"
  save_keys "$TMP/flat" licence
  keep_tool
  say "$(conf name): this server is connected as $(conf server_name)." "$(conf name): bu sunucu $(conf server_name) olarak bağlandı."
  trust_release_keys "$TMP/flat"
  take_reply "$TMP/flat"
  conf_set checked "$(now_utc)"
  { printf '{'; report_json; printf '}'; } >"$TMP/body"
  call POST check "$TMP/body" "$TMP/second" || true
  if [ -z "$(containers)" ]; then missing_services; fi
  say ''
  say "Keep it up to date by itself:   sudo sh $ME timer on" "Kendiliğinden güncel kalsın:      sudo sh $ME timer on"
  say "See what is available:          sudo sh $ME status" "Neler var, görün:                 sudo sh $ME status"
}

is_member() {
  printf '%s' "$1" | grep -Eq '^(project|stack|container|unit):[A-Za-z0-9*_][A-Za-z0-9*@:._-]{0,199}$'
}

member_of() {
  case $1 in
    project:* | stack:* | container:* | unit:*)
      ENTRY=$1
      is_member "$ENTRY"
      return
      ;;
  esac
  is_member "container:$1" || return 1
  ENTRY=$(listed | WANT=$1 awk "$MEMBER"'
    BEGIN { split("project stack container", kinds, " ") }
    { for (i = 1; i <= 3; i++) if (is(kinds[i] ":" ENVIRON["WANT"])) found[i] = 1 }
    END { for (i = 1; i <= 3; i++) if (i in found) { print kinds[i] ":" ENVIRON["WANT"]; exit } }')
  if [ -z "$ENTRY" ] && unit_there "$1"; then ENTRY=unit:$1; fi
  [ -n "$ENTRY" ]
}

unit_there() {
  command -v systemctl >/dev/null 2>&1 || return 1
  case $1 in
    *'*'*) [ -n "$(systemctl list-unit-files --no-legend -- "${1%.service}.service" 2>/dev/null)" ] ;;
    *) [ "$(systemctl show -p LoadState -- "$1" 2>/dev/null)" = LoadState=loaded ] ;;
  esac
}

choose_services() {
  CHOSEN=''
  set -f
  for word in $(printf '%s' "$SERVICES" | tr ',' ' '); do
    member_of "$word" || unknown_service "$word"
    CHOSEN="$CHOSEN${CHOSEN:+ }$ENTRY"
  done
  set +f
}

unknown_service() {
  die "$1 is not a Compose project, a stack, a container or a systemd service of this server." "$1 bu sunucuda bir Compose projesi, stack, konteyner ya da systemd servisi değil."
}

missing_services() {
  warn "Nothing of the product was found in $APP yet. If it runs from elsewhere, say what belongs to it: sudo sh $ME services" "Ürüne ait bir şey henüz $APP içinde bulunamadı. Başka yerden çalışıyorsa ona ait olanları belirtin: sudo sh $ME services"
}

cmd_services() {
  verb=${1:-}
  need openssl awk
  open_state
  case $verb in
    '') services_show ;;
    add | remove)
      shift
      [ $# -gt 0 ] || die 'Usage: services add|remove <name>' 'Kullanım: services add|remove <ad>'
      lock
      picked=$(conf members)
      for word in "$@"; do
        if [ "$verb" = add ]; then
          member_of "$word" || unknown_service "$word"
          picked="$picked $ENTRY"
        else
          rest=$(printf '%s' "$picked" | tr ' ' '\n' | WANT=$word awk '$0 != ENVIRON["WANT"] && substr($0, index($0, ":") + 1) != ENVIRON["WANT"]' | tr '\n' ' ')
          if [ "$(printf '%s' "$rest" | wc -w)" -eq "$(printf '%s' "$picked" | wc -w)" ]; then die "$word was not added by hand. What Compose runs from this folder always belongs to the product." "$word elle eklenmemiş. Bu klasörden Compose ile çalışanlar her zaman ürüne aittir."; fi
          picked=$rest
        fi
      done
      conf_set members "$(printf '%s' "$picked" | tr ' ' '\n' | awk 'NF && !seen[$0]++ { printf "%s%s", (shown++ ? " " : ""), $0 }')"
      services_show
      report_now || true
      access_keep
      ;;
    *) die 'Usage: services [add|remove <name>]' 'Kullanım: services [add|remove <ad>]' ;;
  esac
}

services_show() {
  containers >"$TMP/containers"
  if [ -s "$TMP/containers" ]; then
    say 'This belongs to the product:' 'Ürüne ait olanlar:'
    awk -F '|' '{ printf "  %-28s %s\n", $2, $4 }' "$TMP/containers"
  else say 'Nothing on this server belongs to the product yet.' 'Bu sunucuda henüz ürüne ait bir şey yok.'; fi
  picked=$(conf members)
  if [ -n "$picked" ]; then say "Added by hand: $picked" "Elle eklenenler: $picked"; fi
  listed | HERE=$APP ALSO=$ALIAS CHOSEN=$picked awk "$MEMBER"'!member() { print ($8 != "" ? "project:" $8 : $10 != "" ? "stack:" $10 : "container:" $4) }' | sort -u | head -n 30 >"$TMP/others"
  if [ -s "$TMP/others" ]; then
    say '' ''
    say 'This also runs here and is not part of it:' 'Burada çalışan ama ürüne ait olmayanlar:'
    sed 's/^/  /' "$TMP/others"
  fi
  say '' ''
  say "Add what belongs to it:   sudo sh $ME services add <name>" "Ürüne ait olanı ekleyin:  sudo sh $ME services add <ad>"
  say "  <name> is a Compose project, a stack, a container (also orders-*) or a systemd service" "  <ad>: Compose projesi, stack, konteyner (orders-* da olur) ya da systemd servisi"
}

take_server() {
  conf_set server "$(get "$1" server/id)"
  conf_set server_name "$(printf '%b' "$(get "$1" server/name)")"
  conf_set role "$(get "$1" server/role)"
  take_version "$(get "$1" server/version)"
}

take_version() {
  if [ -z "$(conf version)" ] && [ -n "$1" ] && is_version "$1" && [ -n "$(containers)" ]; then
    conf_set version "$1"
    say "Version $1 is recorded here, as your vendor entered it. Correct it with: set-version <version> --force" "Sağlayıcınızın girdiği $1 sürümü buraya kaydedildi. Düzeltmek için: set-version <sürüm> --force"
  fi
}

take_reply() {
  flat=$1
  save_keys "$flat" licence
  token=$(get "$flat" licence/token)
  if [ -n "$token" ]; then
    printf '%s' "$token" >"$TMP/new.jwt"
    if licence_open "$TMP/new.jwt"; then
      licence_put "$TMP/new.jwt"
      RENEWED=yes
      say "Licence $(get "$TMP/licence.flat" jti) is installed." "$(get "$TMP/licence.flat" jti) lisansı kuruldu."
    else
      warn 'The new licence could not be verified, so the old one stays.' 'Yeni lisans doğrulanamadı; eski lisans kalıyor.'
    fi
  fi
  forget_old_keys "$flat"
  conf_set withdrawn "$(get "$flat" withdrawn)"
  for field in version target newest blocked security deadline kind downtime fresh; do conf_set "offer_$field" "$(get "$flat" "offer/$field")"; done
  for field in version kind startsAt endsAt approved; do conf_set "planned_$field" "$(get "$flat" "planned/$field")"; done
  note_status "$(get "$flat" status)"
}

flush() {
  [ -s "$STATE/outbox" ] || return 0
  path=$(sed -n 1p "$STATE/outbox")
  sed -n 2p "$STATE/outbox" >"$TMP/late"
  call POST "$path" "$TMP/late" "$TMP/late.reply"
  result=$?
  if [ "$result" -ne 7 ]; then rm -f "$STATE/outbox"; fi
}

cmd_check() {
  need curl openssl awk
  open_state
  connected || die 'This server is not connected to the vendor. Upgrades and licences are installed from a package.' 'Bu sunucu sağlayıcıya bağlı değil. Yükseltmeler ve lisanslar paketle kurulur.'
  lock
  settle
  flush
  { printf '{'; report_json; printf '}'; } >"$TMP/body"
  call POST check "$TMP/body" || die "No answer from $(conf address): $REASON" "$(conf address) adresinden yanıt alınamadı: $REASON"
  flatten "$TMP/reply" >"$TMP/flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
  remember "$TMP/flat"
  take_server "$TMP/flat"
  take_reply "$TMP/flat"
  conf_set checked "$(now_utc)"
  access_keep
  task=$(get "$TMP/flat" task/version)
  kind=$(get "$TMP/flat" task/kind)
  if [ -n "$task" ] && [ "$(conf managed)" = yes ]; then
    YES=yes
    TASK=$(get "$TMP/flat" task/id)
    if [ "$kind" = rollback ]; then go_back "$task"; else upgrade_to "$task" || exit 1; fi
    return
  fi
  if [ "$RENEWED" = yes ]; then report_now || true; fi
  if [ "$QUIET" = no ]; then
    show_change
    show_offer
  fi
}

show_change() {
  kind=$(conf change)
  [ -n "$kind" ] || return 0
  to=$(conf change_to)
  held=$(conf version)
  if [ "$LOCKED" = no ] && still_runs "$(cat "$STATE/lock/pid" 2>/dev/null)"; then say "Now:      moving to $to" "Şu an:    $to sürümüne geçiliyor"
  elif [ "$kind" = rollback ]; then say "Going back to $to did not finish. Run rollback again." "$to sürümüne dönüş tamamlanmadı. rollback komutunu yeniden çalıştırın."
  elif [ -z "$held" ]; then say "The installation of $to did not finish. Run install again." "$to kurulumu tamamlanmadı. install komutunu yeniden çalıştırın."
  elif [ "$(conf change_undo)" = yes ]; then say "The upgrade to $to did not finish. Run upgrade again, or rollback to start $held again." "$to yükseltmesi tamamlanmadı. upgrade komutunu yeniden çalıştırın ya da $held sürümünü yeniden başlatmak için rollback kullanın."
  else say "The upgrade to $to did not finish. Run upgrade again. If $to works already, say so with: set-version $to --force" "$to yükseltmesi tamamlanmadı. upgrade komutunu yeniden çalıştırın. $to zaten çalışıyorsa şöyle belirtin: set-version $to --force"; fi
}

show_offer() {
  version=$(conf version)
  offered=$(conf offer_version)
  newest=$(conf offer_newest)
  security=$(conf offer_security)
  if [ -z "$version" ]; then
    say "The installed version is not known. Say it with: sudo sh $ME set-version 1.5.0" "Kurulu sürüm bilinmiyor. Şöyle belirtin: sudo sh $ME set-version 1.5.0"
  elif [ -n "$(conf planned_version)" ]; then show_plan
  elif [ -n "$offered" ]; then
    if [ -n "$security" ]; then say "Version $security is a security update." "$security bir güvenlik güncellemesidir."; fi
    say "Version $offered can be installed: sudo sh $ME upgrade" "$offered sürümü kurulabilir: sudo sh $ME upgrade"
    if [ -n "$(conf offer_target)" ] && [ "$(conf offer_target)" != "$offered" ]; then say "After it comes $(conf offer_target)." "Ardından $(conf offer_target) gelir."; fi
    if [ -n "$(conf offer_deadline)" ]; then say "Your vendor asks you to install it by $(conf offer_deadline)." "Sağlayıcınız $(conf offer_deadline) tarihine kadar kurmanızı istiyor."; fi
  elif [ -n "$newest" ] && [ "$(conf offer_blocked)" = licence ]; then
    say "Version $newest exists, but the licence does not cover it. Ask your vendor to renew it." "$newest sürümü var ama lisansınız kapsamıyor. Yenilemek için sağlayıcınızla görüşün."
  else say 'This is the newest version you can install.' 'Kurabileceğiniz en yeni sürümdesiniz.'; fi
}

show_plan() {
  held="$(conf planned_version), $(here_time "$(conf planned_startsAt)") - $(here_time "$(conf planned_endsAt)")"
  if [ "$(conf planned_approved)" != true ]; then say "Planned:  $held (waits for your approval)" "Planlı:   $held (onayınızı bekliyor)"
  elif [ "$(conf managed)" = yes ]; then say "Planned:  $held (starts by itself)" "Planlı:   $held (kendiliğinden başlar)"
  else say "Planned:  $held (this server does not allow it yet: allow-managed yes)" "Planlı:   $held (bu sunucu henüz izin vermiyor: allow-managed yes)"; fi
}

here_time() {
  [ -n "$1" ] || { say 'never' 'hiç'; return 0; }
  date -d "$1" '+%Y-%m-%d %H:%M' 2>/dev/null || printf '%s' "$1" | sed 's/T\([0-9][0-9]:[0-9][0-9]\).*/ \1 UTC/'
}

cmd_status() {
  need openssl awk
  open_state
  state=$(licence_state)
  say "$(conf name) · $(conf customer)"
  version=$(conf version)
  say "Version:  ${version:-not known}" "Sürüm:    ${version:-bilinmiyor}"
  show_change
  if can_go_back; then
    BACKUP=$STATE/backup/$previous
    if connected || [ -z "$(gone_images)" ]; then say "Previous: $previous (rollback is possible)" "Önceki:   $previous (geri dönülebilir)"
    else say "Previous: $previous (its images were removed; rollback needs --bundle with its package)" "Önceki:   $previous (imajları silinmiş; rollback için --bundle ile paketi gerekir)"; fi
  fi
  case $state in
    none) say 'Licence:  none installed' 'Lisans:   kurulu değil' ;;
    invalid) say 'Licence:  cannot be verified' 'Lisans:   doğrulanamıyor' ;;
    *)
      ends=$(get "$TMP/licence.flat" expires | cut -c 1-10)
      until=$(get "$TMP/licence.flat" updatesUntil | cut -c 1-10)
      say "Licence:  $(get "$TMP/licence.flat" jti)" "Lisans:   $(get "$TMP/licence.flat" jti)"
      if [ "$state" = expired ]; then say "          ended on $ends; the system keeps running, new versions need a renewal" "          $ends tarihinde bitti; sistem çalışmaya devam eder, yeni sürümler için yenileme gerekir"
      elif [ -n "$ends" ]; then say "          valid until $ends" "          $ends tarihine kadar geçerli"
      else say '          no end date' '          bitiş tarihi yok'; fi
      if [ -n "$until" ]; then say "          updates until $until" "          güncelleme hakkı: $until"; fi
      ;;
  esac
  if connected; then
    asked=$(here_time "$(conf checked)")
    say "Vendor:   $(conf address), last asked $asked" "Sağlayıcı: $(conf address), son kontrol $asked"
    if [ "$(conf withdrawn)" = true ]; then say '          your vendor withdrew the licence; the system keeps running, new versions do not come' '          sağlayıcınız lisansı geri çekti; sistem çalışmaya devam eder, yeni sürüm gelmez'; fi
    if [ "$(conf managed)" = yes ]; then say '          may start upgrades you approved' '          onayladığınız yükseltmeleri başlatabilir'; fi
    show_offer
  else say 'Vendor:   not connected; licences and upgrades come as files' 'Sağlayıcı: bağlı değil; lisans ve yükseltmeler dosya olarak gelir'; fi
  if [ -s "$ACCESS/link.json" ]; then say "Access:   open for your vendor; see: sudo sh $ME access" "Erişim:   sağlayıcınıza açık; görmek için: sudo sh $ME access"; fi
  containers | awk -F '|' 'NF >= 4 { printf "  %-28s %s\n", $2, $4 }'
  url=$(conf health_url)
  if [ -n "$url" ]; then
    if answers "$url"; then word=$(say 'answers' 'yanıt veriyor'); else word=$(say 'does not answer' 'yanıt vermiyor'); fi
    printf '  %-28s %s\n' "$url" "$word"
  fi
}

cmd_licence() {
  need openssl awk
  open_state
  case ${1:-show} in
    install)
      [ -f "${2:-}" ] || die 'Name the licence file: licence install licence.jwt' 'Lisans dosyasını belirtin: licence install licence.jwt'
      licence_put "$2"
      note_status
      say "Licence $(licence_serial) is installed. Nothing needs to restart." "$(licence_serial) lisansı kuruldu. Hiçbir şeyi yeniden başlatmanız gerekmez."
      report_now || true
      ;;
    show)
      state=$(licence_state)
      case $state in
        none) die 'No licence is installed.' 'Kurulu lisans yok.' ;;
        invalid) die 'The installed licence cannot be verified.' 'Kurulu lisans doğrulanamıyor.' ;;
      esac
      for field in jti customer plan contract starts expires updatesUntil servers; do
        shown=$(get "$TMP/licence.flat" "$field")
        [ -n "$shown" ] && printf '%-14s %b\n' "$field" "$shown"
      done
      awk -F '\t' 'index($1, "limits/") == 1 { printf "%-14s %s\n", substr($1, 8), $2 } $1 ~ /^features\/[0-9]+$/ { printf "%-14s %s\n", "feature", $2 }' "$TMP/licence.flat"
      ;;
    *) die 'Usage: licence install <file> | licence show' 'Kullanım: licence install <dosya> | licence show' ;;
  esac
}

release_open() {
  folder=$1
  [ -s "$folder/release.json" ] && [ -s "$folder/release.json.sig" ] || die 'The release files are missing.' 'Sürüm dosyaları eksik.'
  unbase64 <"$folder/release.json.sig" >"$TMP/release.sig" || die 'The signature cannot be read.' 'İmza okunamadı.'
  SIGNER=''
  for file in "$STATE"/keys/release/*.pem; do
    [ -f "$file" ] || continue
    if openssl dgst -sha256 -verify "$file" -signature "$TMP/release.sig" "$folder/release.json" >/dev/null 2>&1; then SIGNER=$file; break; fi
  done
  [ -n "$SIGNER" ] || return 1
  FLAT=$folder/release.flat
  flatten "$folder/release.json" >"$FLAT" || return 1
  [ "$(get "$FLAT" format)" = 1 ] || die 'This release needs a newer version of this script.' 'Bu sürüm, betiğin daha yeni halini gerektiriyor.'
  [ "$(get "$FLAT" product)" = "$(conf product)" ] || die 'This release belongs to another product.' 'Bu sürüm başka bir ürüne ait.'
  is_version "$(get "$FLAT" version)" || return 1
}

tell() {
  [ -n "$RUN" ] || return 0
  said="{\"state\":\"$1\""
  if [ -n "${2:-}" ]; then said="$said,\"step\":\"$(plain "$2" 80)\",\"stepState\":\"$3\",\"seconds\":${4:-0}"; fi
  if [ -n "${5:-}" ]; then said="$said,\"code\":$5"; fi
  if [ -n "${6:-}" ]; then said="$said,\"reason\":\"$6\""; fi
  said="$said}"
  printf '%s' "$said" >"$TMP/progress"
  WAIT=20
  call POST "runs/$RUN" "$TMP/progress" "$TMP/progress.reply"
  sent=$?
  WAIT=60
  if [ "$1" != running ] && [ "$sent" -eq 7 ]; then printf 'runs/%s\n%s\n' "$RUN" "$said" >"$STATE/outbox"; fi
  return 0
}

names_role() {
  awk -F '\t' -v list="$1/roles/" -v role="$2" 'index($1, list) == 1 && $1 != list "#" && $2 == role { found = 1 } END { exit !found }' "$FLAT"
}

has_role() {
  [ "$(count "$FLAT" "$1/roles")" -gt 0 ] || return 0
  names_role "$1" "$(conf role)"
}

goes_first() {
  [ -s "$TMP/before" ] || return 0
  [ "$(count "$FLAT" "$1/roles")" -gt 0 ] || return 1
  while IFS= read -r earlier; do
    if names_role "$1" "${earlier#=}"; then return 1; fi
  done <"$TMP/before"
  return 0
}

registry_login() {
  LOGIN=''
  REASON=''
  if ! connected; then return 0; fi
  printf '{}' >"$TMP/empty"
  call POST registry "$TMP/empty" "$TMP/login" || return 1
  flatten "$TMP/login" >"$TMP/login.flat" || return 1
  host=$(get "$TMP/login.flat" login/host)
  [ -n "$host" ] || return 0
  mkdir -p "$TMP/docker"
  LOGIN=$TMP/docker
  printf '%b' "$(get "$TMP/login.flat" login/password)" | on_engine --config "$LOGIN" login -u "$(get "$TMP/login.flat" login/username)" --password-stdin "$host" >"$TMP/login.out" 2>&1
  result=$?
  if [ "$result" -ne 0 ]; then cat "$TMP/login.out" >>"$LOG"; fi
  rm -f "$TMP/login" "$TMP/login.flat"
  return "$result"
}

on_engine() {
  engine=${DOCKER_HOST:-$(docker context inspect -f '{{.Endpoints.docker.Host}}' 2>/dev/null)}
  if [ -n "$engine" ]; then DOCKER_HOST=$engine docker "$@"; else docker "$@"; fi
}

image_id() {
  docker image inspect -f '{{.Id}}' "$1" 2>/dev/null
}

keep_image() {
  if [ -f "$BACKUP/images" ] && awk -v ref="$1" '$1 == ref { found = 1 } END { exit !found }' "$BACKUP/images"; then return 0; fi
  held=${2:-$(image_id "$1")}
  if [ -n "$held" ]; then printf '%s %s\n' "$1" "$held" >>"$BACKUP/images"; fi
}

keep_running() {
  for id in $(containers | awk -F '|' '$3 == "running" && $1 !~ /^unit:/ { print $1 }'); do
    docker inspect -f '{{.Config.Image}} {{.Image}}' "$id" 2>/dev/null
  done >"$TMP/running"
  while read -r ref held; do
    if [ -n "$held" ]; then keep_image "$ref" "$held"; fi
  done <"$TMP/running"
}

gone_images() {
  docker_here && docker info >/dev/null 2>&1 </dev/null || return 0
  : >"$TMP/known"
  if [ -f "$BACKUP/images" ]; then
    while read -r ref held; do
      printf '%s\n' "$ref" >>"$TMP/known"
      if [ -z "$(image_id "$held" </dev/null)" ]; then printf '%s\n' "$ref"; fi
    done <"$BACKUP/images"
  fi
  listed=$STATE/releases/${BACKUP##*/}/release.flat
  [ -s "$listed" ] || return 0
  (needed_images "$listed") >"$TMP/needed"
  while IFS= read -r ref; do
    if ! grep -qxF -- "$ref" "$TMP/known" && [ -z "$(image_id "$ref" </dev/null)" ]; then printf '%s\n' "$ref"; fi
  done <"$TMP/needed"
}

needed_images() {
  FLAT=$1
  total=$(count "$FLAT" images)
  at=0
  while [ "$at" -lt "$total" ]; do
    spot=images/$at
    at=$((at + 1))
    has_role "$spot" || continue
    tag=$(get "$FLAT" "$spot/tag")
    if [ -n "$tag" ]; then printf '%s:%s\n' "$(get "$FLAT" "$spot/ref")" "$tag"; else printf '%s@%s\n' "$(get "$FLAT" "$spot/ref")" "$(get "$FLAT" "$spot/digest")"; fi
  done
}

pull_images() {
  total=$(count "$FLAT" images)
  [ "$total" -gt 0 ] || return 0
  registry_login || { warn "The image registry refused the login.${REASON:+ $REASON}" "İmaj deposu girişi reddetti.${REASON:+ $REASON}"; return 1; }
  at=0
  while [ "$at" -lt "$total" ]; do
    spot=images/$at
    at=$((at + 1))
    has_role "$spot" || continue
    ref=$(get "$FLAT" "$spot/ref")
    digest=$(get "$FLAT" "$spot/digest")
    tag=$(get "$FLAT" "$spot/tag")
    say "  $(get "$FLAT" "$spot/name")"
    if [ -n "$LOGIN" ]; then on_engine --config "$LOGIN" pull -q "$ref@$digest" >>"$LOG" 2>&1; else docker pull -q "$ref@$digest" >>"$LOG" 2>&1; fi || return 1
    if [ -n "$tag" ]; then
      keep_image "$ref:$tag"
      docker tag "$ref@$digest" "$ref:$tag" >>"$LOG" 2>&1 || return 1
    fi
  done
}

expected_ids() {
  folder=$1
  digest=$2
  name=$3
  printf '%s\n' "$digest"
  [ -s "$folder/images/$name.json" ] || return 0
  [ "sha256:$(sha256 "$folder/images/$name.json")" = "$digest" ] || return 1
  flatten "$folder/images/$name.json" >"$TMP/image.flat" || return 1
  get "$TMP/image.flat" config/digest
  if [ "$(count "$TMP/image.flat" manifests)" -gt 0 ] && [ -s "$folder/images/$name.platform.json" ]; then
    inner="sha256:$(sha256 "$folder/images/$name.platform.json")"
    awk -F '\t' -v d="$inner" '$1 ~ /^manifests\/[0-9]+\/digest$/ && $2 == d { found = 1 } END { exit !found }' "$TMP/image.flat" || return 1
    printf '%s\n' "$inner"
    flatten "$folder/images/$name.platform.json" >"$TMP/platform.flat" || return 1
    get "$TMP/platform.flat" config/digest
  fi
}

load_images() {
  folder=$1
  total=$(count "$FLAT" images)
  [ "$total" -gt 0 ] || return 0
  at=0
  while [ "$at" -lt "$total" ]; do
    spot=images/$at
    at=$((at + 1))
    has_role "$spot" || continue
    keep_image "$(get "$FLAT" "$spot/ref"):$(get "$FLAT" "$spot/tag")"
  done
  docker load -i "$folder/images.tar" >>"$LOG" 2>&1 || return 1
  at=0
  while [ "$at" -lt "$total" ]; do
    spot=images/$at
    at=$((at + 1))
    has_role "$spot" || continue
    ref=$(get "$FLAT" "$spot/ref"):$(get "$FLAT" "$spot/tag")
    expected_ids "$folder" "$(get "$FLAT" "$spot/digest")" "$(get "$FLAT" "$spot/name")" >"$TMP/ids" || return 1
    held=$(image_id "$ref")
    if [ -z "$held" ] || ! grep -qx "$held" "$TMP/ids"; then
      warn "The image $ref in the package is not the signed one." "Paketteki $ref imajı imzalanan imaj değil."
      return 1
    fi
    say "  $(get "$FLAT" "$spot/name")"
  done
}

restore_images() {
  [ -f "$BACKUP/images" ] || return 0
  while read -r ref held; do
    case $ref in *@* | sha256:*) continue ;; esac
    docker tag "$held" "$ref" >>"$LOG" 2>&1 </dev/null || true
  done <"$BACKUP/images"
}

unpack_bundle() {
  folder=$1
  rm -rf "$folder/files"
  mkdir -p "$folder/files"
  wanted=$(get "$FLAT" bundle/sha256)
  [ -n "$wanted" ] || return 0
  [ "$(sha256 "$folder/bundle.tar.gz")" = "$wanted" ] || return 1
  tar -tzf "$folder/bundle.tar.gz" >"$TMP/list" 2>/dev/null || return 1
  if grep -Eq '(^/|(^|/)\.\.(/|$))' "$TMP/list"; then return 1; fi
  if sed 's#^\./##' "$TMP/list" | grep -Eq "^(\\.env\$|licence(/|\$)|\\${STATE##*/}(/|\$))"; then return 1; fi
  tar -xzf "$folder/bundle.tar.gz" -C "$folder/files" 2>/dev/null || return 1
  [ -z "$(find "$folder/files" ! -type f ! -type d | head -n 1)" ]
}

set_env() {
  if [ "$ENV_SET" = yes ]; then return 0; fi
  ENV_SET=yes
  awk -F '\t' 'index($1, "env/") == 1 { print substr($1, 5) "=" $2 }' "$FLAT" >"$TMP/env"
  [ -s "$TMP/env" ] || return 0
  touch "$APP/.env"
  awk -v more="$TMP/env" '
    BEGIN { while ((getline line < more) > 0) { at = index(line, "="); key = substr(line, 1, at - 1); fresh[key] = line; order[++size] = key } }
    { at = index($0, "="); key = at ? substr($0, 1, at - 1) : ""; sub(/^export[ \t]+/, "", key); if (key != "" && key in fresh) { if (!(key in done)) print fresh[key]; done[key] = 1; next } print }
    END { for (i = 1; i <= size; i++) if (!(order[i] in done)) print fresh[order[i]] }
  ' "$APP/.env" >"$TMP/env.new" && cat "$TMP/env.new" >"$APP/.env"
}

executable() {
  case $(ls -ld "$1" 2>/dev/null) in -??[xs]*) return 0 ;; esac
  return 1
}

tool_version() {
  sed -n 's/^TOOL_VERSION=//p' "$1" 2>/dev/null | head -n 1 | tr -d "\"'"
}

take_tool() {
  theirs=$(tool_version "$1")
  is_version "$theirs" || return 0
  for seat in "$STATE/tool.sh" "$APP/$(conf tool)" "$APP/$2"; do
    if [ "$seat" != "$APP/$2" ] && [ ! -f "$seat" ]; then continue; fi
    kept=$(tool_version "$seat")
    if is_version "$kept" && [ "$(compare "$theirs" "$kept")" != 1 ]; then continue; fi
    (umask "$USUAL" && mkdir -p "$(dirname "$seat")") && copy_tool "$1" "$seat" || return 1
  done
}

put_files() {
  origin=$1
  [ -d "$origin" ] || return 1
  (cd "$origin" && find . -type f) | sed 's#^\./##' >"$TMP/files"
  (cd "$origin" && find . -type f -exec grep -l '^TOOL_VERSION=[0-9]' {} +) | sed 's#^\./##' >"$TMP/tools"
  touch "$BACKUP/added"
  while IFS= read -r file; do
    if grep -qxF -- "$file" "$TMP/tools" && is_tool "$origin/$file" && { [ ! -e "$APP/$file" ] || is_tool "$APP/$file"; }; then
      take_tool "$origin/$file" "$file" || return 1
      continue
    fi
    if grep -qxF -- "$file" "$BACKUP/added"; then :
    elif [ -e "$APP/$file" ]; then
      mkdir -p "$BACKUP/files/$(dirname "$file")"
      [ -e "$BACKUP/files/$file" ] || cp -p "$APP/$file" "$BACKUP/files/$file" || return 1
    else printf '%s\n' "$file" >>"$BACKUP/added"; fi
    (umask "$USUAL" && mkdir -p "$APP/$(dirname "$file")") || return 1
    cp "$origin/$file" "$APP/$file" || return 1
    if executable "$origin/$file"; then chmod 755 "$APP/$file"; else chmod 644 "$APP/$file"; fi
  done <"$TMP/files"
  set_env
}

stop_all() {
  if listed | HERE=$APP ALSO=$ALIAS CHOSEN=$(conf members) awk "$MEMBER"'member() && $9 != "" { found = 1 } END { exit !found }'; then
    printf '%s\n' 'A Swarm starts the services of a stack again by itself, so they are not stopped this way. Let the release do it with its own script.' >&2
    return 1
  fi
  containers | awk -F '|' '$3 == "running" || $3 == "restarting" { print $1 }' >"$TMP/stopping"
  apart >"$TMP/apart"
  awk -v list="$TMP/apart" 'BEGIN { while ((getline id < list) > 0) apart[id] = 1 } /^unit:/ || ($1 in apart)' "$TMP/stopping" >>"$STATE/stopped"
  running=$(sed -n 's/^unit://p' "$TMP/stopping")
  # shellcheck disable=SC2086
  if [ -n "$running" ]; then systemctl stop -- $running || return 1; fi
  running=$(grep -v '^unit:' "$TMP/stopping")
  # shellcheck disable=SC2086
  if [ -n "$running" ]; then docker stop $running; fi
}

starter_of() {
  [ "$1" != - ] || return 1
  handed=''
  if [ "$(conf change)" = upgrade ]; then handed=$(conf change_former); fi
  handed=${handed:-$(conf former_start)}
  for starter in "$1" "$handed"; do
    if [ -n "$starter" ] && [ -f "$APP/$starter" ]; then
      printf '%s\n' "$APP/$starter"
      return 0
    fi
  done
  for nest in "$STATE/releases/${FROM:--}" "$STATE/releases/$TO" "$STATE"/releases/*; do
    if [ -n "$handed" ] && [ -f "$nest/files/$handed" ]; then
      printf '%s\n' "$nest/files/$handed"
      return 0
    fi
  done
  return 1
}

by_compose() {
  if in_swarm; then
    [ -n "$(folder_projects)" ]
    return
  fi
  composes || has_compose "${1:-$APP}" || { [ -z "$(conf members)" ] && docker_here; }
}

units_to_start() {
  { units | awk -F '|' '$4 != "Exited (0)" { print substr($1, 6) }'; sed -n 's/^unit://p' "$STATE/stopped" 2>/dev/null; } | sort -u
}

nothing_starts() {
  if [ -n "$(get "$FLAT" start)" ] || by_compose "$FILES" || [ -n "$(units_to_start)" ]; then return 1; fi
  if grep -q '^env/COMPOSE_FILE	' "$FLAT"; then return 1; fi
  case " $(conf members) " in *' unit:'*) if grep -Eq '^steps/[0-9]+/run	' "$FLAT"; then return 1; fi ;; esac
  total=$(count "$FLAT" steps)
  [ "$total" -gt 0 ] || return 0
  at=0
  while [ "$at" -lt "$total" ]; do
    if [ "$(get "$FLAT" "steps/$at/do")" = up ] && has_role "steps/$at"; then return 0; fi
    at=$((at + 1))
  done
  return 1
}

can_return() {
  case $(conf start) in '' | -) ;; *) return 0 ;; esac
  [ -n "$(conf former_start)" ] || [ -f "$BACKUP/files/$STARTER" ] || by_compose || [ -n "$(units_to_start)" ]
}

as_it_was() {
  [ "$(conf change)" = upgrade ] || return 1
  [ "$(conf change_past)" = no ] || { [ -s "$BACKUP/apart" ] && apart | cmp -s - "$BACKUP/apart"; }
}

in_swarm() {
  case " $(conf members) " in *' stack:'*) return 0 ;; *) return 1 ;; esac
}

rollouts() {
  for stack in $(conf members | tr ' ' '\n' | sed -n 's/^stack://p'); do docker service ls -q --filter "label=com.docker.stack.namespace=$stack"; done >"$TMP/services" 2>/dev/null </dev/null
  [ -s "$TMP/services" ] || return 0
  # shellcheck disable=SC2046
  docker service inspect -f '{{if .UpdateStatus}}{{.Spec.Name}}|{{.UpdateStatus.State}}|{{.UpdateStatus.StartedAt}}{{end}}' $(cat "$TMP/services") 2>/dev/null </dev/null | grep '|'
}

rolling() {
  in_swarm || return 0
  rollouts | awk -F '|' -v list="$TMP/rollouts" '
    BEGIN { while ((held = getline line < list) > 0) old[line] = 1 }
    $2 == "updating" || $2 == "rollback_started" { print "service:" $1 "|" $1 "|" $2 ", health: starting"; next }
    held == 0 && !($0 in old) && $2 ~ /^(paused|rollback_)/ { print "service:" $1 "|" $1 "|" $2 }'
}

wait_for_swarm() {
  ends=$(($(date +%s) + STEADY))
  until rollouts | awk -v list="$TMP/rollouts" 'BEGIN { while ((getline line < list) > 0) old[line] = 1 } !($0 in old) { found = 1 } END { exit !found }' || [ "$(date +%s)" -ge "$ends" ]; do sleep 1; done
}

start_all() {
  if in_swarm; then rollouts >"$TMP/rollouts"; fi
  program=$(starter_of "$1")
  if [ -n "$program" ]; then (cd "$APP" && run_script "$program" "${2:-}") || return
  else
    running=$(units_to_start)
    if by_compose; then (cd "$APP" && docker compose up -d) || return 1
    elif [ -z "$running" ] && ! { [ "${2:-}" = back ] && as_it_was; }; then
      lacking='Name its start script in the release ("start").'
      if [ "${2:-}" = back ] || [ "$(conf change)" = rollback ]; then lacking='Name the start script of the former version in the release ("formerStart").'; fi
      printf '%s\n' "Docker Compose does not start this product here. $lacking" >&2
      return 1
    fi
    # shellcheck disable=SC2086
    if [ -n "$running" ]; then systemctl daemon-reload && systemctl restart -- $running || return 1; fi
  fi
  if in_swarm; then wait_for_swarm; fi
  start_rest
}

start_rest() {
  [ -s "$STATE/stopped" ] || return 0
  containers | awk -F '|' -v list="$STATE/stopped" '
    BEGIN { while ((getline id < list) > 0) held[id] = 1 }
    ($1 in held) && $3 != "running" && $3 != "restarting" { row[++size] = $1 }
    END { for (i = size; i > 0; i--) print row[i] }' >"$TMP/rest"
  waiting=$(sed -n 's/^unit://p' "$TMP/rest")
  # shellcheck disable=SC2086
  if [ -n "$waiting" ]; then systemctl start -- $waiting || return 1; fi
  waiting=$(grep -v '^unit:' "$TMP/rest")
  # shellcheck disable=SC2086
  if [ -n "$waiting" ]; then docker start $waiting || return 1; fi
  rm -f "$STATE/stopped"
}

hand_over() {
  RELEASE_APP=$APP RELEASE_FROM=$1 RELEASE_TO=$2 RELEASE_ROLE=$(conf role) RELEASE_BUNDLE=${3:-} RELEASE_BACKUP=${4:-}
  export RELEASE_APP RELEASE_FROM RELEASE_TO RELEASE_ROLE RELEASE_BUNDLE RELEASE_BACKUP
  case ${STATE##*/} in .[a-z]*-onprem) elder=$(printf '%s' "${STATE##*/.}" | sed 's/-onprem$//' | tr 'a-z.-' 'A-Z__') ;; *) return 0 ;; esac
  for word in APP FROM TO ROLE BUNDLE BACKUP; do eval "${elder}_$word=\$RELEASE_$word && export ${elder}_$word"; done
}

run_script() {
  if [ "${2:-}" = back ]; then hand_over "$TO" "$FROM" '' "${BACKUP:-}"; else hand_over "$FROM" "$TO" "${FILES:-}" "${BACKUP:-}"; fi
  umask "$USUAL"
  if executable "$1"; then "$1"; else sh "$1"; fi
}

troubled() {
  awk -F '|' -v list="$STATE/stopped" '
    BEGIN { while ((getline id < list) > 0) held[id] = 1 }
    NF >= 4 && ($4 ~ /\(unhealthy\)/ || $4 ~ /health: starting/ || $3 == "restarting" || $3 == "dead" || $3 == "created" || ($3 == "exited" && ($4 !~ /Exited \(0\)/ || $1 in held))) { print $1 "|" $2 "|" $4 }'
}

unsteady() {
  awk -F '|' '$3 == "running" && ($5 == "new" || $4 ~ /^Up (Less than a second|[1-9] seconds?)$/) { print $1 "|" $2 "|" $4 }'
}

not_in() {
  awk -F '|' -v list="${1:-/dev/null}" 'BEGIN { while ((getline name < list) > 0) known[name] = 1 } !($2 in known)'
}

look_for_ill() {
  containers >"$TMP/containers"
  { troubled <"$TMP/containers"; rolling; } | not_in "${1:-}" >"$TMP/ill"
}

ill_names() {
  awk -F '|' -v but="${1:-^$}" '$3 !~ but { print $2 }' "$TMP/ill" | sort -u | awk 'NR > 1 { printf ", " } { printf "%s", $0 }'
}

answers() {
  [ -z "$1" ] || curl -fsS -o /dev/null --max-time 10 "$1" 2>/dev/null
}

healthy() {
  seconds=$1
  url=$2
  patience=${3:-$1}
  ill=''
  alone=no
  if ! uses_docker; then alone=yes; fi
  end=$(($(date +%s) + seconds))
  while :; do
    look_for_ill "${4:-}"
    last=$end
    if { [ -s "$TMP/containers" ] || [ "$alone" = yes ]; } && [ ! -s "$TMP/ill" ] && answers "$url"; then
      unsteady <"$TMP/containers" | not_in "${4:-}" >"$TMP/ill"
      [ -s "$TMP/ill" ] || return 0
      last=$((end + STEADY))
    elif [ -z "$ill" ] && grep -Evq 'health: starting|Created' "$TMP/ill"; then ill=$(date +%s); fi
    now=$(date +%s)
    if [ "$STOPPED" = yes ] || [ "$now" -ge "$last" ] || { [ -n "$ill" ] && [ $((now - ill)) -ge "$patience" ]; }; then return 1; fi
    sleep 3
  done
}

step_title() {
  spoken=$(printf '%b' "$(get "$FLAT" "$1/names/$SPOKEN")")
  if [ -z "$spoken" ] && [ "$SPOKEN" = tr ]; then
    case $2 in
      'Update the files') spoken='Dosyalar güncelleniyor' ;;
      'Start the new version') spoken='Yeni sürüm başlatılıyor' ;;
    esac
  fi
  printf '%s' "${spoken:-$2}"
}

report_now() {
  connected || return 1
  { printf '{'; report_json; printf '}'; } >"$TMP/body"
  call POST check "$TMP/body" && flatten "$TMP/reply" >"$TMP/flat" || return 1
  take_reply "$TMP/flat"
}

keep_evidence() {
  containers >"$TMP/containers"
  { troubled <"$TMP/containers"; rolling; } >"$TMP/troubled"
  if [ ! -s "$TMP/troubled" ]; then unsteady <"$TMP/containers" >"$TMP/troubled"; fi
  while IFS='|' read -r id name status; do
    warn "  $name: $status"
    {
      printf '\n== %s: %s\n' "$name" "$status"
      case $id in
        unit:*) journalctl -u "${id#unit:}" -n 40 --no-pager -o short-iso ;;
        service:*) docker service ps --no-trunc --format '{{.Name}}: {{.CurrentState}} {{.Error}}' "${id#service:}" | head -n 10 ;;
        *)
          docker logs --tail 40 "$id"
          docker inspect -f '{{if .State.Health}}{{range .State.Health.Log}}{{.Output}}{{end}}{{end}}' "$id" | tail -n 5
          ;;
      esac
    } >>"$LOG" 2>&1 </dev/null
  done <"$TMP/troubled"
  if [ ! -s "$TMP/troubled" ] && [ -n "${1:-}" ]; then
    warn "  $1"
    { printf '\n== %s\n' "$1"; curl -fsS -o /dev/null --max-time 10 "$1"; } >>"$LOG" 2>&1 </dev/null
  fi
}

confirm() {
  if [ "$YES" = yes ]; then return 0; fi
  [ -t 0 ] || die 'Confirm with --yes when there is no terminal.' 'Terminal yoksa --yes ile onaylayın.'
  if [ "$SPOKEN" = tr ]; then printf '%s [e/H] ' "$2"; else printf '%s [y/N] ' "$1"; fi
  read -r answer || answer=''
  case $answer in y | Y | yes | e | E | evet) return 0 ;; *) die 'Nothing was changed.' 'Hiçbir şey değiştirilmedi.' ;; esac
}

refuse() {
  tell failed '' '' '' '' "$1"
  shift
  die "$@"
}

fetch_release() {
  want=$1
  folder=$STATE/releases/$want
  mkdir -p "$folder"
  WAIT=600
  for file in release.json release.json.sig; do
    call GET "releases/$want/$file" '' "$folder/$file" || { WAIT=60; rm -rf "$folder"; die "Version $want cannot be downloaded: $REASON" "$want sürümü indirilemedi: $REASON"; }
  done
  if ! release_open "$folder"; then WAIT=60; rm -rf "$folder"; refuse signature 'The signature of this release is not valid. Nothing was changed.' 'Bu sürümün imzası geçerli değil. Hiçbir şey değiştirilmedi.'; fi
  if [ -n "$(get "$FLAT" bundle/sha256)" ]; then
    call GET "releases/$want/bundle.tar.gz" '' "$folder/bundle.tar.gz" || { WAIT=60; rm -rf "$folder"; die "Version $want cannot be downloaded: $REASON" "$want sürümü indirilemedi: $REASON"; }
  fi
  WAIT=60
}

open_package() {
  file=$1
  [ -f "$file" ] || die "The file $file does not exist." "$file dosyası yok."
  mkdir -p "$TMP/package"
  if tar -tf "$file" 2>/dev/null | grep -Eq '(^/|(^|/)\.\.(/|$))'; then die 'The package is not safe to open.' 'Paketi açmak güvenli değil.'; fi
  tar -xf "$file" -C "$TMP/package" 2>/dev/null || die 'The package cannot be opened.' 'Paket açılamadı.'
}

missing_script() {
  awk -F '\t' '$1 ~ /^steps\/[0-9]+\/run$/ { print $2 }' "$FLAT" >"$TMP/scripts"
  while IFS= read -r script; do
    if [ ! -f "$FILES/$script" ]; then
      printf '%s\n' "$script"
      return
    fi
  done <"$TMP/scripts"
  script=$(get "$FLAT" start)
  if [ -n "$script" ] && [ ! -f "$FILES/$script" ] && [ ! -f "$APP/$script" ]; then printf '%s\n' "$script"; fi
}

alters() {
  if [ -n "$(get "$FLAT" "$1/run")" ]; then [ "$(get "$FLAT" "$1/changes")" != false ]; else [ "$(get "$FLAT" "$1/do")" = up ]; fi
}

open_log() {
  mkdir -p "$STATE/log"
  LOG=$STATE/log/$(date -u +%Y%m%d-%H%M%S)-$1.log
  : >"$LOG"
}

hold_on() {
  trap 'STOPPED=yes' INT
  trap '' HUP
  trap : PIPE
}

upgrade_to() {
  TO=$1
  SOURCE=${2:-}
  FROM=$(conf version)
  BACKUP=''
  ENV_SET=no
  FILES=''
  RUN=$TASK
  if [ -n "$SOURCE" ]; then
    release_open "$SOURCE" || die 'The signature of this release is not valid. Nothing was changed.' 'Bu sürümün imzası geçerli değil. Hiçbir şey değiştirilmedi.'
    TO=$(get "$FLAT" version)
    rm -rf "$STATE/releases/$TO"
    mkdir -p "$STATE/releases/$TO"
    for file in release.json release.json.sig bundle.tar.gz; do [ -f "$SOURCE/$file" ] && cp "$SOURCE/$file" "$STATE/releases/$TO/$file"; done
    release_open "$STATE/releases/$TO" || die 'The release cannot be read.' 'Sürüm okunamadı.'
  else fetch_release "$TO"; fi
  folder=$STATE/releases/$TO
  open_log "$TO"

  if [ -n "$FROM" ]; then
    [ "$TO" != "$FROM" ] || refuse path "Version $TO is installed already." "$TO sürümü zaten kurulu."
    if [ "$(compare "$TO" "$FROM")" != 1 ]; then
      if can_go_back && [ "$TO" = "$previous" ]; then warn "To go back to $TO, write rollback instead of upgrade." "$TO sürümüne dönmek için upgrade yerine rollback yazın."; fi
      refuse path "Version $TO is not newer than $FROM." "$TO sürümü $FROM sürümünden yeni değil."
    fi
    least=$(get "$FLAT" from)
    if [ -n "$least" ] && [ "$(compare "$FROM" "$least")" = -1 ]; then refuse path "Version $TO can be installed from $least onwards. Install $least first." "$TO sürümü en az $least üzerine kurulabilir. Önce $least sürümünü kurun."; fi
  fi
  state=$(licence_state)
  [ "$state" = valid ] || refuse licence 'A valid licence is needed to install a version. Nothing was changed.' 'Sürüm kurmak için geçerli bir lisans gerekir. Hiçbir şey değiştirilmedi.'
  until=$(get "$TMP/licence.flat" updatesUntil)
  released=$(get "$FLAT" released)
  if [ -n "$until" ] && [ "$(digits "$released")" -gt "$(digits "$until")" ]; then refuse licence "Version $TO was released after your right to updates ended on $(printf '%s' "$until" | cut -c 1-10)." "$TO sürümü, güncelleme hakkınızın bittiği $(printf '%s' "$until" | cut -c 1-10) tarihinden sonra yayınlandı."; fi

  docker_answers || refuse docker 'Docker does not answer.' 'Docker yanıt vermiyor.'
  if uses_docker; then conf_set docker yes; fi
  if [ -n "$(get "$FLAT" health/url)" ]; then need curl; fi
  space=$(get "$FLAT" needs/diskMb)
  free=$(free_mb)
  if [ -n "$space" ] && [ -n "$free" ] && [ "$free" -lt "$space" ]; then refuse disk "The release needs $space MB of free space; there are $free MB." "Sürüm $space MB boş alan istiyor; $free MB var."; fi
  pulse=$(conf health_url)
  if [ "$FORCE" = no ] && [ -n "$FROM" ] && [ "$(conf change)" != upgrade ] && ! healthy 1 "$pulse"; then
    if [ ! -s "$TMP/ill" ] && ! answers "$pulse"; then refuse health "$pulse does not answer now, so the upgrade was not started. Fix it first, or add --force." "$pulse şu an yanıt vermiyor; yükseltme başlatılmadı. Önce düzeltin ya da --force ekleyin."; fi
    if [ "$(containers | wc -l)" -gt 0 ]; then refuse health 'The system is not healthy now, so the upgrade was not started. Fix it first, or add --force.' 'Sistem şu an sağlıklı değil; yükseltme başlatılmadı. Önce düzeltin ya da --force ekleyin.'; fi
  fi
  if ! unpack_bundle "$folder"; then refuse files 'The files of this release cannot be verified. Nothing was changed.' 'Bu sürümün dosyaları doğrulanamadı. Hiçbir şey değiştirilmedi.'; fi
  FILES=$folder/files
  script=$(missing_script)
  if [ -n "$script" ]; then refuse files "The release runs $script, which is not among its files. Nothing was changed." "Bu sürüm $script betiğini çalıştırıyor ama dosyaları arasında böyle bir betik yok. Hiçbir şey değiştirilmedi."; fi
  if nothing_starts; then refuse start "Nothing here can start $TO: the product does not run with Docker Compose from $APP, and the release names no start script (\"start\"). Nothing was changed." "Burada $TO sürümünü başlatacak bir şey yok: ürün $APP içinden Docker Compose ile çalışmıyor ve sürüm bir başlatma betiği (\"start\") belirtmiyor. Hiçbir şey değiştirilmedi."; fi

  notes=$(get "$FLAT" "notes/$SPOKEN")
  [ -n "$notes" ] || notes=$(get "$FLAT" notes/en)
  say "$(conf name): ${FROM:-–} → $TO"
  if [ -n "$notes" ] && [ "$QUIET" = no ]; then printf '\n%b\n\n' "$notes"; fi
  downtime=$(get "$FLAT" downtime)
  if [ -n "$downtime" ]; then say "Expected downtime: about $downtime minutes." "Beklenen kesinti: yaklaşık $downtime dakika."; fi
  ONEWAY=yes
  if [ "$(get "$FLAT" reversible)" = true ]; then ONEWAY=no; fi
  if [ "$ONEWAY" = yes ]; then say 'This version changes data in a way that cannot be undone by going back; its own backup is the way back.' 'Bu sürüm veriyi, önceki sürüme dönerek geri alınamayacak biçimde değiştirir; geri dönüş yolu kendi yedeğidir.'; fi
  confirm "Install version $TO now?" "$TO sürümü şimdi kurulsun mu?"

  : >"$TMP/before"
  if connected && [ -z "$SOURCE" ]; then
    printf '{"kind":"upgrade","version":"%s"}' "$TO" >"$TMP/body"
    call POST runs "$TMP/body" "$TMP/run" || die "The upgrade cannot start: $REASON" "Yükseltme başlatılamıyor: $REASON"
    flatten "$TMP/run" >"$TMP/run.flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
    if [ "$(get "$TMP/run.flat" turn)" != true ]; then
      first=$(printf '%b' "$(get "$TMP/run.flat" waitFor)")
      if [ -n "$first" ]; then say "It is the turn of $first. Upgrade that server first, then this one." "Sıra $first sunucusunda. Önce onu, sonra bunu yükseltin."
      else say 'This upgrade does not wait for this server.' 'Bu yükseltme bu sunucuyu beklemiyor.'; fi
      if [ -n "$TASK" ]; then exit 0; fi
      exit 3
    fi
    RUN=$(get "$TMP/run.flat" id)
    awk -F '\t' '$1 ~ /^before\/[0-9]+$/ { print "=" $2 }' "$TMP/run.flat" >"$TMP/before"
  elif [ -s "$STATE/servers" ]; then
    awk -F '|' -v own="$(conf server)" '$1 == own { found = 1; exit } { list = list "=" $2 "\n" } END { if (found) printf "%s", list }' "$STATE/servers" >"$TMP/before"
  fi

  hold_on
  if [ -d "$STATE/present" ]; then
    BACKUP=$STATE/present
    restore >>"$LOG" 2>&1 </dev/null || refuse disk "The files of $FROM could not be put back. Look at the log." "$FROM sürümünün dosyaları yerine konamadı. Kayda bakın."
    rm -rf "$BACKUP"
  fi
  BACKUP=$STATE/backup/${FROM:-none}
  UNDO=yes
  AGAIN=no
  SAVED=no
  if [ -f "$BACKUP/open" ]; then
    AGAIN=yes
    SAVED=$(conf change_past)
    UNDO=$(conf change_undo)
    pulse=$(conf change_url)
  else
    if [ -z "$pulse" ] && [ -n "$FROM" ]; then pulse=$(get "$FLAT" health/url); fi
    answers "$pulse" || pulse=''
    rm -rf "$BACKUP"
    mkdir -p "$BACKUP/files"
    if [ ! -f "$APP/.env" ]; then : >"$BACKUP/noenv"
    elif ! cp -p "$APP/.env" "$BACKUP/env"; then refuse disk 'The settings could not be backed up. Nothing was changed.' 'Ayarlar yedeklenemedi. Hiçbir şey değiştirilmedi.'; fi
    keep_running
    rm -f "$STATE/stopped"
    apart >"$BACKUP/apart"
    touch "$BACKUP/open"
  fi
  if [ -z "$FROM" ] || { [ "$ONEWAY" = yes ] && [ -s "$TMP/before" ]; }; then UNDO=no; fi
  STARTER=$(get "$FLAT" start)
  STARTER=${STARTER:--}
  conf_set change upgrade change_state running change_to "$TO" change_run "$RUN" change_undo "$UNDO" change_past "$SAVED" change_start "$STARTER" change_former "$(get "$FLAT" formerStart)" change_url "$pulse"

  began=$(date +%s)
  fetches=$(needed_images "$FLAT")
  if [ -n "$fetches" ]; then
    say 'Getting the images' 'İmajlar alınıyor'
    tell running 'Images' running
  fi
  if [ -n "$SOURCE" ] && [ -s "$SOURCE/images.tar" ]; then load_images "$SOURCE"; else pull_images; fi || {
    restore_images
    if [ "$AGAIN" = yes ]; then conf_set change_state unfinished
    else
      rm -f "$BACKUP/open"
      conf_set change ''
    fi
    if [ "$STOPPED" = yes ]; then refuse interrupted 'Stopped before anything was changed.' 'Hiçbir şey değiştirilmeden durduruldu.'; fi
    show_log
    if [ -n "$SOURCE" ] && [ ! -s "$SOURCE/images.tar" ]; then warn 'This package holds no images, so this server has to reach the image registry. If it cannot, use the package whose name ends in -images.tar.' 'Bu pakette imaj yok, bu yüzden sunucunun imaj deposuna erişmesi gerekir. Erişemiyorsa adı -images.tar ile biten paketi kullanın.'; fi
    if [ -z "$FROM" ]; then refuse images 'The images could not be taken. Nothing was installed.' 'İmajlar alınamadı. Hiçbir şey kurulmadı.'; fi
    refuse images 'The images could not be taken. The running version was not touched.' 'İmajlar alınamadı. Çalışan sürüme dokunulmadı.'
  }
  if [ -n "$fetches" ]; then tell running 'Images' 'done' "$(($(date +%s) - began))"; fi

  total=$(count "$FLAT" steps)
  if [ "$total" -eq 0 ]; then
    if [ -n "$(get "$FLAT" bundle/sha256)" ]; then
      printf 'steps/#\t2\nsteps/0/name\tUpdate the files\nsteps/0/do\tfiles\nsteps/1/name\tStart the new version\nsteps/1/do\tup\n' >>"$FLAT"
      sed '/^steps\/#	0$/d' "$FLAT" >"$FLAT.new" && mv "$FLAT.new" "$FLAT"
      total=2
    else
      printf 'steps/0/name\tStart the new version\nsteps/0/do\tup\n' >>"$FLAT"
      total=1
    fi
  fi
  step=0
  while [ "$step" -lt "$total" ]; do
    spot=steps/$step
    step=$((step + 1))
    title=$(printf '%b' "$(get "$FLAT" "$spot/name")")
    shown=$(step_title "$spot" "$title")
    if ! has_role "$spot" || { [ "$(get "$FLAT" "$spot/once")" = true ] && ! goes_first "$spot"; }; then continue; fi
    if [ "$STOPPED" = yes ]; then
      go_wrong step 130
      return 1
    fi
    if alters "$spot"; then
      SAVED=no
      if [ "$ONEWAY" = yes ]; then UNDO=no; fi
      conf_set change_undo "$UNDO" change_past yes
    elif [ "$SAVED" = yes ] && [ -n "$(get "$FLAT" "$spot/run")" ]; then
      say "$shown: kept from the first try" "$shown: ilk denemede alınan duruyor"
      tell running "$title" skipped
      continue
    fi
    say "$shown"
    tell running "$title" running
    began=$(date +%s)
    {
      printf '\n== %s\n' "$title"
      script=$(get "$FLAT" "$spot/run")
      if [ -n "$script" ]; then (cd "$APP" && run_script "$FILES/$script")
      else
        case $(get "$FLAT" "$spot/do") in
          files) put_files "$FILES" ;;
          stop) stop_all ;;
          up) set_env && start_all "$STARTER" ;;
          *) false ;;
        esac
      fi
    } >>"$LOG" 2>&1 </dev/null
    code=$?
    took=$(($(date +%s) - began))
    if [ "$code" -ne 0 ]; then
      tell running "$title" failed "$took" "$code"
      if [ "$STOPPED" = no ]; then warn "The step \"$shown\" failed with code $code." "\"$shown\" adımı $code koduyla başarısız oldu."; fi
      go_wrong step "$code"
      return 1
    fi
    tell running "$title" 'done' "$took"
  done
  start_rest >>"$LOG" 2>&1 </dev/null

  say 'Checking the health' 'Sağlık kontrol ediliyor'
  tell running 'Health' running
  began=$(date +%s)
  seconds=$(get "$FLAT" health/seconds)
  if ! healthy "${seconds:-180}" "$(get "$FLAT" health/url)"; then
    tell running 'Health' failed "$(($(date +%s) - began))"
    if [ "$STOPPED" = no ]; then
      warn 'The new version did not become healthy in time.' 'Yeni sürüm zamanında sağlıklı duruma gelmedi.'
      if [ ! -s "$TMP/containers" ] && { uses_docker || [ -z "$(get "$FLAT" health/url)" ]; }; then missing_services; fi
      keep_evidence "$(get "$FLAT" health/url)"
    fi
    go_wrong health 1
    return 1
  fi
  tell running 'Health' 'done' "$(($(date +%s) - began))"
  if [ ! -s "$TMP/containers" ] && [ -z "$(get "$FLAT" health/url)" ]; then warn "Nothing on this server could be looked at, so its health is not known. Say what belongs to the product: sudo sh $ME services" "Bu sunucuda bakılacak bir şey bulunamadı; sağlığı bilinmiyor. Ürüne ait olanları belirtin: sudo sh $ME services"; fi

  take_new_keys
  former=$(get "$FLAT" formerStart)
  if [ -n "$former" ]; then conf_set former_start "$former"; fi
  back=no
  if [ "$ONEWAY" = no ] && [ "$UNDO" = yes ] && can_return; then back=yes; fi
  conf_set version "$TO" previous "$FROM" previous_start "$(conf start)" start "$STARTER" previous_url "$(conf change_url)" health_url "$(get "$FLAT" health/url)" reversible "$back" offer_version '' planned_version '' change ''
  rm -f "$BACKUP/open"
  tidy
  tell 'done'
  note_status
  access_keep
  say "Version $TO is running." "$TO sürümü çalışıyor."
  if connected && [ -z "$SOURCE" ]; then
    if report_now; then
      if [ -n "$(conf offer_version)" ]; then say "The next version is $(conf offer_version). Run upgrade again to install it." "Sıradaki sürüm $(conf offer_version). Kurmak için upgrade komutunu yeniden çalıştırın."; fi
    fi
  fi
  return 0
}

take_new_keys() {
  total=$(count "$FLAT" keys)
  at=0
  while [ "$at" -lt "$total" ]; do
    spki=$(get "$FLAT" "keys/$at/spki")
    at=$((at + 1))
    write_key "$spki" "$TMP/key.pem" || continue
    kid=$(short_name "$(fingerprint "$TMP/key.pem")")
    if [ ! -s "$STATE/keys/release/$kid.pem" ]; then
      cp "$TMP/key.pem" "$STATE/keys/release/$kid.pem"
      say "This release brings a new signing key: $kid" "Bu sürüm yeni bir imza anahtarı getirdi: $kid"
    fi
  done
}

images_of() {
  awk -F '\t' '{ held[$1] = $2 } END { for (i = 0; i < held["images/#"] + 0; i++) { ref = held["images/" i "/ref"]; if (held["images/" i "/tag"] != "") print ref ":" held["images/" i "/tag"]; print ref "@" held["images/" i "/digest"] } }' "$1"
}

tidy() {
  : >"$TMP/kept"
  for folder in "$STATE/releases/$TO" "$STATE/releases/${FROM:--}"; do if [ -s "$folder/release.flat" ]; then images_of "$folder/release.flat" >>"$TMP/kept"; fi; done
  for folder in "$STATE"/releases/*; do
    case ${folder##*/} in "$TO" | "$FROM") continue ;; esac
    if [ -s "$folder/release.flat" ]; then
      images_of "$folder/release.flat" >"$TMP/old"
      while IFS= read -r image; do
        if ! grep -qxF -- "$image" "$TMP/kept"; then docker rmi "$image" >>"$LOG" 2>&1 </dev/null; fi
      done <"$TMP/old"
    fi
    rm -rf "$folder"
  done
  for folder in "$STATE"/backup/*; do
    case ${folder##*/} in "${FROM:-none}") ;; *) rm -rf "$folder" ;; esac
  done
  find "$STATE/log" -type f -name '*.log' ! -name 'access-2*' -mtime +90 -exec rm -f {} + 2>/dev/null
  find "$STATE/log" -type f -name 'access-2*' -mtime +730 -exec rm -f {} + 2>/dev/null
}

show_log() {
  if [ "$QUIET" = yes ]; then return 0; fi
  printf -- '---\n' >&2
  tail -n 20 "$LOG" >&2
  printf -- '---\n' >&2
  warn "Full log: $LOG" "Tüm kayıt: $LOG"
}

restore() {
  if [ -f "$APP/.env" ]; then cp -p "$APP/.env" "$STATE/env.last"; fi
  if [ -d "$BACKUP/files" ]; then
    (cd "$BACKUP/files" && find . -type f) | while IFS= read -r file; do cp -p "$BACKUP/files/$file" "$APP/$file" || exit 1; done || return 1
  fi
  if [ -f "$BACKUP/added" ]; then while IFS= read -r file; do rm -f "$APP/$file"; done <"$BACKUP/added"; fi
  if [ -f "$BACKUP/env" ]; then cat "$BACKUP/env" >"$APP/.env" || return 1
  elif [ -f "$BACKUP/noenv" ]; then rm -f "$APP/.env"; fi
  restore_images
}

hold_present() {
  if [ -f "$STATE/present/whole" ]; then return 0; fi
  rm -rf "$STATE/present"
  mkdir -p "$STATE/present/files" || return 1
  {
    if [ -d "$BACKUP/files" ]; then (cd "$BACKUP/files" && find . -type f) | sed 's#^\./##'; fi
    if [ -f "$BACKUP/added" ]; then cat "$BACKUP/added"; fi
  } >"$TMP/present"
  while IFS= read -r file; do
    if [ ! -e "$APP/$file" ]; then printf '%s\n' "$file" >>"$STATE/present/added"
    elif ! mkdir -p "$STATE/present/files/$(dirname "$file")" || ! cp -p "$APP/$file" "$STATE/present/files/$file"; then return 1; fi
  done <"$TMP/present"
  if [ ! -f "$APP/.env" ]; then : >"$STATE/present/noenv"
  elif ! cp -p "$APP/.env" "$STATE/present/env"; then return 1; fi
  if [ -f "$BACKUP/images" ]; then
    while read -r ref held; do
      now=$(image_id "$ref" </dev/null)
      if [ -n "$now" ]; then printf '%s %s\n' "$ref" "$now"; fi
    done <"$BACKUP/images" >"$STATE/present/images"
  fi
  : >"$STATE/present/whole"
}

former_images() {
  folder=$STATE/releases/$TO
  : >"$TMP/own"
  if [ -n "$BUNDLE" ]; then
    load_images "$TMP/package" || return 1
    images_of "$FLAT" >"$TMP/own"
  elif [ -s "$folder/release.json" ] && [ -s "$folder/release.json.sig" ] && release_open "$folder"; then
    pull_images || return 1
    images_of "$FLAT" >"$TMP/own"
  fi
  gone_images >"$TMP/gone"
  while IFS= read -r ref; do
    if grep -qxF -- "$ref" "$TMP/own"; then continue; fi
    docker pull -q "$ref" >>"$LOG" 2>&1 </dev/null || return 1
  done <"$TMP/gone"
  [ -f "$BACKUP/images" ] || return 0
  while read -r ref held; do
    now=''
    if ! grep -qxF -- "$ref" "$TMP/own"; then now=$(image_id "$held" </dev/null); fi
    [ -n "$now" ] || now=$(image_id "$ref" </dev/null)
    printf '%s %s\n' "$ref" "${now:-$held}"
  done <"$BACKUP/images" >"$BACKUP/images.new" && mv "$BACKUP/images.new" "$BACKUP/images"
}

bring_back() {
  title='Going back'
  if [ "$(conf change)" = rollback ]; then title='Putting it back'; fi
  say "Going back to $FROM" "$FROM sürümüne dönülüyor"
  tell running "$title" running
  began=$(date +%s)
  former=$(conf start)
  if restore >>"$LOG" 2>&1 </dev/null; then
    if [ "$BACKUP" = "$STATE/present" ]; then rm -rf "$BACKUP"; else rm -f "$BACKUP/open"; fi
    if start_all "${former:-${STARTER#-}}" back >>"$LOG" 2>&1 </dev/null && healthy 180 "$(conf change_url)"; then
      conf_set change ''
      tell running "$title" 'done' "$(($(date +%s) - began))"
      return 0
    fi
  fi
  conf_set change_state unfinished
  tell running "$title" failed "$(($(date +%s) - began))"
  return 1
}

settle() {
  kind=$(conf change)
  [ -n "$kind" ] || return 0
  FROM=$(conf version)
  TO=$(conf change_to)
  UNDO=$(conf change_undo)
  STARTER=$(conf change_start)
  FILES=''
  BACKUP=$STATE/backup/${FROM:-none}
  if [ "$kind" = rollback ]; then BACKUP=$STATE/present; fi
  if [ "$(conf change_state)" = unfinished ]; then
    if [ "$UNDO" = yes ] && [ ! -f "$BACKUP/open" ] && [ ! -d "$STATE/present" ] && healthy 1 "$(conf change_url)"; then
      conf_set change ''
      rm -f "$STATE/stopped"
    fi
    return 0
  fi
  docker_answers || return 0
  open_log "stopped-$TO"
  RUN=$(conf change_run)
  hold_on
  warn "Moving to $TO was interrupted." "$TO sürümüne geçiş yarıda kalmış."
  if [ "$UNDO" != yes ]; then
    conf_set change_state unfinished
    tell failed '' '' '' '' interrupted
  elif bring_back; then
    if [ "$kind" = rollback ]; then tell failed '' '' '' '' interrupted; else tell rolledback '' '' '' '' interrupted; fi
    say "Version $FROM is running again." "$FROM sürümü yeniden çalışıyor."
  else
    tell failed '' '' '' '' interrupted
    keep_evidence "$(conf change_url)"
    warn "Version $FROM did not become healthy. Look at the log and call your vendor: $LOG" "$FROM sürümü sağlıklı duruma gelmedi. Kayda bakın ve sağlayıcınızı arayın: $LOG"
  fi
  RUN=''
}

go_wrong() {
  why=$1
  if [ "$STOPPED" = yes ]; then
    why=interrupted
    warn 'Stopped before the end.' 'Bitmeden durduruldu.'
  else show_log; fi
  trap '' INT
  STOPPED=no
  if [ -z "$FROM" ]; then
    conf_set change_state unfinished
    tell failed '' '' '' "$2" "$why"
    warn 'The installation is not complete. Remove the cause and run install again.' 'Kurulum tamamlanmadı. Nedeni giderip install komutunu yeniden çalıştırın.'
    return 0
  fi
  if [ "$UNDO" != yes ]; then
    conf_set change_state unfinished
    tell failed '' '' '' "$2" "$why"
    warn 'This version cannot be undone by going back, so nothing was reverted. Remove the cause and run upgrade again, restore the backup the release took, or ask your vendor.' 'Bu sürüm geri dönerek geri alınamaz; hiçbir şey geri çevrilmedi. Nedeni giderip upgrade komutunu yeniden çalıştırın, sürümün aldığı yedeği geri yükleyin ya da sağlayıcınızla görüşün.'
    return 0
  fi
  if bring_back; then
    tell rolledback '' '' '' "$2" "$why"
    say "Version $FROM is running again." "$FROM sürümü yeniden çalışıyor."
  else
    tell failed '' '' '' "$2" "$why"
    keep_evidence "$(conf change_url)"
    warn "Version $FROM did not become healthy either. Look at the log and call your vendor." "$FROM sürümü de sağlıklı duruma gelmedi. Kayda bakın ve sağlayıcınızı arayın."
  fi
}

go_back() {
  want=${1:-}
  RUN=$TASK
  FROM=$(conf version)
  TO=$(conf previous)
  can_go_back || refuse path 'There is no previous version this server can go back to.' 'Bu sunucunun dönebileceği bir önceki sürüm yok.'
  if [ -n "$want" ] && [ "$want" != "$TO" ]; then refuse path "This server can only go back to $TO." "Bu sunucu yalnızca $TO sürümüne dönebilir."; fi
  docker_answers || refuse docker 'Docker does not answer.' 'Docker yanıt vermiyor.'
  if [ -n "$BUNDLE" ]; then
    open_package "$BUNDLE"
    release_open "$TMP/package" || die 'The signature of this release is not valid. Nothing was changed.' 'Bu sürümün imzası geçerli değil. Hiçbir şey değiştirilmedi.'
    held=$(get "$FLAT" version)
    [ "$held" = "$TO" ] || die "This package holds $held. Going back needs the package of $TO." "Bu pakette $held var. Geri dönmek için $TO paketi gerekir."
    [ -s "$TMP/package/images.tar" ] || die 'This package holds no images. Use the one whose name ends in -images.tar.' 'Bu pakette imaj yok. Adı -images.tar ile biten paketi kullanın.'
  fi
  open_log "back-$TO"
  BACKUP=$STATE/backup/$TO
  FILES=''
  STARTER=$(conf start)
  confirm "Go back from $FROM to $TO now?" "$FROM sürümünden $TO sürümüne şimdi dönülsün mü?"
  if connected; then
    printf '{"kind":"rollback","version":"%s"}' "$TO" >"$TMP/body"
    call POST runs "$TMP/body" "$TMP/run"
    case $? in
      0)
        flatten "$TMP/run" >"$TMP/run.flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
        if [ "$(get "$TMP/run.flat" turn)" != true ]; then
          first=$(printf '%b' "$(get "$TMP/run.flat" waitFor)")
          if [ -n "$first" ]; then say "It is the turn of $first." "Sıra $first sunucusunda."; fi
          if [ -n "$TASK" ]; then exit 0; fi
          exit 3
        fi
        RUN=$(get "$TMP/run.flat" id)
        ;;
      7) warn "Your vendor does not answer ($REASON). Going back does not need them; they learn it with the next check." "Sağlayıcınız yanıt vermiyor ($REASON). Geri dönüş için gerekmiyor; sonraki kontrolde öğrenirler." ;;
      *) die "Going back cannot start: $REASON" "Geri dönüş başlatılamıyor: $REASON" ;;
    esac
  fi
  hold_on
  pulse=$(conf health_url)
  answers "$pulse" || pulse=''
  conf_set change rollback change_state running change_to "$TO" change_run "$RUN" change_undo yes change_start "$STARTER" change_url "$pulse"
  if ! hold_present; then
    rm -rf "$STATE/present"
    conf_set change ''
    refuse disk "The files of $FROM could not be backed up. Nothing was changed." "$FROM sürümünün dosyaları yedeklenemedi. Hiçbir şey değiştirilmedi."
  fi
  if [ -n "$(gone_images)" ]; then
    say 'Getting the images' 'İmajlar alınıyor'
    tell running 'Images' running
    began=$(date +%s)
    if ! former_images; then
      BACKUP=$STATE/present
      restore_images
      rm -rf "$STATE/present"
      conf_set change ''
      if [ "$STOPPED" = yes ]; then refuse interrupted 'Stopped before anything was changed.' 'Hiçbir şey değiştirilmeden durduruldu.'; fi
      show_log
      if [ -z "$BUNDLE" ]; then warn "If this server cannot reach the image registry, use the package of $TO whose name ends in -images.tar: rollback --bundle <package>" "Bu sunucu imaj deposuna erişemiyorsa $TO sürümünün adı -images.tar ile biten paketini kullanın: rollback --bundle <paket>"; fi
      refuse images "The images of $TO are no longer on this server and could not be taken. Nothing was changed." "$TO sürümünün imajları artık bu sunucuda yok ve alınamadı. Hiçbir şey değiştirilmedi."
    fi
    tell running 'Images' 'done' "$(($(date +%s) - began))"
  fi
  say "Going back to $TO" "$TO sürümüne dönülüyor"
  tell running 'Going back' running
  began=$(date +%s)
  former=$(conf previous_start)
  pulse=$(conf previous_url)
  if { restore && start_all "${former:-${STARTER#-}}"; } >>"$LOG" 2>&1 </dev/null && healthy 180 "$pulse"; then
    conf_set version "$TO" start "$former" health_url "$pulse" previous '' previous_start '' previous_url '' reversible no change ''
    rm -rf "$STATE/present"
    tell running 'Going back' 'done' "$(($(date +%s) - began))"
    tell 'done'
    note_status
    say "Version $TO is running." "$TO sürümü çalışıyor."
    report_now || true
    return 0
  fi
  tell running 'Going back' failed "$(($(date +%s) - began))"
  why=health
  if [ "$STOPPED" = yes ]; then
    why=interrupted
    warn 'Stopped before the end.' 'Bitmeden durduruldu.'
  else
    warn "Version $TO did not become healthy." "$TO sürümü sağlıklı duruma gelmedi."
    keep_evidence "$pulse"
    show_log
  fi
  trap '' INT
  STOPPED=no
  BACKUP=$STATE/present
  if bring_back; then
    tell failed '' '' '' 1 "$why"
    die "Version $FROM is running again." "$FROM sürümü yeniden çalışıyor."
  fi
  tell failed '' '' '' 1 "$why"
  keep_evidence "$(conf change_url)"
  die "Version $FROM did not become healthy either. Look at the log and call your vendor." "$FROM sürümü de sağlıklı duruma gelmedi. Kayda bakın ve sağlayıcınızı arayın."
}

undo_upgrade() {
  FROM=$(conf version)
  TO=$(conf change_to)
  [ -n "$FROM" ] || die "The installation of $TO did not finish, and there is no earlier version. Run install again." "$TO kurulumu tamamlanmadı ve daha eski bir sürüm yok. install komutunu yeniden çalıştırın."
  [ "$(conf change_undo)" = yes ] || die "The upgrade to $TO did not finish, and it cannot be undone by going back. Run upgrade again, restore the backup the release took, or ask your vendor." "$TO yükseltmesi tamamlanmadı ve geri dönerek geri alınamaz. upgrade komutunu yeniden çalıştırın, sürümün aldığı yedeği geri yükleyin ya da sağlayıcınızla görüşün."
  docker_answers || die 'Docker does not answer.' 'Docker yanıt vermiyor.'
  confirm "The upgrade to $TO did not finish. Start $FROM again now?" "$TO yükseltmesi tamamlanmadı. $FROM sürümü şimdi yeniden başlatılsın mı?"
  open_log "back-$FROM"
  BACKUP=$STATE/backup/$FROM
  FILES=''
  STARTER=$(conf change_start)
  RUN=$(conf change_run)
  hold_on
  if ! bring_back; then
    tell failed '' '' '' '' interrupted
    keep_evidence "$(conf change_url)"
    show_log
    die "Version $FROM did not become healthy. Look at the log and call your vendor." "$FROM sürümü sağlıklı duruma gelmedi. Kayda bakın ve sağlayıcınızı arayın."
  fi
  tell rolledback '' '' '' '' interrupted
  say "Version $FROM is running again." "$FROM sürümü yeniden çalışıyor."
  report_now || true
}

cmd_upgrade() {
  first=$1
  want=${2:-}
  want=${want#v}
  need openssl awk tar
  open_state
  lock
  settle
  version=$(conf version)
  if [ "$first" = yes ]; then
    [ -z "$version" ] || die "Version $version is installed already. Use upgrade." "$version sürümü zaten kurulu. upgrade kullanın."
  else
    [ -n "$version" ] || die "The installed version is not known. Say it with set-version 1.5.0, or use install on an empty server." "Kurulu sürüm bilinmiyor. set-version 1.5.0 ile belirtin ya da boş sunucuda install kullanın."
  fi
  if [ -n "$BUNDLE" ]; then
    open_package "$BUNDLE"
    take_package
    upgrade_to '' "$TMP/package" || exit 1
    return
  fi
  need curl
  connected || die 'This server is not connected, so name the package: upgrade --bundle package.tar' 'Bu sunucu bağlı değil; paketi belirtin: upgrade --bundle paket.tar'
  flush
  { printf '{'; report_json; printf '}'; } >"$TMP/body"
  call POST check "$TMP/body" || die "No answer from $(conf address): $REASON" "$(conf address) adresinden yanıt alınamadı: $REASON"
  flatten "$TMP/reply" >"$TMP/flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
  take_server "$TMP/flat"
  take_reply "$TMP/flat"
  if [ -z "$want" ]; then
    if [ "$first" = yes ]; then want=$(conf offer_fresh); else want=$(conf offer_version); fi
    if [ -z "$want" ]; then show_offer; return; fi
  fi
  is_version "$want" || die "$want is not a version such as 1.5.0." "$want, 1.5.0 gibi bir sürüm değil."
  upgrade_to "$want" || exit 1
}

take_package() {
  [ -s "$TMP/package/installation.json" ] || return 0
  flatten "$TMP/package/installation.json" >"$TMP/setup.flat" || die 'The package cannot be read.' 'Paket okunamadı.'
  [ "$(get "$TMP/setup.flat" installation/id)" = "$(conf installation)" ] || die 'This package was made for another installation.' 'Bu paket başka bir kurulum için hazırlanmış.'
  save_keys "$TMP/setup.flat" licence
  save_servers "$TMP/setup.flat"
  if [ -s "$TMP/package/licence.jwt" ] && licence_open "$TMP/package/licence.jwt" && newer_licence "$TMP/package/licence.jwt"; then licence_put "$TMP/package/licence.jwt"; fi
}

save_servers() {
  awk -F '\t' '
    $1 ~ /^servers\/[0-9]+\/(id|name|role)$/ { split($1, part, "/"); if (part[2] + 1 > size) size = part[2] + 1; held[part[2], part[3]] = $2 }
    END { for (i = 0; i < size; i++) print held[i, "id"] "|" held[i, "role"] "|" held[i, "name"] }
  ' "$1" >"$STATE/servers"
}

cmd_setup() {
  [ $# -eq 1 ] || die 'Usage: setup <package.tar>' 'Kullanım: setup <paket.tar>'
  need openssl awk tar
  first_time
  choose_services
  open_package "$1"
  [ -s "$TMP/package/installation.json" ] || die 'This is not a setup package.' 'Bu bir kurulum paketi değil.'
  flatten "$TMP/package/installation.json" >"$TMP/setup.flat" || die 'The package cannot be read.' 'Paket okunamadı.'
  case $(get "$TMP/setup.flat" kind) in onprem-setup | *-onprem-setup) ;; *) die 'This is not a setup package.' 'Bu bir kurulum paketi değil.' ;; esac
  if [ -f "$STATE/config" ] && [ "$(conf installation)" != "$(get "$TMP/setup.flat" installation/id)" ]; then die 'This folder belongs to another installation.' 'Bu klasör başka bir kuruluma ait.'; fi
  if [ -n "$VERSION" ]; then is_version "$VERSION" || die "$VERSION is not a version such as 1.5.0." "$VERSION, 1.5.0 gibi bir sürüm değil."; fi
  [ -d "$STATE" ] || FRESH=yes
  mkdir -p "$STATE"
  chmod 700 "$STATE"
  remember "$TMP/setup.flat"
  save_servers "$TMP/setup.flat"
  total=$(count "$TMP/setup.flat" servers)
  if [ "$total" -gt 0 ]; then
    chosen=''
    if [ "$total" -eq 1 ]; then chosen=$(cat "$STATE/servers"); fi
    if [ -n "$SERVER" ]; then chosen=$(awk -F '|' -v name="$SERVER" '$3 == name { print; exit }' "$STATE/servers"); fi
    if [ -z "$chosen" ]; then
      warn 'Say which server this is with --server:' 'Bunun hangi sunucu olduğunu --server ile belirtin:'
      awk -F '|' '{ print "  " $3 }' "$STATE/servers" >&2
      exit 1
    fi
    conf_set server "$(printf '%s' "$chosen" | cut -d '|' -f 1)"
    conf_set role "$(printf '%s' "$chosen" | cut -d '|' -f 2)"
    conf_set server_name "$(printf '%s' "$chosen" | cut -d '|' -f 3)"
  fi
  if [ -n "$VERSION" ]; then conf_set version "$VERSION"; fi
  if [ -n "$CHOSEN" ]; then conf_set members "$CHOSEN"; fi
  save_keys "$TMP/setup.flat" licence
  keep_tool
  trust_release_keys "$TMP/setup.flat"
  say "$(conf name) is set up in $APP." "$(conf name), $APP içinde hazır."
  take_version "$(awk -F '\t' -v server="$(conf server)" '
    $1 == "installation/version" { told = $2 }
    $1 ~ /^servers\/[0-9]+\/(id|version)$/ { split($1, part, "/"); if (part[2] + 1 > size) size = part[2] + 1; held[part[2], part[3]] = $2 }
    END { for (i = 0; i < size; i++) if (server != "" && held[i, "id"] == server && held[i, "version"] != "") told = held[i, "version"]; print told }' "$TMP/setup.flat")"
  if [ -s "$TMP/package/licence.jwt" ]; then
    if newer_licence "$TMP/package/licence.jwt"; then licence_put "$TMP/package/licence.jwt"; fi
    say "Licence $(licence_serial) is installed." "$(licence_serial) lisansı kuruldu."
  fi
  note_status
  if [ -z "$(containers)" ]; then missing_services; fi
}

cmd_report() {
  need openssl awk
  open_state
  place=$(plain "$(conf server_name)" 40)
  file=${1:-$(conf product)-report-$(printf '%s' "${place:-server}" | tr -c 'A-Za-z0-9._-' '-')-$(date +%Y%m%d).json}
  { printf '{"kind":"onprem-report","installation":"%s","server":"%s","at":"%s",' "$(conf installation)" "$(conf server)" "$(now_utc)"; report_json; printf '}\n'; } >"$file" || die 'The file cannot be written.' 'Dosya yazılamadı.'
  chmod 644 "$file"
  say "The report is in $file. It holds versions, health and free space, never your data. Send it to your vendor." "Rapor $file dosyasında. Sürümleri, sağlığı ve boş alanı içerir; verinizi asla içermez. Sağlayıcınıza gönderin."
}

cmd_managed() {
  open_state
  case ${1:-} in
    yes)
      connected || die 'This server is not connected to the vendor.' 'Bu sunucu sağlayıcıya bağlı değil.'
      conf_set managed yes
      say 'Your vendor may now start upgrades you approved, in the window you approved. Take it back with: allow-managed no' 'Sağlayıcınız artık onayladığınız yükseltmeleri, onayladığınız saatlerde başlatabilir. Geri almak için: allow-managed no'
      ;;
    no)
      conf_set managed no
      say 'Only you can start upgrades on this server.' 'Bu sunucuda yükseltmeleri yalnızca siz başlatabilirsiniz.'
      ;;
    *) die 'Usage: allow-managed yes|no' 'Kullanım: allow-managed yes|no' ;;
  esac
  report_now || true
}

cmd_timer() {
  open_state
  unit=$(unit_name)
  case ${1:-} in
    on)
      connected || die 'This server is not connected to the vendor.' 'Bu sunucu sağlayıcıya bağlı değil.'
      as_root
      write_timer
      case $? in
        0) ;;
        2) die "There is no systemd or cron here. Run \"sh $ME check --quiet\" every five minutes yourself." "Burada systemd veya cron yok. \"sh $ME check --quiet\" komutunu her beş dakikada bir siz çalıştırın." ;;
        *) die 'The timer could not be started.' 'Zamanlayıcı başlatılamadı.' ;;
      esac
      say 'This server now asks the vendor every five minutes.' 'Bu sunucu artık her beş dakikada bir sağlayıcıya soruyor.'
      ;;
    off)
      [ "$(id -u)" = 0 ] || die 'Run this with sudo.' 'Bunu sudo ile çalıştırın.'
      if [ -f "/etc/systemd/system/$unit.timer" ]; then
        systemctl disable --now "$unit.timer" >/dev/null 2>&1
        rm -f "/etc/systemd/system/$unit.timer" "/etc/systemd/system/$unit.service"
        systemctl daemon-reload
      fi
      rm -f "/etc/cron.d/$unit"
      say 'This server no longer asks by itself.' 'Bu sunucu artık kendiliğinden sormuyor.'
      ;;
    *) die 'Usage: timer on|off' 'Kullanım: timer on|off' ;;
  esac
}

runs_systemd() {
  [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1
}

runs_cron() {
  [ -d /etc/cron.d ] || return 1
  for daemon in "$(command -v cron)" "$(command -v crond)" /usr/sbin/cron /usr/sbin/crond; do if [ -n "$daemon" ] && [ -x "$daemon" ]; then return 0; fi; done
  return 1
}

unit_file() {
  sed -e '/^#/!s/%/%%/g' -e '/^ExecStart=/s/\$/$$/g' >"$UNITS/$1" && chmod 644 "$UNITS/$1"
}

write_timer() {
  unit=$(unit_name)
  if runs_systemd; then
    unit_file "$unit.service" <<END
[Unit]
Description=Licence and upgrades of $(conf product)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
TimeoutStartSec=infinity
WorkingDirectory=$APP
ExecStart=/bin/sh "$STATE/tool.sh" check --quiet --app "$APP"
END
    unit_file "$unit.timer" <<END
[Unit]
Description=Licence and upgrades of $(conf product), every five minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
RandomizedDelaySec=45

[Install]
WantedBy=timers.target
END
    systemctl daemon-reload && systemctl enable --now "$unit.timer" >/dev/null 2>&1
  elif runs_cron; then
    printf 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n*/5 * * * * root /bin/sh "%s" check --quiet --app "%s"\n' "$STATE/tool.sh" "$APP" >"/etc/cron.d/$unit"
    chmod 644 "/etc/cron.d/$unit"
  else return 2; fi
}

old_unit() {
  cat "$UNITS/$1.service" "/etc/cron.d/$1" 2>/dev/null | grep '/bin/sh ' | grep -qvF "$STATE/tool.sh"
}

renew_units() {
  if [ "$(id -u)" = 0 ] && old_unit "$(unit_name)"; then write_timer; fi
  if [ "$(id -u)" = 0 ] && old_unit "$(unit_name)-access"; then
    NAME=$(unit_name)-access
    access_units on
  fi
  return 0
}

unit_name() {
  printf '%s-%s-%s' "${STATE##*/.}" "$(conf product)" "$(printf '%s' "$APP" | openssl dgst -sha256 -r | cut -c 1-6)"
}

as_root() {
  [ "$(id -u)" = 0 ] || die 'Run this with sudo.' 'Bunu sudo ile çalıştırın.'
}

grant_text() {
  case $1 in
    observe) say 'see the state: services, processor, memory, disks, database sizes, running queries with their text' 'durumu görmek: servisler, işlemci, bellek, diskler, veritabanı boyutları, metinleriyle çalışan sorgular' ;;
    logs) say "read the logs of the product's services" 'ürünün servislerinin loglarını okumak' ;;
    config) say "read the configuration of the web server in front of the product; passwords and keys are taken out on this server" 'ürünün önündeki web sunucusunun yapılandırmasını okumak; parolalar ve anahtarlar bu sunucuda çıkarılır' ;;
    data) say 'read the data in the databases; nothing can be changed' 'veritabanlarındaki verileri okumak; hiçbir şey değiştirilemez' ;;
    export) say 'take copies: backups and dumps leave this server' 'kopya almak: yedekler ve dökümler bu sunucudan dışarı çıkar' ;;
    operate) say "restart, stop and start the product's services" 'ürünün servislerini yeniden başlatmak, durdurmak, başlatmak' ;;
    settings) say "change the product's settings; they can be written, never read" 'ürünün ayarlarını değiştirmek; ayarlar yazılabilir, asla okunamaz' ;;
    commands) say 'run the commands that come with the product' 'ürünle birlikte gelen komutları çalıştırmak' ;;
    assistant) say "let the vendor's AI assistant read what is allowed; what it reads goes to Anthropic, and it can change nothing" 'sağlayıcının yapay zekâ asistanının izin verilenleri okuması; okudukları Anthropic şirketine gider, hiçbir şeyi değiştiremez' ;;
  esac
}

is_grant() {
  case " $GRANTS " in *" $1 "*) return 0 ;; esac
  return 1
}

is_span() {
  printf '%s' "$1" | grep -Eq '^([0-9]{1,4}[mhdw]|[0-9]{4}-[0-9]{2}-[0-9]{2}|never)$'
}

ask_grants() {
  [ -t 0 ] || die 'Say what is allowed, for example --allow observe,logs' 'Nelere izin verildiğini belirtin, örneğin --allow observe,logs'
  at=0
  for grant in $GRANTS; do
    at=$((at + 1))
    printf '  %s  %-10s %s\n' "$at" "$grant" "$(grant_text "$grant")"
  done
  if [ "$SPOKEN" = tr ]; then printf '\nNelere izin veriyorsunuz? Numaraları boşlukla ayırın [1 2]: '; else printf '\nWhat do you allow? Separate the numbers with spaces [1 2]: '; fi
  read -r answer || answer=''
  answer=$(printf '%s' "$answer" | tr -c '0-9a-z' ' ')
  ALLOW=''
  for word in ${answer:-1 2}; do
    at=0
    match=''
    for grant in $GRANTS; do
      at=$((at + 1))
      if [ "$word" = "$at" ] || [ "$word" = "$grant" ]; then match=$grant; fi
    done
    [ -n "$match" ] || die "$word is not in the list. Nothing was opened." "$word listede yok. Hiçbir şey açılmadı."
    ALLOW="$ALLOW $match"
  done
}

say_end() {
  amount=${1%?}
  case $1 in
    never) say 'There is no end date.' 'Bitiş tarihi yok.'; return 0 ;;
    *m) term=minute; vade=dakika ;;
    *h) term=hour; vade=saat ;;
    *d) term=day; vade=gün ;;
    *w) term=week; vade=hafta ;;
    *) say "It ends by itself on $1." "$1 tarihinde kendiliğinden biter."; return 0 ;;
  esac
  if [ "$amount" != 1 ]; then term=${term}s; fi
  say "It ends by itself in $amount $term." "$amount $vade sonra kendiliğinden biter."
}

ask_until() {
  [ -t 0 ] || { UNTIL=90d; return 0; }
  if [ "$SPOKEN" = tr ]; then printf 'Ne zamana kadar? 30d (30 gün), 2027-03-31 veya never (süresiz) [90d]: '; else printf 'Until when? 30d, 2027-03-31 or never [90d]: '; fi
  read -r answer || answer=''
  UNTIL=${answer:-90d}
}

own_script() {
  case $1 in '' | /* | *..*) return 1 ;; esac
  [ -f "$APP/$1" ]
}

take_agent() {
  if [ -s "$STATE/agent.mjs" ] && [ "$(sha256 "$STATE/agent.mjs")" = "$AGENT_SHA256" ]; then return 0; fi
  rm -f "$TMP/agent.mjs"
  if [ -s "$APP/access/agent.mjs" ] && [ "$(sha256 "$APP/access/agent.mjs")" = "$AGENT_SHA256" ]; then cp "$APP/access/agent.mjs" "$TMP/agent.mjs"
  else call GET "tool/$AGENT_FILE" '' "$TMP/agent.mjs" || return 1; fi
  if [ "$(sha256 "$TMP/agent.mjs")" != "$AGENT_SHA256" ]; then
    REASON='The agent is not the one this script knows. Take the current script from your vendor first.'
    if [ "$SPOKEN" = tr ]; then REASON='Ajan, bu betiğin tanıdığı ajan değil. Önce sağlayıcınızdan betiğin güncel halini alın.'; fi
    return 1
  fi
  cp "$TMP/agent.mjs" "$STATE/agent.new" && chmod 644 "$STATE/agent.new" && mv -f "$STATE/agent.new" "$STATE/agent.mjs"
}

read_profile() {
  : >"$TMP/profile.flat"
  [ -s "$APP/access/profile.json" ] || return 0
  if ! flatten "$APP/access/profile.json" >"$TMP/profile.flat" 2>/dev/null; then
    : >"$TMP/profile.flat"
    warn 'access/profile.json cannot be read, so it is left out.' 'access/profile.json okunamadı; dikkate alınmıyor.'
    return 1
  fi
}

take_profile() {
  if read_profile && [ -s "$APP/access/profile.json" ]; then cp "$APP/access/profile.json" "$TMP/profile.json"; else printf '{}\n' >"$TMP/profile.json"; fi
  if ! cmp -s "$TMP/profile.json" "$ACCESS/profile.json"; then cp "$TMP/profile.json" "$ACCESS/profile.new" && mv -f "$ACCESS/profile.new" "$ACCESS/profile.json"; fi
}

choose_runner() {
  RUNNER=docker
  case " $(conf members) " in *' unit:'*) RUNNER=host ;; esac
  if ! docker_here; then RUNNER=host; fi
  if [ "$RUNNER" = host ]; then return 0; fi
  IMAGE=$(get "$TMP/profile.flat" image)
  owner=$(get "$TMP/profile.flat" imageOf)
  if [ -n "$owner" ]; then
    held=$(containers | awk -F '|' -v name="$owner" '$2 == name { print $1; exit }')
    if [ -n "$held" ]; then IMAGE=$(docker inspect -f '{{.Image}}' "$held" 2>/dev/null); fi
  fi
  if [ -n "$IMAGE" ]; then return 0; fi
  IMAGE=$AGENT_IMAGE
  stand_in=$(conf access_image)
  if [ -n "$stand_in" ] && [ -z "$(image_id "$IMAGE")" ] && [ -n "$(image_id "$stand_in")" ]; then IMAGE=$stand_in; fi
}

node_fits() {
  major=$("$@" -v 2>/dev/null </dev/null | sed -n 's/^v\([0-9][0-9]*\).*/\1/p')
  [ "${major:-0}" -ge 20 ]
}

node_in() {
  node_fits docker run --rm --pull never --network none -e NODE_OPTIONS= --entrypoint node "$1"
}

take_runner() {
  if [ "$RUNNER" = host ]; then
    if ! runs_systemd; then
      REASON='Without Docker it runs as a systemd service, and this server has no systemd'
      if [ "$SPOKEN" = tr ]; then REASON='Docker olmadan systemd servisi olarak çalışır; bu sunucuda systemd yok'; fi
      return 1
    fi
    for IMAGE in "$APP/access/node" "$(command -v node)" "$(command -v nodejs)"; do
      if [ -n "$IMAGE" ] && [ -x "$IMAGE" ] && node_fits "$IMAGE"; then return 0; fi
    done
    IMAGE=''
    REASON='Node.js 20 or newer is not on this server. Install it, or put the program at access/node in the folder of the product'
    if [ "$SPOKEN" = tr ]; then REASON='Bu sunucuda Node.js 20 veya daha yenisi yok. Kurun ya da programı ürün klasöründe access/node olarak koyun'; fi
    return 1
  fi
  if [ -n "$(image_id "$IMAGE")" ] || docker pull -q "$IMAGE" >/dev/null 2>"$TMP/pull.err"; then
    if node_in "$IMAGE"; then return 0; fi
    REASON="Node.js 20: $IMAGE"
    return 1
  fi
  REASON=$(tail -n 1 "$TMP/pull.err")
  if [ "$IMAGE" = "$AGENT_IMAGE" ]; then
    for stand_in in $(containers | awk -F '|' '$1 !~ /^unit:/ && $3 == "running" { print $1 }' | while read -r id; do docker inspect -f '{{.Image}}' "$id" 2>/dev/null </dev/null; done | sort -u); do
      if node_in "$stand_in"; then
        IMAGE=$stand_in
        conf_set access_image "$IMAGE"
        return 0
      fi
    done
  fi
  return 1
}

agent_once() {
  if [ "$RUNNER" = host ]; then
    NODE_OPTIONS='' ACCESS_FOLDER=$ACCESS ACCESS_OUT=$ACCESS/out ACCESS_LANGUAGE=$SPOKEN "$IMAGE" "$STATE/agent.mjs" "$@" </dev/null
    return
  fi
  docker run --rm --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges --security-opt label=disable --userns host --user 0:0 \
    -e NODE_OPTIONS= -e ACCESS_PROXY -e ACCESS_OUT=/out -e "ACCESS_LANGUAGE=$SPOKEN" \
    --mount "type=bind,source=$ACCESS,target=/state" --mount "type=bind,source=$ACCESS/out,target=/out" --mount "type=bind,source=$STATE/agent.mjs,target=/agent.mjs,readonly" \
    --entrypoint node "$IMAGE" /agent.mjs "$@" </dev/null
}

docker_socket() {
  socket=/var/run/docker.sock
  if [ ! -S "$socket" ]; then
    engine=${DOCKER_HOST:-$(docker context inspect -f '{{.Endpoints.docker.Host}}' 2>/dev/null)}
    socket=${engine#unix://}
  fi
}

agent_service() {
  unit=$NAME-agent
  authority=$(conf ca)
  place=$(conf access_queue)
  {
    printf '# spec %s\n# node %s\n' "$(access_spec)" "$IMAGE"
    cat <<END
[Unit]
Description=Remote access to $(conf product)
After=network-online.target docker.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart="$IMAGE" "$STATE/agent.mjs" run
Environment="ACCESS_FOLDER=$ACCESS" "ACCESS_OUT=$ACCESS/out" "ACCESS_QUEUE=$(queue)" "ACCESS_DOCKER=$socket" ACCESS_UNITS=yes NODE_OPTIONS=
END
    if [ -n "$authority" ]; then printf 'Environment="NODE_EXTRA_CA_CERTS=%s"\n' "$authority"; fi
    if [ -n "$place" ]; then printf 'RuntimeDirectory=%s\nRuntimeDirectoryMode=0700\nRuntimeDirectoryPreserve=yes\n' "${place##*/}"; fi
    cat <<END
ReadWritePaths="$ACCESS/out"
Restart=always
RestartSec=5
CapabilityBoundingSet=
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
RestrictSUIDSGID=yes
LockPersonality=yes
MemoryMax=384M
TasksMax=100
CPUWeight=50

[Install]
WantedBy=multi-user.target
END
  } | unit_file "$unit.service"
  systemctl daemon-reload && systemctl enable "$unit.service" >/dev/null 2>&1 && systemctl restart "$unit.service"
}

agent_gone() {
  if docker_here; then
    docker stop -t "${1:-10}" "$NAME" >/dev/null 2>&1 </dev/null
    docker rm -f "$NAME" >/dev/null 2>&1 </dev/null
  fi
  if [ -f "$UNITS/$NAME-agent.service" ]; then
    systemctl disable --now "$NAME-agent.service" >/dev/null 2>&1
    rm -f "${UNITS:?}/${NAME:?}-agent.service"
    systemctl daemon-reload
  fi
}

agent_near() {
  socket=''
  if docker_here; then docker_socket; fi
  if [ "$RUNNER" = host ]; then
    if [ "$1" = run ]; then
      agent_gone
      agent_service
    else
      NODE_OPTIONS='' NODE_EXTRA_CA_CERTS=$(conf ca) ACCESS_FOLDER=$ACCESS ACCESS_OUT=$ACCESS/out ACCESS_DOCKER=$socket ACCESS_UNITS=yes "$IMAGE" "$STATE/agent.mjs" "$1" </dev/null
    fi
    return
  fi
  group=$(ls -lnL "$socket" 2>/dev/null | awk '{ print $4; exit }')
  authority=$(conf ca)
  verb=$1
  set -- --pull never --network host --read-only --cap-drop ALL --security-opt no-new-privileges --security-opt label=disable --userns host --user 0:0 --group-add "${group:-0}" --memory 384m --cpu-shares 256 --pids-limit 100 \
    --mount "type=bind,source=$socket,target=/var/run/docker.sock" --mount "type=bind,source=$ACCESS,target=/state,readonly" --mount "type=bind,source=$ACCESS/out,target=/out" --mount "type=bind,source=$STATE/agent.mjs,target=/agent.mjs,readonly" -e NODE_OPTIONS= -e ACCESS_OUT=/out
  if [ -n "$authority" ]; then set -- "$@" --mount "type=bind,source=$authority,target=/ca.pem,readonly" -e NODE_EXTRA_CA_CERTS=/ca.pem; fi
  if [ -n "$(conf access_queue)" ]; then set -- "$@" --volume "$(conf access_queue):/out/queue"; fi
  if [ "$verb" = run ]; then
    agent_gone
    docker run -d --name "$NAME" --label "access.spec=$(access_spec)" --restart unless-stopped --log-driver local --log-opt max-size=5m --log-opt max-file=2 "$@" --entrypoint node "$IMAGE" /agent.mjs run </dev/null
  else docker run --rm "$@" --entrypoint node "$IMAGE" /agent.mjs "$verb" </dev/null; fi
}

access_spec() {
  if [ "$RUNNER" = host ]; then engine="$IMAGE $("$IMAGE" -v 2>/dev/null </dev/null) $(docker_here && echo docker)"; else engine=$(image_id "$IMAGE"); fi
  printf '2 %s %s %s %s' "$AGENT_SHA256" "$engine" "$(conf ca)" "$(queue)" | openssl dgst -sha256 -r | cut -c 1-16
}

agent_state() {
  if [ -f "$UNITS/$NAME-agent.service" ]; then
    seat=exited
    if systemctl is-active --quiet "$NAME-agent.service"; then seat=running; fi
    printf '%s|%s|%s\n' "$seat" "$(sed -n 's/^# spec //p' "$UNITS/$NAME-agent.service")" "$(sed -n 's/^# node //p' "$UNITS/$NAME-agent.service")"
  elif docker_here; then docker inspect -f '{{.State.Status}}|{{index .Config.Labels "access.spec"}}|{{.Image}}' "$NAME" 2>/dev/null; fi
}

access_open() {
  [ -s "$ACCESS/link.json" ]
}

queue() {
  place=$(conf access_queue)
  printf '%s' "${place:-$ACCESS/out/queue}"
}

open_queue() {
  if grep -q '^[^ ]* /run tmpfs ' /proc/mounts 2>/dev/null && mkdir -p "/run/$NAME" 2>/dev/null; then conf_set access_queue "/run/$NAME"; else conf_set access_queue ''; fi
  mkdir -p "$(queue)" && chmod 700 "$(queue)"
}

drop_access() {
  rm -rf "${ACCESS:?}" "/run/${NAME:?}"
}

access_ended() {
  flatten "$ACCESS/out/status.json" >"$TMP/status.flat" 2>/dev/null && [ "$(get "$TMP/status.flat" ended)" = true ]
}

need_access() {
  access_open || die "Remote access is not open. Open it with: sudo sh $ME access enable" "Uzaktan erişim açık değil. Açmak için: sudo sh $ME access enable"
}

present_runner() {
  RUNNER=docker
  if [ -f "$UNITS/$NAME-agent.service" ]; then RUNNER=host; fi
  IMAGE=$(agent_state | cut -d '|' -f 3)
  if [ -n "$IMAGE" ] && { [ "$RUNNER" = docker ] || [ -x "$IMAGE" ]; }; then return 0; fi
  read_profile
  choose_runner
  take_runner || die "The program that runs the agent is missing: $REASON" "Ajanı çalıştıran program eksik: $REASON"
}

access_units() {
  unit=$(unit_name)-access
  if [ "$1" = off ]; then
    if [ -f "/etc/systemd/system/$unit.path" ]; then
      systemctl disable --now "$unit.path" >/dev/null 2>&1
      rm -f "/etc/systemd/system/$unit.path" "/etc/systemd/system/$unit.service"
      systemctl daemon-reload
    fi
    rm -f "/etc/cron.d/$unit"
    return 0
  fi
  if runs_systemd; then
    unit_file "$unit.service" <<END
[Unit]
Description=Settings and commands of the remote access to $(conf product)
After=docker.service
StartLimitIntervalSec=0

[Service]
Type=oneshot
TimeoutStartSec=infinity
WorkingDirectory=$APP
ExecStart=/bin/sh "$STATE/tool.sh" access work --quiet --app "$APP"
END
    unit_file "$unit.path" <<END
[Unit]
Description=Settings and commands of the remote access to $(conf product)

[Path]
DirectoryNotEmpty=$(queue)
MakeDirectory=yes
DirectoryMode=0700

[Install]
WantedBy=multi-user.target
END
    systemctl daemon-reload && systemctl enable --now "$unit.path" >/dev/null 2>&1 && return 0
  elif runs_cron; then
    printf 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n* * * * * root /bin/sh "%s" access work stay --quiet --app "%s"\n' "$STATE/tool.sh" "$APP" >"/etc/cron.d/$unit"
    chmod 644 "/etc/cron.d/$unit"
    return 0
  fi
  warn "There is no systemd or cron here, so settings and commands do not work through the access. Everything else does." "Burada systemd veya cron yok; bu yüzden ayarlar ve komutlar erişim üzerinden çalışmaz. Diğer her şey çalışır."
}

access_keep() {
  access_open && [ "$(id -u)" = 0 ] || return 0
  NAME=$(unit_name)-access
  if ! still_runs "$(cat "$STATE/access.turn/pid" 2>/dev/null)" "$STATE/access.turn"; then cut_short -mmin +1; fi
  held=$(agent_state)
  case $held in running\|*) ;; *) return 0 ;; esac
  take_agent || { warn "The agent was not renewed: $REASON" "Ajan yenilenmedi: $REASON"; return 0; }
  take_profile
  choose_runner
  if [ "$RUNNER" = host ]; then take_runner || { warn "The agent was not renewed: $REASON" "Ajan yenilenmedi: $REASON"; return 0; }; fi
  belongs=$(members)
  flatten "$ACCESS/policy.json" >"$TMP/policy.flat" 2>/dev/null || return 0
  known=$(awk -F '\t' '$1 ~ /^members\/[0-9]+$/ { printf "%s%s", (shown++ ? " " : ""), $2 }' "$TMP/policy.flat")
  if [ "$(printf '%s' "$held" | cut -d '|' -f 2)" != "$(access_spec)" ]; then
    take_runner || { warn "The agent was not renewed: $REASON" "Ajan yenilenmedi: $REASON"; return 0; }
    agent_near run >/dev/null || return 0
  else IMAGE=$(printf '%s' "$held" | cut -d '|' -f 3); fi
  if [ -n "$belongs" ] && [ "$belongs" != "$known" ]; then
    set -f
    # shellcheck disable=SC2086
    agent_once policy members $belongs >/dev/null 2>&1
    set +f
  fi
  return 0
}

access_show() {
  if ! access_open; then
    say 'Remote access is not open. Your vendor can see and change nothing on this server.' 'Uzaktan erişim açık değil. Sağlayıcınız bu sunucuda hiçbir şeyi göremez ve değiştiremez.'
    if connected; then say "Open it with: sudo sh $ME access enable" "Açmak için: sudo sh $ME access enable"; fi
    return 0
  fi
  flatten "$ACCESS/policy.json" >"$TMP/policy.flat" 2>/dev/null || die 'What is allowed cannot be read.' 'İzinler okunamadı.'
  flatten "$ACCESS/out/status.json" >"$TMP/status.flat" 2>/dev/null || : >"$TMP/status.flat"
  allowed=$(awk -F '\t' '$1 ~ /^allow\/[0-9]+$/ { printf "%s%s", (shown++ ? " " : ""), $2 }' "$TMP/policy.flat")
  concealed=$(awk -F '\t' '$1 ~ /^hidden\/[0-9]+$/ { printf "%s%s", (shown++ ? " " : ""), $2 }' "$TMP/policy.flat")
  ends=$(get "$TMP/policy.flat" until)
  shell=$(get "$TMP/policy.flat" console)
  say "Remote access for your vendor ($(conf address))" "Sağlayıcınızın uzaktan erişimi ($(conf address))"
  state=$(agent_state | cut -d '|' -f 1)
  if [ -n "$ends" ] && ! is_later "$ends" "$(now_utc)"; then say "  Now:      the time you allowed ended on $(here_time "$ends")" "  Şu an:    izin verdiğiniz süre $(here_time "$ends") tarihinde bitti"
  elif [ "$(get "$TMP/policy.flat" paused)" = true ]; then say '  Now:      paused; your vendor sees nothing until you resume it' '  Şu an:    duraklatıldı; siz yeniden açana kadar sağlayıcınız hiçbir şey göremez'
  elif [ "$(get "$TMP/status.flat" ended)" = true ]; then say '  Now:      your vendor ended it. Open it again with: access enable' '  Şu an:    sağlayıcınız kapattı. Yeniden açmak için: access enable'
  elif [ "$state" != running ]; then say "  Now:      the agent does not run; start it with: access resume" "  Şu an:    ajan çalışmıyor; başlatmak için: access resume"
  elif [ "$(get "$TMP/status.flat" connected)" = true ]; then say "  Now:      connected since $(here_time "$(get "$TMP/status.flat" since)")" "  Şu an:    bağlı, başlangıç $(here_time "$(get "$TMP/status.flat" since)")"
  elif [ -z "$(get "$TMP/status.flat" error)" ]; then say '  Now:      connecting; look again in a few seconds' '  Şu an:    bağlanıyor; birkaç saniye sonra yeniden bakın'
  else say "  Now:      not connected. $(printf '%b' "$(get "$TMP/status.flat" error)")" "  Şu an:    bağlı değil. $(printf '%b' "$(get "$TMP/status.flat" error)")"; fi
  if [ -n "$ends" ]; then say "  Until:    $(here_time "$ends")" "  Süre:     $(here_time "$ends") tarihine kadar"; else say '  Until:    no end date' '  Süre:     bitiş tarihi yok'; fi
  if [ -n "$shell" ] && is_later "$shell" "$(now_utc)"; then say "  Console:  OPEN until $(here_time "$shell"); your vendor can run any command inside the containers" "  Konsol:   $(here_time "$shell") tarihine kadar AÇIK; sağlayıcınız konteynerlerde her komutu çalıştırabilir"; fi
  if [ -n "$concealed" ]; then say "  Hidden:   $concealed" "  Gizli:    $concealed"; fi
  if [ "$(get "$TMP/status.flat" full)" = true ]; then say '  Log:      full for today, because unusually much was asked for. Nothing more is answered until tomorrow.' '  Kayıt:    olağan dışı çok istek geldiği için bugünlük doldu. Yarına kadar hiçbir isteğe yanıt verilmiyor.'; fi
  say "  Code:     $(conf access_code)  (your vendor compares it once, when the access is new)" "  Kod:      $(conf access_code)  (sağlayıcınız erişim yeniyken bir kez karşılaştırır)"
  say '' ''
  for grant in $GRANTS; do
    mark=' '
    case " $allowed " in *" $grant "*) mark=x ;; esac
    printf '  [%s] %-10s %s\n' "$mark" "$grant" "$(grant_text "$grant")"
  done
  say '' ''
  say "Change it:   sudo sh $ME access allow logs      or  deny logs" "Değiştirin:  sudo sh $ME access allow logs      ya da  deny logs"
  say "             sudo sh $ME access until 90d       or  2027-03-31, never" "             sudo sh $ME access until 90d       ya da  2027-03-31, never"
  say "             sudo sh $ME access hide <service>  or  show <service>" "             sudo sh $ME access hide <servis>   ya da  show <servis>"
  say "             sudo sh $ME access console 2h      or  off" "             sudo sh $ME access console 2h      ya da  off"
  say "Stop it:     sudo sh $ME access pause           or  resume, disable" "Durdurun:    sudo sh $ME access pause           ya da  resume, disable"
  say "What was done: sudo sh $ME access log" "Neler yapıldı: sudo sh $ME access log"
}

is_later() {
  A=$1 B=$2 awk 'BEGIN { exit !(ENVIRON["A"] "" > ENVIRON["B"] "") }'
}

access_enable() {
  as_root
  need curl
  connected || die 'Connect this server to your vendor first: enroll <address> <code>' 'Önce bu sunucuyu sağlayıcınıza bağlayın: enroll <adres> <kod>'
  docker_answers || die 'Docker does not answer.' 'Docker yanıt vermiyor.'
  if access_open && ! access_ended; then
    say 'Remote access is open already.' 'Uzaktan erişim zaten açık.'
    access_show
    return 0
  fi
  say "This opens this server to your vendor, $(conf address). You decide what they may do, and until when." "Bu işlem, bu sunucuyu sağlayıcınıza açar: $(conf address). Neyi, ne zamana kadar yapabileceklerine siz karar verirsiniz."
  say 'The server connects by itself, so no port is opened. Passwords stay here. Everything done is written to a log you can read. You can change or end it at any time.' 'Bağlantıyı sunucu kendisi kurar; dışarıya port açılmaz. Parolalar burada kalır. Yapılan her şey okuyabileceğiniz bir kayda yazılır. İstediğiniz an değiştirebilir ya da kapatabilirsiniz.'
  say '' ''
  questions=''
  if [ -z "$ALLOW" ]; then questions=yes; ask_grants; fi
  if [ -z "$UNTIL" ]; then questions=yes; ask_until; fi
  ALLOW=$(printf '%s' "$ALLOW" | tr ',' ' ')
  for grant in $ALLOW; do is_grant "$grant" || die "$grant is not a permission. Use: $GRANTS" "$grant bir izin değil. Şunları kullanın: $GRANTS"; done
  is_span "$UNTIL" || die 'Write the end as 30d, 2027-03-31 or never.' 'Bitişi 30d, 2027-03-31 veya never olarak yazın.'
  case " $ALLOW " in *' observe '*) ;; *) ALLOW="observe $ALLOW" ;; esac
  if [ -n "$questions" ]; then say '' ''; fi
  say 'Your vendor will be able to:' 'Sağlayıcınız şunları yapabilecek:'
  for grant in $GRANTS; do case " $ALLOW " in *" $grant "*) printf '  - %s\n' "$(grant_text "$grant")" ;; esac; done
  say_end "$UNTIL"
  confirm 'Open the remote access now?' 'Uzaktan erişim şimdi açılsın mı?'
  lock
  keep_log
  drop_access
  { mkdir -p "$ACCESS/out/queue" "$ACCESS/work" "$ACCESS/done" && open_queue; } || die 'The state folder cannot be written.' 'Durum klasörüne yazılamıyor.'
  take_agent || { drop_access; die "The agent could not be taken: $REASON" "Ajan alınamadı: $REASON"; }
  take_profile
  choose_runner
  if ! take_runner; then
    drop_access
    if [ "$RUNNER" = host ]; then die "The agent cannot run: $REASON." "Ajan çalıştırılamıyor. $REASON."; fi
    die "The program that runs the agent could not be taken: $REASON. Load the image $IMAGE by hand, or ask your vendor to name one in access/profile.json." "Ajanı çalıştıran program alınamadı: $REASON. $IMAGE imajını elle yükleyin ya da sağlayıcınızdan access/profile.json içinde bir imaj belirtmesini isteyin."
  fi
  own=$(agent_once key 2>"$TMP/agent.err") && [ -n "$own" ] || { drop_access; die "The agent does not start: $(tail -n 1 "$TMP/agent.err")" "Ajan başlamıyor: $(tail -n 1 "$TMP/agent.err")"; }
  printf '{"key":"%s"}' "$own" >"$TMP/body"
  call POST access/enroll "$TMP/body" "$TMP/enrolled" || { drop_access; die "Your vendor did not take the access: $REASON" "Sağlayıcınız erişimi kabul etmedi: $REASON"; }
  printf '{}' >"$TMP/empty"
  flatten "$TMP/enrolled" >"$TMP/enrolled.flat"
  ACCESS_PROXY=$(conf proxy)
  export ACCESS_PROXY
  shared=$(agent_once join "$(conf address)" "$(get "$TMP/enrolled.flat" id)" "$(get "$TMP/enrolled.flat" key)" 2>"$TMP/agent.err")
  belongs=$(members)
  set -f
  # shellcheck disable=SC2086
  if [ -z "$shared" ] || ! agent_once policy allow $ALLOW + until "$UNTIL" + members $belongs >/dev/null 2>"$TMP/agent.err" || ! agent_near run >/dev/null 2>"$TMP/agent.err"; then
    call POST access/close "$TMP/empty" "$TMP/closed"
    agent_gone 1
    drop_access
    die "The agent does not start: $(tail -n 1 "$TMP/agent.err")" "Ajan başlamıyor: $(tail -n 1 "$TMP/agent.err")"
  fi
  set +f
  conf_set access_code "$shared"
  access_units on
  if [ -z "$(containers)" ]; then missing_services; fi
  say '' ''
  say 'The access is open. Nothing is answered until your vendor has confirmed this code. Read it to them, for example on the phone:' 'Erişim açıldı. Sağlayıcınız bu kodu onaylayana kadar hiçbir şeye yanıt verilmez. Kodu onlara, örneğin telefonda, okuyun:'
  say '' ''
  say "    $shared"
  say '' ''
  say "See or change it:  sudo sh $ME access" "Görmek veya değiştirmek için:  sudo sh $ME access"
}

keep_log() {
  mkdir -p "$STATE/log"
  kept=$STATE/log/access-$(date -u +%Y%m%d-%H%M%S).log
  number=99
  while [ "$number" -ge 0 ]; do
    part=$ACCESS/out/access.log
    if [ "$number" -gt 0 ]; then part=$part.$number; fi
    if [ -s "$part" ] && [ -f "$part" ] && [ ! -L "$part" ]; then cat "$part" >>"$kept"; fi
    number=$((number - 1))
  done
}

access_disable() {
  as_root
  need_access
  confirm 'End the remote access now?' 'Uzaktan erişim şimdi kapatılsın mı?'
  lock
  present_runner
  agent_gone 15
  agent_near clean >"$TMP/clean" 2>&1 || warn 'The reading users of the databases may not all be removed. Their names begin with onprem_access.' 'Veritabanlarındaki okuma kullanıcılarının hepsi silinmemiş olabilir. Adları onprem_access ile başlar.'
  access_units off
  printf '{}' >"$TMP/body"
  if ! call POST access/close "$TMP/body" "$TMP/closed"; then warn "Your vendor could not be told ($REASON). The access is closed on this server all the same." "Sağlayıcınıza bildirilemedi ($REASON). Erişim bu sunucuda yine de kapatıldı."; fi
  keep_log
  drop_access
  rm -rf "$STATE/agent.mjs" "$STATE/access.tags"
  conf_set access_code '' access_queue '' access_image ''
  say 'The remote access is closed. What was done stays in the log folder.' 'Uzaktan erişim kapatıldı. Yapılanların kaydı log klasöründe duruyor.'
}

access_change() {
  verb=$1
  shift
  as_root
  need_access
  case $verb in
    allow | deny)
      [ $# -gt 0 ] || die "Name the permissions: $GRANTS" "İzinleri belirtin: $GRANTS"
      for grant in "$@"; do is_grant "$grant" || die "$grant is not a permission. Use: $GRANTS" "$grant bir izin değil. Şunları kullanın: $GRANTS"; done
      ;;
    until) is_span "${1:-}" || die 'Write the end as 30d, 2027-03-31 or never.' 'Bitişi 30d, 2027-03-31 veya never olarak yazın.' ;;
    console)
      case ${1:-} in
        off) ;;
        *)
          printf '%s' "${1:-}" | grep -Eq '^([1-9][0-9]{0,2}m|[1-8]h)$' || die 'Write console 2h (at most 8h) or console off.' 'console 2h (en fazla 8h) ya da console off yazın.'
          confirm "For $1 your vendor can run any command inside the product's containers and change or delete data there. Open it?" "$1 boyunca sağlayıcınız ürünün konteynerlerinde her komutu çalıştırabilir, oradaki verileri değiştirebilir veya silebilir. Açılsın mı?"
          ;;
      esac
      ;;
    hide | show) [ $# -gt 0 ] || die 'Name the service.' 'Servisi belirtin.' ;;
  esac
  present_runner
  agent_once policy "$verb" "$@" >"$TMP/policy.out" 2>&1 || die "$(tail -n 1 "$TMP/policy.out")"
  case $verb in
    pause) say 'Your vendor is cut off within a few seconds and sees nothing until you write: access resume' 'Sağlayıcınızın bağlantısı birkaç saniye içinde kesilir; access resume yazana kadar hiçbir şey göremez.' ;;
    *)
      if [ "$verb" = resume ] && [ "$(agent_state | cut -d '|' -f 1)" != running ]; then
        take_agent || die "The agent could not be taken: $REASON" "Ajan alınamadı: $REASON"
        agent_near run >/dev/null || die 'The agent does not start.' 'Ajan başlamıyor.'
      fi
      access_show
      ;;
  esac
}

access_allows() {
  flatten "$ACCESS/policy.json" >"$TMP/policy.flat" 2>/dev/null || return 1
  [ "$(get "$TMP/policy.flat" paused)" != true ] || return 1
  ends=$(get "$TMP/policy.flat" until)
  if [ -n "$ends" ] && ! is_later "$ends" "$(now_utc)"; then return 1; fi
  awk -F '\t' -v want="$1" '$1 ~ /^allow\/[0-9]+$/ && $2 == want { found = 1 } END { exit !found }' "$TMP/policy.flat"
}

task_result() {
  {
    printf '%s %s\n' "$1" "$2"
    if [ -n "${4:-}" ]; then tail -c 150000 "$4"; elif [ -n "${3:-}" ]; then printf '%s\n' "$3"; fi
  } >"$ACCESS/done/$TICKET.new"
  mv -f "$ACCESS/done/$TICKET.new" "$ACCESS/done/$TICKET.result"
}

QUOTES='
  function closed(text, mark, from,  i, c) {
    for (i = from; i <= length(text); i++) {
      c = substr(text, i, 1)
      if (mark == "\"" && c == "\\") { i++; continue }
      if (c == mark) return 1
    }
    return 0
  }
  function named(line,  key, rest) {
    if (!match(line, /^[ \t]*(export[ \t]+)?[A-Za-z_][A-Za-z0-9_]*=/)) return ""
    key = substr(line, 1, RLENGTH - 1)
    sub(/^[ \t]*(export[ \t]+)?/, "", key)
    rest = substr(line, RLENGTH + 1)
    within = substr(rest, 1, 1)
    if ((within != "\"" && within != "\047") || closed(rest, within, 2)) within = ""
    return key
  }
'

settings_names() {
  awk "$QUOTES"'
    within != "" { if (closed($0, within, 1)) within = ""; next }
    { key = named($0); if (key != "" && !(key in seen)) { seen[key] = 1; print key } }
  ' "$1"
}

setting_line() {
  WANT=$2 awk "$QUOTES"'
    within != "" { if (wanted) held = held "\n" $0; if (closed($0, within, 1)) within = ""; next }
    { wanted = named($0) == ENVIRON["WANT"]; if (wanted) held = $0 }
    END { printf "%s", held }
  ' "$1"
}

settings_change() {
  awk -v changes="$2" "$QUOTES"'
    BEGIN {
      while ((getline line < changes) > 0) {
        if (substr(line, 1, 4) == "set ") { line = substr(line, 5); at = index(line, " "); key = substr(line, 1, at - 1); fresh[key] = substr(line, at + 1); order[++size] = key }
        else if (substr(line, 1, 7) == "remove ") gone[substr(line, 8)] = 1
      }
      key = ""
    }
    function put(text) {
      if (key in fresh) { if (!(key in written)) print fresh[key]; written[key] = 1 }
      else if (!(key in gone)) print text
    }
    within != "" { held = held "\n" $0; if (closed($0, within, 1)) { within = ""; put(held) } next }
    { key = named($0); if (key == "") print; else if (within == "") put($0); else held = $0 }
    END { if (within != "") put(held); for (i = 1; i <= size; i++) if (!(order[i] in written)) print fresh[order[i]] }
  ' "$1"
}

settings_read() {
  script=$(get "$TMP/profile.flat" settings/script)
  if [ -n "$script" ]; then
    own_script "$script" || return 1
    (cd "$APP" && run_with "$APP/$script" read) >"$1" 2>>"$LOG" </dev/null
  elif [ -f "$APP/.env" ]; then cat "$APP/.env" >"$1"
  else : >"$1"; fi
}

settings_write() {
  : >"$TMP/said"
  if [ -n "$script" ]; then (cd "$APP" && run_with "$APP/$script" write) <"$1" >"$TMP/said" 2>>"$LOG"
  else
    if [ -f "$APP/.env" ]; then cp -p "$APP/.env" "$STATE/env.last" || return 1; fi
    cat "$1" >"$APP/.env"
  fi
}

settings_tell() {
  touch "$STATE/access.tags"
  : >"$TMP/tags"
  while read -r name tag print; do
    if setting_line "$1" "$name" </dev/null >"$TMP/line" && [ -s "$TMP/line" ]; then
      if [ "$(sha256 "$TMP/line")" = "$print" ]; then printf '%s %s true\n' "$name" "$tag"; else printf '%s %s false\n' "$name" "$tag"; fi
    fi
  done <"$STATE/access.tags" >"$TMP/tags"
  settings_names "$1" >"$TMP/names" || return 1
  awk -v tags="$TMP/tags" -v at="$(now_utc)" '
    BEGIN { while ((getline line < tags) > 0) { split(line, part, " "); tag[part[1]] = part[2]; same[part[1]] = part[3] } printf "{\"names\":{" }
    { printf "%s\"%s\":{", (shown++ ? "," : ""), $1; if (($1 in tag) && tag[$1] != "-") printf "\"tag\":\"%s\",\"same\":%s", tag[$1], same[$1]; printf "}" }
    END { printf "},\"at\":\"%s\"}\n", at }
  ' "$TMP/names" >"$ACCESS/settings.new" && mv -f "$ACCESS/settings.new" "$ACCESS/settings.json"
}

run_with() {
  hand_over "$(conf version)" "$(conf version)"
  umask "$USUAL"
  # shellcheck disable=SC2086
  if executable "$1"; then $KEEPER "$@"; else $KEEPER sh "$@"; fi
}

restart_product() {
  starter=$(get "$TMP/profile.flat" settings/restart)
  if [ -n "$starter" ]; then own_script "$starter" && (cd "$APP" && run_with "$APP/$starter")
  else
    FROM=$(conf version)
    TO=$FROM
    FILES=''
    BACKUP=''
    start_all "$(conf start)"
  fi
}

wait_for_turn() {
  end=$(($(date +%s) + 600))
  until mkdir "$STATE/lock" 2>/dev/null; do
    if [ ! -s "$STATE/lock/pid" ]; then sleep 1; fi
    if ! still_runs "$(cat "$STATE/lock/pid" 2>/dev/null)"; then rm -rf "$STATE/lock"; continue; fi
    if [ "$(date +%s)" -ge "$end" ]; then return 1; fi
    sleep 3
  done
  LOCKED=yes
  command_of "$$" >"$STATE/lock/command"
  printf '%s' "$$" >"$STATE/lock/pid"
}

leave_turn() {
  rm -rf "$STATE/lock"
  LOCKED=no
}

is_setting() {
  printf '%s' "$1" | grep -Eq '^[A-Za-z_][A-Za-z0-9_]{0,127}$'
}

keeps_setting() {
  if printf '%s' "$1" | grep -Eq '^(COMPOSE_.*|DOCKER_.*|LD_.*|BASH.*|SHELLOPTS|PATH|IFS|ENV|PS[0-4]|HOME|SHELL|PROMPT_COMMAND|NODE_OPTIONS)$'; then return 0; fi
  awk -F '\t' -v name="$1" '$1 ~ /^settings\/fixed\/[0-9]+$/ && $2 == name { found = 1 } END { exit !found }' "$TMP/profile.flat"
}

is_plain_line() {
  [ "$(wc -l <"$2")" -eq 0 ] || return 1
  grep -Eq "^$1=([A-Za-z0-9_./:@%+,=-]*|'[^']*'|\"([^\"\\\\\$\`]|\\\\[\"\\\\\$\`nr])*\")\$" "$2"
}

composed() {
  settings=$1
  listed | HERE=$APP ALSO=$ALIAS CHOSEN=$(conf members) awk "$MEMBER"'member() && $12 != "" && !seen[$12]++ { print (here() ? "" : $11) "|" $12 }' >"$TMP/composed"
  if [ ! -s "$TMP/composed" ]; then echo '|' >"$TMP/composed"; fi
  while IFS='|' read -r theirs rest; do
    set --
    if [ -n "$theirs" ] && [ -f "$theirs/.env" ]; then set -- --env-file "$theirs/.env"; fi
    while [ -n "$rest" ]; do
      set -- "$@" -f "${rest%%,*}"
      case $rest in *,*) rest=${rest#*,} ;; *) rest='' ;; esac
    done
    (cd "$APP" && docker compose --profile '*' "$@" --env-file "$settings" config --format json </dev/null) || return 1
  done <"$TMP/composed"
}

FREE='^/(environment|scale|restart|stop_grace_period|cpus|cpu_shares|mem_limit|mem_reservation|memswap_limit|shm_size|deploy/replicas|deploy/resources/(limits|reservations)/(cpus|memory|pids)|ports/-/published)$'

structure() {
  composed "$1" >"$TMP/composed.json" 2>>"$LOG" || return 1
  FREE=$FREE awk '
    BEGIN { skip = -1; free = ENVIRON["FREE"] }
    {
      match($0, /^ */)
      level = RLENGTH / 2
      line = substr($0, RLENGTH + 1)
      sub(/,$/, "", line)
      if (skip >= 0) { if (level <= skip && line ~ /^[]}]/) skip = -1; next }
      name = "-"
      if (match(line, /^"([^"\\]|\\.)*": /)) name = substr(line, 2, RLENGTH - 4)
      at[level] = name
      path = ""
      for (i = 3; i <= level; i++) path = path "/" at[i]
      if (level >= 3 && at[1] == "services" && path ~ free) { if (line ~ /[[{]$/) skip = level; next }
      print (level >= 3 && at[1] == "services" ? at[2] " (" at[3] ")" : at[1]) "\t" path "\t" line
    }
  ' "$TMP/composed.json"
}

only_values() {
  if [ "$(get "$TMP/profile.flat" settings/compose)" = false ] || ! uses_docker; then return 0; fi
  if ! composes && ! listed | HERE=$APP ALSO=$ALIAS CHOSEN=$(conf members) awk "$MEMBER"'member() && $12 != "" { found = 1 } END { exit !found }'; then
    REASON='The product is not run by Docker Compose here, so this server cannot tell what a setting changes. The release has to say it: "settings": {"compose": false} in access/profile.json.'
    return 1
  fi
  awk -F '\t' '$1 ~ /^settings\/structural\/[0-9]+$/ { print $2 }' "$TMP/profile.flat" >"$TMP/structural"
  awk -v list="$TMP/structural" 'BEGIN { while ((getline name < list) > 0) named[name] = 1 } !($2 in named)' "$TMP/changes" >"$TMP/changes.plain"
  if ! settings_change "$TMP/before.env" "$TMP/changes.plain" >"$TMP/checked.env" || ! structure "$TMP/before.env" >"$TMP/before.shape" || ! structure "$TMP/checked.env" >"$TMP/checked.shape"; then
    REASON='Docker Compose cannot read the settings with this change, so nothing was changed. The log on this server says why.'
    return 1
  fi
  if cmp -s "$TMP/before.shape" "$TMP/checked.shape"; then return 0; fi
  REASON="Only the environment, the limits and the ports of the services can be changed from outside. This would also change: $({ awk 'NR == FNR { known[$0] = 1; next } !($0 in known)' "$TMP/before.shape" "$TMP/checked.shape"; awk 'NR == FNR { known[$0] = 1; next } !($0 in known)' "$TMP/checked.shape" "$TMP/before.shape"; } | cut -f 1 | sort -u | head -n 5 | awk 'NR > 1 { printf ", " } { printf "%s", $0 }'). Change it on this server."
  return 1
}

work_settings() {
  : >"$TMP/changes"
  : >"$TMP/marks"
  while read -r what name body tag; do
    case $what in
      kind | by) continue ;;
      set | remove) ;;
      *) task_result failed 1 'The change cannot be read.'; return 0 ;;
    esac
    is_setting "$name" || { task_result failed 1 'The name of a setting cannot be read.'; return 0; }
    if keeps_setting "$name"; then task_result failed 1 "$name can be changed only on this server."; return 0; fi
    if [ "$what" = remove ]; then
      printf 'remove %s\n' "$name" >>"$TMP/changes"
      continue
    fi
    printf '%s' "$body" | unbase64 >"$TMP/line"
    is_plain_line "$name" "$TMP/line" || { task_result failed 1 "The value of $name cannot be read."; return 0; }
    printf '%s' "$tag" | grep -Eq '^[A-Za-z0-9_-]{1,64}$' || tag=-
    { printf 'set %s ' "$name"; cat "$TMP/line"; printf '\n'; } >>"$TMP/changes"
    printf '%s %s %s\n' "$name" "$tag" "$(sha256 "$TMP/line")" >>"$TMP/marks"
  done <"$TMP/turn.task"
  [ -s "$TMP/changes" ] || { task_result failed 1 'There is nothing to change.'; return 0; }
  wait_for_turn || { task_result failed 1 'The script on this server is busy with something else.'; return 0; }
  open_log access-settings
  if ! settings_read "$TMP/before.env" || ! settings_change "$TMP/before.env" "$TMP/changes" >"$TMP/after.env"; then
    leave_turn
    task_result failed 1 'The settings of this server cannot be read.'
    return 0
  fi
  if ! only_values; then
    leave_turn
    task_result failed 1 "$REASON"
    return 0
  fi
  containers >"$TMP/were"
  troubled <"$TMP/were" | cut -d '|' -f 2 | sort -u >"$TMP/were.bad"
  pulse=$(conf health_url)
  answers "$pulse" || pulse=''
  good=yes
  reason=''
  alike=no
  if cmp -s "$TMP/before.env" "$TMP/after.env"; then alike=yes; fi
  if [ "$alike" = no ] || [ -f "$ACCESS/unsettled" ]; then
    hold_on
    : >"$ACCESS/unsettled"
    if [ "$alike" = no ] && ! settings_write "$TMP/after.env"; then
      good=no
      reason=$(plain "$(head -n 1 "$TMP/said")" 300)
      reason=${reason:-The settings could not be written.}
      if settings_read "$TMP/held.env" && cmp -s "$TMP/before.env" "$TMP/held.env"; then good=as_before; fi
    elif grep -q '|running|' "$TMP/were"; then
      who=''
      if ! restart_product >>"$LOG" 2>&1 </dev/null; then
        good=no
        reason='The services could not be started with the new settings.'
        look_for_ill "$TMP/were.bad"
        who=$(ill_names '^Created|health: starting|^Exited [(](0|130|137|143)[)]')
      elif ! healthy 180 '' 60 "$TMP/were.bad"; then
        good=no
        reason='No service of the product is running with the new settings.'
        who=$(ill_names)
      elif ! healthy 120 "$pulse" 60 "$TMP/were.bad"; then
        good=no
        reason='The health address of the product does not answer with the new settings.'
        who=$(ill_names)
      fi
      if [ -n "$who" ]; then reason="Not healthy with the new settings: $who."; fi
    fi
    if [ "$good" = no ]; then
      keep_evidence '' 2>/dev/null
      if settings_write "$TMP/before.env" && { ! grep -q '|running|' "$TMP/were" || { restart_product >>"$LOG" 2>&1 </dev/null && healthy 180 "$pulse" 60 "$TMP/were.bad"; }; }; then good=returned; fi
    fi
  fi
  if [ "$good" != no ]; then rm -f "$ACCESS/unsettled"; fi
  if [ "$good" = yes ]; then
    touch "$STATE/access.tags"
    { awk 'NR == FNR { gone[$2] = 1; next } !($1 in gone)' "$TMP/changes" "$STATE/access.tags"; cat "$TMP/marks"; } >"$STATE/access.tags.new" && mv -f "$STATE/access.tags.new" "$STATE/access.tags"
    settings_tell "$TMP/after.env"
    task_result 'done' 0 ''
  else
    case $good in as_before) code=1 ;; returned) code=2 ;; *) code=3 ;; esac
    task_result failed "$code" "$reason"
  fi
  leave_turn
}

work_command() {
  name=$(sed -n 's/^name //p' "$TMP/turn.task" | head -n 1)
  total=$(count "$TMP/profile.flat" commands)
  spot=''
  at=0
  while [ "$at" -lt "$total" ]; do
    if [ "$(get "$TMP/profile.flat" "commands/$at/name")" = "$name" ]; then spot=commands/$at; fi
    at=$((at + 1))
  done
  program=$(get "$TMP/profile.flat" "${spot:--}/run")
  if [ -z "$spot" ] || ! own_script "$program"; then task_result failed 1 'This command does not exist on this server.'; return 0; fi
  set -- "$APP/$program"
  at=0
  while IFS= read -r line; do
    case $line in 'arg '*) ;; *) continue ;; esac
    value=$(printf '%s' "${line#arg }" | unbase64; printf x)
    value=${value%x}
    pattern=$(printf '%b' "$(get "$TMP/profile.flat" "$spot/args/$at/pattern")")
    if [ -z "$pattern" ]; then pattern='[A-Za-z0-9._:-]{1,80}'; fi
    if [ "$(printf '%s' "$value" | wc -l)" -ne 0 ] || ! printf '%s\n' "$value" | grep -Eqx -- "$pattern"; then task_result failed 1 'A value of the command is not allowed.'; return 0; fi
    set -- "$@" "$value"
    at=$((at + 1))
  done <"$TMP/turn.task"
  if [ "$at" -ne "$(count "$TMP/profile.flat" "$spot/args")" ]; then task_result failed 1 'A value of the command is missing.'; return 0; fi
  wait_for_turn || { task_result failed 1 'The script on this server is busy with something else.'; return 0; }
  limit=$(get "$TMP/profile.flat" "$spot/seconds")
  limit=${limit:-900}
  if command -v timeout >/dev/null 2>&1; then KEEPER="timeout -k 10 $limit"; fi
  began=$(date +%s)
  (cd "$APP" && run_with "$@") >"$TMP/output" 2>&1 </dev/null
  code=$?
  case $code in
    124 | 137 | 143)
      if [ -n "$KEEPER" ] && [ $(($(date +%s) - began)) -ge "$limit" ]; then
        code=124
        printf '\nStopped after %s seconds.\n' "$limit" >>"$TMP/output"
      fi
      ;;
  esac
  KEEPER=''
  leave_turn
  if [ "$code" -eq 0 ]; then task_result 'done' 0 '' "$TMP/output"; else task_result failed "$code" '' "$TMP/output"; fi
}

work_names() {
  LOG=$TMP/names.log
  if settings_read "$TMP/now.env" && settings_tell "$TMP/now.env"; then task_result 'done' 0 ''; else task_result failed 1 'The settings of this server cannot be read.'; fi
}

work_task() {
  TICKET=$1
  file=$TMP/turn.task
  if ! printf '%s' "$TICKET" | grep -Eq '^[a-f0-9]{24}$' || [ -L "$file" ] || [ ! -f "$file" ] || [ "$(wc -c <"$file")" -gt 2000000 ]; then return 0; fi
  if [ -n "$(find "$file" -mmin +15)" ]; then task_result failed 1 'This waited too long on the server and was not started.'; return 0; fi
  kind=$(sed -n '1s/^kind //p' "$file")
  read_profile
  case $kind in
    names | settings) wanted=settings ;;
    command) wanted=commands ;;
    *) task_result failed 1 'This task is not known.'; return 0 ;;
  esac
  access_allows "$wanted" || { task_result failed 1 'This is not allowed on this server.'; return 0; }
  "work_$kind"
}

stay_in_memory() {
  find /dev/shm -maxdepth 1 -name 'onprem.*' -mmin +1440 -exec rm -rf {} + 2>/dev/null
  if [ -d /dev/shm ] && [ -w /dev/shm ] && place=$(mktemp -d /dev/shm/onprem.XXXXXXXX 2>/dev/null); then
    rm -rf "$TMP"
    TMP=$place
  fi
}

cut_short() {
  find "$ACCESS/work" -type f -name '*.task' "$@" >"$TMP/left" 2>/dev/null
  while IFS= read -r left; do
    TICKET=${left##*/}
    TICKET=${TICKET%.task}
    task_result failed 4 'The script was interrupted while it worked on this.'
    rm -f "$left"
  done <"$TMP/left"
}

access_work() {
  as_root
  access_open || return 0
  stay_in_memory
  if ! mkdir "$STATE/access.turn" 2>/dev/null; then
    holder=$(cat "$STATE/access.turn/pid" 2>/dev/null)
    if still_runs "$holder" "$STATE/access.turn"; then
      sleep 2
      return 0
    fi
    rm -rf "$STATE/access.turn"
    mkdir "$STATE/access.turn" 2>/dev/null || return 0
  fi
  TURN=$STATE/access.turn
  command_of "$$" >"$TURN/command"
  printf '%s' "$$" >"$TURN/pid"
  cut_short
  waiting=$(queue)
  over=$(date +%s)
  if [ "${1:-}" = stay ]; then over=$((over + 56)); fi
  while :; do
    took=no
    find "$waiting" ! -path "$waiting" -name '.*' -prune -exec rm -rf {} + 2>/dev/null
    for task in "$waiting"/*; do
      [ -e "$task" ] || [ -L "$task" ] || continue
      ticket=${task##*/}
      case $ticket in
        *.task)
          took=yes
          rm -rf "$ACCESS/work/$ticket" "$TMP/turn.task"
          : >"$ACCESS/work/$ticket"
          if mv "$task" "$TMP/turn.task"; then work_task "${ticket%.task}"; else rm -rf "$task"; fi
          rm -rf "$ACCESS/work/$ticket" "$TMP/turn.task"
          ;;
        *) if [ -n "$(find "$task" -prune -mmin +2)" ]; then rm -rf "$task"; else sleep 1; fi ;;
      esac
    done
    if [ "$took" = no ] && [ "$(date +%s)" -ge "$over" ]; then break; fi
    if [ "$took" = no ]; then sleep 2; fi
  done
  find "$ACCESS/done" -type f -mmin +1440 -exec rm -f {} + 2>/dev/null
  return 0
}

cmd_access() {
  verb=${1:-}
  if [ $# -gt 0 ]; then shift; fi
  need openssl awk
  open_state
  NAME=$(unit_name)-access
  case $verb in
    '') access_show ;;
    enable) access_enable ;;
    disable) access_disable ;;
    allow | deny | until | console | pause | resume | hide | show) access_change "$verb" "$@" ;;
    log)
      as_root
      need_access
      present_runner
      printf '%s' "${1:-50}" | grep -Eq '^[0-9]{1,5}$' || die 'Usage: access log [50]' 'Kullanım: access log [50]'
      agent_once log "${1:-50}"
      ;;
    work) access_work "$@" ;;
    *) die 'Usage: access [enable|disable|allow|deny|until|console|pause|resume|hide|show|log]' 'Kullanım: access [enable|disable|allow|deny|until|console|pause|resume|hide|show|log]' ;;
  esac
}

forget_change() {
  conf_set change ''
  rm -rf "$STATE/present" "$STATE/backup/$(conf version)/open"
}

cmd_set_version() {
  open_state
  is_version "${1:-}" || die 'Name a version such as 1.5.0.' '1.5.0 gibi bir sürüm belirtin.'
  lock
  held=$(conf version)
  if [ "$held" = "$1" ]; then
    forget_change
    say "Version $1 is recorded already." "$1 sürümü zaten kayıtlı."
    return 0
  fi
  if [ -n "$held" ] && [ "$FORCE" = no ]; then die "Version $held is recorded already. Add --force to change it." "$held sürümü zaten kayıtlı. Değiştirmek için --force ekleyin."; fi
  conf_set version "$1" health_url '' previous '' previous_url ''
  forget_change
  note_status
  say "Recorded: $1" "Kaydedildi: $1"
  report_now || true
}

cmd_rollback() {
  need openssl awk tar
  open_state
  lock
  if [ "$(conf change)" = upgrade ]; then undo_upgrade; else go_back; fi
}

cmd_pack() {
  [ $# -eq 1 ] || die 'Usage: pack <package.tar>' 'Kullanım: pack <paket.tar>'
  need openssl awk tar
  file=$1
  open_package "$file"
  folder=$TMP/package
  [ -s "$folder/release.json" ] || die 'This package has no release.' 'Bu pakette sürüm yok.'
  FLAT=$TMP/pack.flat
  flatten "$folder/release.json" >"$FLAT" || die 'The release cannot be read.' 'Sürüm okunamadı.'
  total=$(count "$FLAT" images)
  if [ "$total" -eq 0 ]; then say "This release has no images to add. Carry $file to the server as it is." "Bu sürümde eklenecek imaj yok. $file dosyasını sunucuya olduğu gibi taşıyın."; return 0; fi
  need docker
  docker buildx version >/dev/null 2>&1 || die 'docker buildx is needed to pack images.' 'İmajları paketlemek için docker buildx gerekli.'
  mkdir -p "$folder/images"
  system=${PLATFORM%%/*}
  chip=$(printf '%s' "$PLATFORM" | cut -d / -f 2)
  set --
  at=0
  while [ "$at" -lt "$total" ]; do
    name=$(get "$FLAT" "images/$at/name")
    ref=$(get "$FLAT" "images/$at/ref")
    digest=$(get "$FLAT" "images/$at/digest")
    tag=$(get "$FLAT" "images/$at/tag")
    at=$((at + 1))
    [ -n "$tag" ] || die "The image $name has no tag in the release, so it cannot be packed." "$name imajının sürümde etiketi yok; paketlenemez."
    say "$name  $ref:$tag"
    docker buildx imagetools inspect --raw "$ref@$digest" >"$folder/images/$name.json" 2>"$TMP/pack.err" || die "$name cannot be read: $(head -n 1 "$TMP/pack.err")" "$name okunamadı: $(head -n 1 "$TMP/pack.err")"
    [ "sha256:$(sha256 "$folder/images/$name.json")" = "$digest" ] || die "$name does not match its digest." "$name özetiyle eşleşmiyor."
    flatten "$folder/images/$name.json" >"$TMP/image.flat" || die "$name cannot be read." "$name okunamadı."
    if [ "$(count "$TMP/image.flat" manifests)" -gt 0 ]; then
      inner=$(awk -F '\t' -v os="$system" -v chip="$chip" '
        $1 ~ /^manifests\/[0-9]+\// { split($1, part, "/"); field = substr($1, length(part[1]) + length(part[2]) + 3); held[part[2], field] = $2; if (part[2] + 1 > size) size = part[2] + 1 }
        END { for (i = 0; i < size; i++) if (held[i, "platform/os"] == os && held[i, "platform/architecture"] == chip) { print held[i, "digest"]; exit } }' "$TMP/image.flat")
      [ -n "$inner" ] || die "$name is not built for $PLATFORM." "$name, $PLATFORM için derlenmemiş."
      docker buildx imagetools inspect --raw "$ref@$inner" >"$folder/images/$name.platform.json" 2>"$TMP/pack.err" || die "$name cannot be read." "$name okunamadı."
    fi
    docker pull -q --platform "$PLATFORM" "$ref@$digest" >/dev/null 2>"$TMP/pack.err" || die "$name cannot be pulled: $(head -n 1 "$TMP/pack.err")" "$name çekilemedi: $(head -n 1 "$TMP/pack.err")"
    docker tag "$ref@$digest" "$ref:$tag" || exit 1
    set -- "$@" "$ref:$tag"
  done
  docker save -o "$folder/images.tar" "$@" || die 'The images cannot be saved.' 'İmajlar kaydedilemedi.'
  out=${file%.tar}-images.tar
  (cd "$folder" && tar -cf "$TMP/out.tar" ./*) && mv "$TMP/out.tar" "$out" || die 'The package cannot be written.' 'Paket yazılamadı.'
  chmod 644 "$out"
  say "Carry $out to the server and run: sudo sh $ME upgrade --bundle $(basename "$out")" "$out dosyasını sunucuya taşıyın ve çalıştırın: sudo sh $ME upgrade --bundle $(basename "$out")"
  say 'Instead of upgrade, write install on an empty server, or rollback to go back to this version.' 'Boş bir sunucuda upgrade yerine install, bu sürüme geri dönmek için rollback yazın.'
}

COMMAND=''
FRESH=no
ALIAS=''
VERSION=''
BUNDLE=''
SERVER=''
EXPECT=''
PLATFORM=linux/amd64
ALLOW=''
UNTIL=''
SERVICES=''
CHOSEN=''
REST=''
WORDS=''
case ${LANG:-} in tr*) SPOKEN=tr ;; esac

ARG1=''
ARG2=''
while [ $# -gt 0 ]; do
  case $1 in
    --app | --version | --bundle | --server | --services | --key | --platform | --allow | --until)
      [ $# -ge 2 ] || die "$1 needs a value." "$1 bir değer ister."
      case $1 in
        --app) APP=$2 ;;
        --version) VERSION=${2#v} ;;
        --bundle) BUNDLE=$2 ;;
        --server) SERVER=$2 ;;
        --services) SERVICES="$SERVICES $2" ;;
        --key) EXPECT="$EXPECT $(printf '%s' "$2" | sed 's/^[Ss][Hh][Aa]256//' | tr 'A-F' 'a-f' | tr -cd '0-9a-f')" ;;
        --platform) PLATFORM=$2 ;;
        --allow) ALLOW=$(printf '%s' "$2" | tr -c 'a-z,' ' ') ;;
        --until) UNTIL=$2 ;;
      esac
      shift 2
      ;;
    --yes | -y) YES=yes; shift ;;
    --force) FORCE=yes; shift ;;
    --quiet | -q) QUIET=yes; shift ;;
    --help | -h) usage; exit 0 ;;
    -*) die "Unknown option: $1" "Bilinmeyen seçenek: $1" ;;
    *)
      if [ -z "$COMMAND" ]; then COMMAND=$1
      elif [ "$COMMAND" = access ]; then
        printf '%s' "$1" | grep -Eqx '[A-Za-z0-9][A-Za-z0-9._:-]{0,99}' || die "$1 cannot be used here." "$1 burada kullanılamaz."
        REST="$REST $1"
      elif [ "$COMMAND" = services ]; then
        printf '%s' "$1" | grep -Eqx '[A-Za-z0-9*_][A-Za-z0-9*@:._-]{0,209}' || die "$1 cannot be used here." "$1 burada kullanılamaz."
        REST="$REST $1"
      elif [ -z "$WORDS" ]; then ARG1=$1; WORDS=1
      elif [ "$WORDS" = 1 ]; then ARG2=$1; WORDS=2
      else die "Too many words: $1" "Fazla sözcük: $1"; fi
      shift
      ;;
  esac
done

case $COMMAND in
  '' | help) usage; exit 0 ;;
  version) printf '%s\n' "$TOOL_VERSION"; exit 0 ;;
esac

open_tmp
case $WORDS in
  1) set -- "$ARG1" ;;
  2) set -- "$ARG1" "$ARG2" ;;
  *)
    set -f
    # shellcheck disable=SC2086
    set -- $REST
    set +f
    ;;
esac

case $COMMAND in
  place) cmd_place "$@" ;;
  enroll) cmd_enroll "$@" ;;
  setup) cmd_setup "$@" ;;
  check) cmd_check ;;
  status) cmd_status ;;
  licence | license) cmd_licence "$@" ;;
  upgrade) cmd_upgrade no "$@" ;;
  install) cmd_upgrade yes "$@" ;;
  rollback) cmd_rollback ;;
  report) cmd_report "$@" ;;
  allow-managed) cmd_managed "$@" ;;
  access) cmd_access "$@" ;;
  services) cmd_services "$@" ;;
  timer) cmd_timer "$@" ;;
  set-version) cmd_set_version "$@" ;;
  pack) cmd_pack "$@" ;;
  *) usage; exit 2 ;;
esac
