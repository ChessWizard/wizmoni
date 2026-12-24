#!/bin/sh
set -u
USUAL=$(umask)
umask 077
LC_ALL=C
COPYFILE_DISABLE=1
export LC_ALL COPYFILE_DISABLE

TOOL_VERSION=1.0.0
TOOL_NAME=wizmoni-onprem.sh
STATE_NAME=.wizmoni-onprem
SPOKEN=en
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

usage() {
  cat <<'EOF'
wizmoni-onprem.sh - licence, upgrades and health of one installation

Connected to the vendor:
  enroll <address> <code> [--version 1.5.0]   connect this server with a one-time code
  check                                       take a renewed licence, report the version and health
  timer on|off                                do that every five minutes
  allow-managed yes|no                        let the vendor start upgrades you approved

Without a connection:
  setup <package.tar> [--server name]         prepare this server from a package
  report [file]                               write a report file to send to the vendor
  pack <package.tar> [--platform linux/amd64] add the images, on a machine that reaches the registry

Every day:
  status                                      what is installed, licensed and available
  upgrade [version] [--bundle package.tar]    install the next version
  install [version] [--bundle package.tar]    first installation on an empty server
  rollback [--bundle package.tar]             go back to the previous version
  licence install <file> | licence show       install or show the licence
  set-version <version>                       say which version runs, when it is not known

Options: --app <folder> (default: this folder), --key <fingerprint> (trust only this release key),
         --yes, --force, --quiet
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
  TMP=$(mktemp -d 2>/dev/null || mktemp -d -t wizmoni) || die 'No temporary folder could be created.' 'Geçici klasör oluşturulamadı.'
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
  printf 'wizmoni-onprem:%s' "$id" | openssl dgst -sha256 -r | cut -c 1-32
}

containers() {
  docker ps -a --no-trunc --filter label=com.docker.compose.project.working_dir --format '{{.Label "com.docker.compose.project.working_dir"}}|{{.Label "com.docker.compose.oneoff"}}|{{.ID}}|{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}' 2>/dev/null |
    HERE=$APP ALSO=$ALIAS awk -F '|' '
      function within(place, folder) { return folder != "" && (place == folder || index(place, folder "/") == 1) }
      $2 != "True" && (within($1, ENVIRON["HERE"]) || within($1, ENVIRON["ALSO"])) { print $3 "|" $4 "|" $5 "|" $6 }'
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
  free=$(free_mb)
  printf '"tool":"%s","version":%s,"previous":%s,"machine":"%s","licence":%s,"managed":%s,"os":"%s","arch":"%s","docker":"%s","compose":"%s","diskFreeMb":%s,"memoryMb":%s,"services":[%s]' \
    "$TOOL_VERSION" "$(quoted "$(conf version)")" "$(quoted "$previous")" "$(machine)" "$(quoted "$(licence_serial)")" "$managed" \
    "$(plain "$name")" "$(plain "$(uname -m)" 40)" "$(plain "$(docker version -f '{{.Server.Version}}' 2>/dev/null)" 40)" "$(plain "$(docker compose version --short 2>/dev/null)" 40)" \
    "${free:-null}" "${memory:-null}" "$(services_json)"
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
  set -- -sS --max-time "${WAIT:-60}" --connect-timeout 15 -X "$method" -o "$out" -w '%{http_code}' -H 'Accept: application/json' -A "$TOOL_NAME/$TOOL_VERSION"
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
  [ ! -s "$STATE/lock/command" ] || [ "$(command_of "$1")" = "$(cat "$STATE/lock/command")" ]
}

lock() {
  if ! mkdir "$STATE/lock" 2>/dev/null; then
    holder=$(cat "$STATE/lock/pid" 2>/dev/null)
    if still_runs "$holder"; then
      if [ "$QUIET" = yes ]; then exit 0; fi
      die 'Another run of this tool is still working.' 'Bu aracın başka bir çalıştırması sürüyor.'
    fi
    rm -rf "$STATE/lock"
    mkdir "$STATE/lock" 2>/dev/null || die 'The state folder cannot be locked.' 'Durum klasörü kilitlenemedi.'
  fi
  LOCKED=yes
  command_of "$$" >"$STATE/lock/command"
  printf '%s' "$$" >"$STATE/lock/pid"
}

find_app() {
  if [ -n "$APP" ]; then
    [ -d "$APP" ] || die "The folder $APP does not exist." "$APP klasörü yok."
    ALIAS=$(cd "$APP" && pwd -L)
    APP=$(cd "$APP" && pwd -P)
  else
    here=$(cd "$(dirname "$0")" 2>/dev/null && pwd -P)
    ALIAS=$(pwd -L)
    APP=$(pwd -P)
    if [ -d "$here/$STATE_NAME" ]; then
      APP=$here
      ALIAS=$(cd "$(dirname "$0")" && pwd -L)
    fi
  fi
  STATE=$APP/$STATE_NAME
}

open_state() {
  find_app
  [ -f "$STATE/config" ] || die "This folder is not set up yet. Run enroll or setup first, or name the folder with --app." 'Bu klasör henüz hazırlanmadı. Önce enroll veya setup çalıştırın ya da klasörü --app ile belirtin.'
  language=$(conf language)
  if [ "$language" = tr ]; then SPOKEN=tr; fi
}

keep_tool() {
  source=$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")
  if [ "$source" != "$APP/$TOOL_NAME" ] && [ -f "$source" ]; then
    cp "$source" "$APP/$TOOL_NAME"
    chmod 755 "$APP/$TOOL_NAME"
  fi
}

remember() {
  flat=$1
  for field in id customer product name language; do
    text=$(printf '%b' "$(get "$flat" "installation/$field")")
    if [ "$field" = id ]; then conf_set installation "$text"; else conf_set "$field" "$text"; fi
  done
  if [ "$(conf language)" = tr ]; then SPOKEN=tr; fi
}

cmd_enroll() {
  [ $# -eq 2 ] || die 'Usage: enroll <address> <code>' 'Kullanım: enroll <adres> <kod>'
  need curl openssl awk tar docker
  find_app
  ADDRESS=${1%/}
  address_ok "$ADDRESS" || die 'The address must start with https://.' 'Adres https:// ile başlamalı.'
  code=$(printf '%s' "$2" | tr -cd 'A-Za-z0-9')
  if [ -n "$VERSION" ]; then is_version "$VERSION" || die "$VERSION is not a version such as 1.5.0." "$VERSION, 1.5.0 gibi bir sürüm değil."; fi
  [ -d "$STATE" ] || FRESH=yes
  mkdir -p "$STATE"
  chmod 700 "$STATE"
  lock
  if [ -n "$VERSION" ]; then conf_set version "$VERSION"; fi
  if [ -n "${HTTPS_PROXY:-${https_proxy:-}}" ]; then conf_set proxy "${HTTPS_PROXY:-${https_proxy:-}}"; fi
  if [ -n "${CURL_CA_BUNDLE:-}" ]; then conf_set ca "$CURL_CA_BUNDLE"; fi
  { printf '{"code":"%s","report":{' "$code"; report_json; printf '}}'; } >"$TMP/body"
  OPEN=yes
  if ! call POST enroll "$TMP/body"; then
    if [ "$FRESH" = yes ]; then rm -rf "$STATE"; LOCKED=no; fi
    die "The server could not be connected: $REASON" "Sunucu bağlanamadı: $REASON"
  fi
  OPEN=no
  flatten "$TMP/reply" >"$TMP/flat" || die 'The answer cannot be read.' 'Yanıt okunamadı.'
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
  say '' ''
  say "Keep it up to date by itself:   sudo sh $TOOL_NAME timer on" "Kendiliğinden güncel kalsın:      sudo sh $TOOL_NAME timer on"
  say "See what is available:          sudo sh $TOOL_NAME status" "Neler var, görün:                 sudo sh $TOOL_NAME status"
}

take_server() {
  conf_set server "$(get "$1" server/id)"
  conf_set server_name "$(printf '%b' "$(get "$1" server/name)")"
  conf_set role "$(get "$1" server/role)"
  told=$(get "$1" server/version)
  if [ -z "$(conf version)" ] && [ -n "$told" ] && is_version "$told" && [ -n "$(containers)" ]; then
    conf_set version "$told"
    say "Version $told is recorded here, as your vendor entered it. Correct it with: set-version <version> --force" "Sağlayıcınızın girdiği $told sürümü buraya kaydedildi. Düzeltmek için: set-version <sürüm> --force"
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
    say "The installed version is not known. Say it with: sudo sh $TOOL_NAME set-version 1.5.0" "Kurulu sürüm bilinmiyor. Şöyle belirtin: sudo sh $TOOL_NAME set-version 1.5.0"
  elif [ -n "$(conf planned_version)" ]; then show_plan
  elif [ -n "$offered" ]; then
    if [ -n "$security" ]; then say "Version $security is a security update." "$security bir güvenlik güncellemesidir."; fi
    say "Version $offered can be installed: sudo sh $TOOL_NAME upgrade" "$offered sürümü kurulabilir: sudo sh $TOOL_NAME upgrade"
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
  date -d "$1" '+%Y-%m-%d %H:%M' 2>/dev/null || printf '%s' "$1"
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
  containers | awk -F '|' 'NF >= 4 { printf "  %-28s %s\n", $2, $4 }'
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
  [ "$(get "$FLAT" format)" = 1 ] || die 'This release needs a newer version of this tool.' 'Bu sürüm, aracın daha yeni halini gerektiriyor.'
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
  for id in $(containers | awk -F '|' '$3 == "running" { print $1 }'); do
    docker inspect -f '{{.Config.Image}} {{.Image}}' "$id" 2>/dev/null
  done >"$TMP/running"
  while read -r ref held; do
    if [ -n "$held" ]; then keep_image "$ref" "$held"; fi
  done <"$TMP/running"
}

gone_images() {
  docker info >/dev/null 2>&1 </dev/null || return 0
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
  if sed 's#^\./##' "$TMP/list" | grep -Eq "^(\\.env\$|licence(/|\$)|\\$STATE_NAME(/|\$))"; then return 1; fi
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
  held=$(tool_version "$APP/$TOOL_NAME")
  if is_version "$held"; then
    is_version "$theirs" && [ "$(compare "$theirs" "$held")" = 1 ] || return 0
  fi
  cp "$1" "$APP/$TOOL_NAME.new" && chmod 755 "$APP/$TOOL_NAME.new" && mv -f "$APP/$TOOL_NAME.new" "$APP/$TOOL_NAME"
}

put_files() {
  origin=$1
  [ -d "$origin" ] || return 1
  (cd "$origin" && find . -type f) | sed 's#^\./##' >"$TMP/files"
  touch "$BACKUP/added"
  while IFS= read -r file; do
    if [ "$file" = "$TOOL_NAME" ]; then
      take_tool "$origin/$file" || return 1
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
  running=$(containers | awk -F '|' '$3 == "running" || $3 == "restarting" { print $1 }')
  [ -n "$running" ] || return 0
  # shellcheck disable=SC2086
  docker stop $running
}

start_all() {
  if [ -n "$1" ] && [ -f "$APP/$1" ]; then (cd "$APP" && run_script "$APP/$1" "${2:-}"); else (cd "$APP" && docker compose up -d); fi
}

run_script() {
  WIZMONI_APP=$APP WIZMONI_FROM=$FROM WIZMONI_TO=$TO WIZMONI_ROLE=$(conf role) WIZMONI_BUNDLE=${FILES:-} WIZMONI_BACKUP=${BACKUP:-}
  if [ "${2:-}" = back ]; then WIZMONI_FROM=$TO WIZMONI_TO=$FROM WIZMONI_BUNDLE=''; fi
  export WIZMONI_APP WIZMONI_FROM WIZMONI_TO WIZMONI_ROLE WIZMONI_BUNDLE WIZMONI_BACKUP
  umask "$USUAL"
  if executable "$1"; then "$1"; else sh "$1"; fi
}

troubled() {
  awk -F '|' 'NF >= 4 && ($4 ~ /\(unhealthy\)/ || $4 ~ /health: starting/ || $3 == "restarting" || $3 == "dead" || $3 == "created" || ($3 == "exited" && $4 !~ /Exited \(0\)/)) { print $1 "|" $2 "|" $4 }'
}

healthy() {
  seconds=$1
  url=$2
  end=$(($(date +%s) + seconds))
  while :; do
    containers >"$TMP/containers"
    if [ -s "$TMP/containers" ] && [ -z "$(troubled <"$TMP/containers")" ] && { [ -z "$url" ] || curl -fsS -o /dev/null --max-time 10 "$url" 2>/dev/null; }; then return 0; fi
    if [ "$STOPPED" = yes ] || [ "$(date +%s)" -ge "$end" ]; then return 1; fi
    sleep 3
  done
}

step_in_turkish() {
  case $1 in
    'Update the files') printf 'Dosyalar güncelleniyor' ;;
    'Start the new version') printf 'Yeni sürüm başlatılıyor' ;;
    *) printf '%s' "$1" ;;
  esac
}

report_now() {
  connected || return 1
  { printf '{'; report_json; printf '}'; } >"$TMP/body"
  call POST check "$TMP/body" && flatten "$TMP/reply" >"$TMP/flat" || return 1
  take_reply "$TMP/flat"
}

keep_evidence() {
  containers | troubled >"$TMP/troubled"
  while IFS='|' read -r id name status; do
    warn "  $name: $status"
    { printf '\n== %s: %s\n' "$name" "$status"; docker logs --tail 40 "$id"; docker inspect -f '{{if .State.Health}}{{range .State.Health.Log}}{{.Output}}{{end}}{{end}}' "$id" | tail -n 5; } >>"$LOG" 2>&1 </dev/null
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

  docker info >/dev/null 2>&1 || refuse docker 'Docker does not answer.' 'Docker yanıt vermiyor.'
  if [ -n "$(get "$FLAT" health/url)" ]; then need curl; fi
  space=$(get "$FLAT" needs/diskMb)
  free=$(free_mb)
  if [ -n "$space" ] && [ -n "$free" ] && [ "$free" -lt "$space" ]; then refuse disk "The release needs $space MB of free space; there are $free MB." "Sürüm $space MB boş alan istiyor; $free MB var."; fi
  if [ "$FORCE" = no ] && [ -n "$FROM" ] && [ "$(conf change)" != upgrade ] && ! healthy 1 ''; then
    if [ "$(containers | wc -l)" -gt 0 ]; then refuse health 'The system is not healthy now, so the upgrade was not started. Fix it first, or add --force.' 'Sistem şu an sağlıklı değil; yükseltme başlatılmadı. Önce düzeltin ya da --force ekleyin.'; fi
  fi
  if ! unpack_bundle "$folder"; then refuse files 'The files of this release cannot be verified. Nothing was changed.' 'Bu sürümün dosyaları doğrulanamadı. Hiçbir şey değiştirilmedi.'; fi
  FILES=$folder/files
  script=$(missing_script)
  if [ -n "$script" ]; then refuse files "The release runs $script, which is not among its files. Nothing was changed." "Bu sürüm $script betiğini çalıştırıyor ama dosyaları arasında böyle bir betik yok. Hiçbir şey değiştirilmedi."; fi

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
  else
    rm -rf "$BACKUP"
    mkdir -p "$BACKUP/files"
    if [ ! -f "$APP/.env" ]; then : >"$BACKUP/noenv"
    elif ! cp -p "$APP/.env" "$BACKUP/env"; then refuse disk 'The settings could not be backed up. Nothing was changed.' 'Ayarlar yedeklenemedi. Hiçbir şey değiştirilmedi.'; fi
    keep_running
    touch "$BACKUP/open"
  fi
  if [ -z "$FROM" ] || { [ "$ONEWAY" = yes ] && [ -s "$TMP/before" ]; }; then UNDO=no; fi
  STARTER=$(get "$FLAT" start)
  conf_set change upgrade change_state running change_to "$TO" change_run "$RUN" change_undo "$UNDO" change_past "$SAVED" change_start "$STARTER"

  began=$(date +%s)
  say 'Getting the images' 'İmajlar alınıyor'
  tell running 'Images' running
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
  tell running 'Images' 'done' "$(($(date +%s) - began))"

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
      say "$title: kept from the first try" "$title: ilk denemede alınan duruyor"
      tell running "$title" skipped
      continue
    fi
    say "$title" "$(step_in_turkish "$title")"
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
      if [ "$STOPPED" = no ]; then warn "The step \"$title\" failed with code $code." "\"$title\" adımı $code koduyla başarısız oldu."; fi
      go_wrong step "$code"
      return 1
    fi
    tell running "$title" 'done' "$took"
  done

  say 'Checking the health' 'Sağlık kontrol ediliyor'
  tell running 'Health' running
  began=$(date +%s)
  seconds=$(get "$FLAT" health/seconds)
  if ! healthy "${seconds:-180}" "$(get "$FLAT" health/url)"; then
    tell running 'Health' failed "$(($(date +%s) - began))"
    if [ "$STOPPED" = no ]; then
      warn 'The new version did not become healthy in time.' 'Yeni sürüm zamanında sağlıklı duruma gelmedi.'
      keep_evidence "$(get "$FLAT" health/url)"
    fi
    go_wrong health 1
    return 1
  fi
  tell running 'Health' 'done' "$(($(date +%s) - began))"

  take_new_keys
  back=no
  if [ "$ONEWAY" = no ] && [ "$UNDO" = yes ]; then back=yes; fi
  conf_set version "$TO" previous "$FROM" previous_start "$(conf start)" start "$STARTER" reversible "$back" offer_version '' planned_version '' change ''
  rm -f "$BACKUP/open"
  tidy
  tell 'done'
  note_status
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
  find "$STATE/log" -type f -name '*.log' -mtime +90 -exec rm -f {} + 2>/dev/null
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
    if start_all "${former:-$STARTER}" back >>"$LOG" 2>&1 </dev/null && healthy 180 ''; then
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
    if [ "$UNDO" = yes ] && [ ! -f "$BACKUP/open" ] && [ ! -d "$STATE/present" ] && healthy 1 ''; then conf_set change ''; fi
    return 0
  fi
  docker info >/dev/null 2>&1 || return 0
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
    keep_evidence ''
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
    keep_evidence ''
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
  docker info >/dev/null 2>&1 || refuse docker 'Docker does not answer.' 'Docker yanıt vermiyor.'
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
  conf_set change rollback change_state running change_to "$TO" change_run "$RUN" change_undo yes change_start "$STARTER"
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
  if { restore && start_all "${former:-$STARTER}"; } >>"$LOG" 2>&1 </dev/null && healthy 180 ''; then
    conf_set version "$TO" start "$former" previous '' previous_start '' reversible no change ''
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
    keep_evidence ''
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
  keep_evidence ''
  die "Version $FROM did not become healthy either. Look at the log and call your vendor." "$FROM sürümü de sağlıklı duruma gelmedi. Kayda bakın ve sağlayıcınızı arayın."
}

undo_upgrade() {
  FROM=$(conf version)
  TO=$(conf change_to)
  [ -n "$FROM" ] || die "The installation of $TO did not finish, and there is no earlier version. Run install again." "$TO kurulumu tamamlanmadı ve daha eski bir sürüm yok. install komutunu yeniden çalıştırın."
  [ "$(conf change_undo)" = yes ] || die "The upgrade to $TO did not finish, and it cannot be undone by going back. Run upgrade again, restore the backup the release took, or ask your vendor." "$TO yükseltmesi tamamlanmadı ve geri dönerek geri alınamaz. upgrade komutunu yeniden çalıştırın, sürümün aldığı yedeği geri yükleyin ya da sağlayıcınızla görüşün."
  docker info >/dev/null 2>&1 || die 'Docker does not answer.' 'Docker yanıt vermiyor.'
  confirm "The upgrade to $TO did not finish. Start $FROM again now?" "$TO yükseltmesi tamamlanmadı. $FROM sürümü şimdi yeniden başlatılsın mı?"
  open_log "back-$FROM"
  BACKUP=$STATE/backup/$FROM
  FILES=''
  STARTER=$(conf change_start)
  RUN=$(conf change_run)
  hold_on
  if ! bring_back; then
    tell failed '' '' '' '' interrupted
    keep_evidence ''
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
  need openssl awk tar docker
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
  need openssl awk tar docker
  find_app
  open_package "$1"
  [ -s "$TMP/package/installation.json" ] || die 'This is not a setup package.' 'Bu bir kurulum paketi değil.'
  flatten "$TMP/package/installation.json" >"$TMP/setup.flat" || die 'The package cannot be read.' 'Paket okunamadı.'
  [ "$(get "$TMP/setup.flat" kind)" = wizmoni-onprem-setup ] || die 'This is not a setup package.' 'Bu bir kurulum paketi değil.'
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
  save_keys "$TMP/setup.flat" licence
  keep_tool
  trust_release_keys "$TMP/setup.flat"
  say "$(conf name) is set up in $APP." "$(conf name), $APP içinde hazır."
  if [ -s "$TMP/package/licence.jwt" ]; then
    if newer_licence "$TMP/package/licence.jwt"; then licence_put "$TMP/package/licence.jwt"; fi
    say "Licence $(licence_serial) is installed." "$(licence_serial) lisansı kuruldu."
  fi
  note_status
}

cmd_report() {
  need openssl awk
  open_state
  place=$(plain "$(conf server_name)" 40)
  file=${1:-wizmoni-report-$(printf '%s' "${place:-server}" | tr -c 'A-Za-z0-9._-' '-')-$(date +%Y%m%d).json}
  { printf '{"kind":"wizmoni-onprem-report","installation":"%s","server":"%s","at":"%s",' "$(conf installation)" "$(conf server)" "$(now_utc)"; report_json; printf '}\n'; } >"$file" || die 'The file cannot be written.' 'Dosya yazılamadı.'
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
  unit=wizmoni-onprem-$(conf product)-$(printf '%s' "$APP" | openssl dgst -sha256 -r | cut -c 1-6)
  case ${1:-} in
    on)
      connected || die 'This server is not connected to the vendor.' 'Bu sunucu sağlayıcıya bağlı değil.'
      [ "$(id -u)" = 0 ] || die 'Run this with sudo.' 'Bunu sudo ile çalıştırın.'
      if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
        cat >"/etc/systemd/system/$unit.service" <<EOF
[Unit]
Description=Licence and upgrades of $(conf product)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
TimeoutStartSec=infinity
WorkingDirectory=$APP
ExecStart=/bin/sh "$APP/$TOOL_NAME" check --quiet --app "$APP"
EOF
        cat >"/etc/systemd/system/$unit.timer" <<EOF
[Unit]
Description=Licence and upgrades of $(conf product), every five minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
RandomizedDelaySec=45

[Install]
WantedBy=timers.target
EOF
        chmod 644 "/etc/systemd/system/$unit.service" "/etc/systemd/system/$unit.timer"
        systemctl daemon-reload && systemctl enable --now "$unit.timer" >/dev/null 2>&1 || die 'The timer could not be started.' 'Zamanlayıcı başlatılamadı.'
      elif [ -d /etc/cron.d ]; then
        printf 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n*/5 * * * * root /bin/sh "%s/%s" check --quiet --app "%s"\n' "$APP" "$TOOL_NAME" "$APP" >"/etc/cron.d/$unit"
        chmod 644 "/etc/cron.d/$unit"
      else die "There is no systemd or cron here. Run \"sh $TOOL_NAME check --quiet\" every five minutes yourself." "Burada systemd veya cron yok. \"sh $TOOL_NAME check --quiet\" komutunu her beş dakikada bir siz çalıştırın."; fi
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
  conf_set version "$1" previous ''
  forget_change
  note_status
  say "Recorded: $1" "Kaydedildi: $1"
  report_now || true
}

cmd_rollback() {
  need openssl awk tar docker
  open_state
  lock
  if [ "$(conf change)" = upgrade ]; then undo_upgrade; else go_back; fi
}

cmd_pack() {
  [ $# -eq 1 ] || die 'Usage: pack <package.tar>' 'Kullanım: pack <paket.tar>'
  need openssl awk tar docker
  file=$1
  open_package "$file"
  folder=$TMP/package
  [ -s "$folder/release.json" ] || die 'This package has no release.' 'Bu pakette sürüm yok.'
  FLAT=$TMP/pack.flat
  flatten "$folder/release.json" >"$FLAT" || die 'The release cannot be read.' 'Sürüm okunamadı.'
  docker buildx version >/dev/null 2>&1 || die 'docker buildx is needed to pack images.' 'İmajları paketlemek için docker buildx gerekli.'
  total=$(count "$FLAT" images)
  [ "$total" -gt 0 ] || die 'This release has no images.' 'Bu sürümde imaj yok.'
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
  say "Carry $out to the server and run: sudo sh $TOOL_NAME upgrade --bundle $(basename "$out")" "$out dosyasını sunucuya taşıyın ve çalıştırın: sudo sh $TOOL_NAME upgrade --bundle $(basename "$out")"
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
WORDS=''
case ${LANG:-} in tr*) SPOKEN=tr ;; esac

ARG1=''
ARG2=''
while [ $# -gt 0 ]; do
  case $1 in
    --app | --version | --bundle | --server | --key | --platform)
      [ $# -ge 2 ] || die "$1 needs a value." "$1 bir değer ister."
      case $1 in
        --app) APP=$2 ;;
        --version) VERSION=${2#v} ;;
        --bundle) BUNDLE=$2 ;;
        --server) SERVER=$2 ;;
        --key) EXPECT="$EXPECT $(printf '%s' "$2" | sed 's/^[Ss][Hh][Aa]256//' | tr 'A-F' 'a-f' | tr -cd '0-9a-f')" ;;
        --platform) PLATFORM=$2 ;;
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
  *) set -- ;;
esac

case $COMMAND in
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
  timer) cmd_timer "$@" ;;
  set-version) cmd_set_version "$@" ;;
  pack) cmd_pack "$@" ;;
  *) usage; exit 2 ;;
esac
