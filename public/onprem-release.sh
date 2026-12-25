#!/bin/sh
set -eu
umask 077
LC_ALL=C
export LC_ALL

TOOL=${0##*/}
TMP=''

usage() {
  printf '%s - sign a release in CI and publish it to your update server\n\n' "$TOOL"
  cat <<'EOF'
  keygen [--out release-key.pem]            create the key pair that signs releases
  prepare <release.json> [--version 1.6.0] [--files folder] [--add-key new.pub.pem] [--out dist]
                                            fill in the version (also for {version} in env), the day, the image
                                            digests and the bundle
  sign [--out dist] [--key release-key.pem | --signature file]
                                            write release.json.sig
  verify --public release-key.pub.pem [--out dist]
  publish --to https://updates.example.com [--out dist]

Environment:
  RELEASE_KEY     the private key (PEM), when --key is not given
  RELEASE_TOKEN   the publishing token of the product, for publish

prepare needs jq, and docker buildx when an image has no digest yet.
EOF
}

die() {
  printf '%s\n' "$1" >&2
  exit 1
}

clean_up() {
  if [ -n "$TMP" ]; then rm -rf "$TMP"; fi
}
trap clean_up EXIT

need() {
  for tool in "$@"; do command -v "$tool" >/dev/null 2>&1 || die "$tool is needed and was not found."; done
}

given() {
  value=$(printenv "RELEASE_$1" || :)
  if [ -z "$value" ]; then value=$(printenv "$(printf '%s' "${TOOL%.sh}" | tr '[:lower:]' '[:upper:]' | tr -c 'A-Z0-9' _)_$1" || :); fi
  printf '%s' "$value"
}

sha256() {
  openssl dgst -sha256 -r "$1" | cut -d ' ' -f 1
}

spki() {
  openssl pkey -pubin -in "$1" -outform DER | openssl base64 | tr -d '\n'
}

cmd_keygen() {
  key=${OUT:-release-key.pem}
  public=${key%.pem}.pub.pem
  [ ! -e "$key" ] || die "$key exists already; it was not overwritten."
  openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out "$key"
  chmod 600 "$key"
  openssl pkey -in "$key" -pubout -out "$public"
  chmod 644 "$public"
  printf '%s\n' "Private key: $key" "  Keep it in the secrets of your CI or in a key management service. Never put it on the update server or in a repository." "Public key:  $public" "  Add it to the product on the update server, under Keys." "Fingerprint: SHA256 $(openssl pkey -pubin -in "$public" -outform DER | openssl dgst -sha256 -r | cut -d ' ' -f 1)"
}

pack_files() {
  case $(tar --version 2>/dev/null) in
    *'GNU tar'*) tar --no-xattrs --owner=0 --group=0 --numeric-owner -czf "$1" -C "$2" . ;;
    bsdtar*) COPYFILE_DISABLE=1 tar --no-xattrs --uid 0 --gid 0 --uname root --gname root -czf "$1" -C "$2" . ;;
    *) tar -czf "$1" -C "$2" . ;;
  esac
}

cmd_prepare() {
  need jq openssl tar
  file=${1:-release.json}
  [ -f "$file" ] || die "The file $file does not exist."
  jq -e 'type == "object"' "$file" >/dev/null || die "$file is not a JSON object."
  mkdir -p "$OUT"
  cp "$file" "$TMP/release.json"
  edit() {
    jq "$@" "$TMP/release.json" >"$TMP/next.json"
    mv "$TMP/next.json" "$TMP/release.json"
  }
  edit '.format = 1'
  if [ -n "$VERSION" ]; then edit --arg version "${VERSION#v}" '.version = $version'; fi
  [ -n "$(jq -r '.version // ""' "$TMP/release.json")" ] || die 'The version is missing. Give it with --version 1.6.0.'
  edit --arg day "$(date -u +%Y-%m-%d)" 'if .released then . else .released = $day end'
  edit '(.version // "") as $version | .images = ((.images // []) | map(if has("tag") then . else . + { tag: $version } end))'
  edit '(.version // "") as $version | if .env then .env |= map_values(tostring | split("{version}") | join($version)) else . end'
  if [ -n "$FILES" ]; then [ -d "$FILES" ] || die "The folder $FILES does not exist."; fi
  jq -r '[(.steps // [])[].run, .start] | map(select(. != null)) | unique | .[]' "$TMP/release.json" >"$TMP/scripts" || die "The steps in $file cannot be read."
  while IFS= read -r script; do
    [ -n "$FILES" ] || die "The release runs $script. Give the folder that holds it with --files."
    [ -f "$FILES/$script" ] || die "The release runs $script, but the folder $FILES does not hold it."
  done <"$TMP/scripts"
  if [ -n "$FILES" ]; then
    pack_files "$OUT/bundle.tar.gz" "$FILES" || die "The folder $FILES cannot be packed."
    edit --arg sum "$(sha256 "$OUT/bundle.tar.gz")" '.bundle = { sha256: $sum }'
  else rm -f "$OUT/bundle.tar.gz"; fi
  if [ -n "$ADD_KEY" ]; then edit --arg spki "$(spki "$ADD_KEY")" '.keys = ((.keys // []) + [{ spki: $spki }] | unique)'; fi
  total=$(jq '.images | length' "$TMP/release.json")
  at=0
  while [ "$at" -lt "$total" ]; do
    ref=$(jq -r --argjson at "$at" '.images[$at].ref' "$TMP/release.json")
    tag=$(jq -r --argjson at "$at" '.images[$at].tag' "$TMP/release.json")
    if [ "$(jq -r --argjson at "$at" '.images[$at].digest // ""' "$TMP/release.json")" = '' ]; then
      need docker
      docker buildx imagetools inspect --raw "$ref:$tag" >"$TMP/image.json" || die "The digest of $ref:$tag cannot be read."
      [ -s "$TMP/image.json" ] || die "The digest of $ref:$tag cannot be read."
      edit --argjson at "$at" --arg digest "sha256:$(sha256 "$TMP/image.json")" '.images[$at].digest = $digest'
    fi
    printf '%s\n' "$ref:$tag  $(jq -r --argjson at "$at" '.images[$at].digest' "$TMP/release.json")"
    at=$((at + 1))
  done
  cp "$TMP/release.json" "$OUT/release.json"
  rm -f "$OUT/release.json.sig"
  chmod 644 "$OUT"/*
  printf '%s\n' "Prepared $(jq -r '.product + " " + .version' "$OUT/release.json") in $OUT."
}

cmd_sign() {
  need openssl
  [ -f "$OUT/release.json" ] || die "$OUT/release.json does not exist. Run prepare first."
  if [ -n "$SIGNATURE" ]; then cp "$SIGNATURE" "$TMP/sig"
  else
    if [ -z "$KEY" ]; then
      given KEY >"$TMP/key.pem"
      [ -s "$TMP/key.pem" ] || die 'Give the private key with --key or in RELEASE_KEY.'
      printf '\n' >>"$TMP/key.pem"
      KEY=$TMP/key.pem
    fi
    openssl dgst -sha256 -sign "$KEY" -out "$TMP/sig" "$OUT/release.json" 2>/dev/null || die 'The private key cannot be used.'
  fi
  openssl base64 -in "$TMP/sig" | tr -d '\n' >"$OUT/release.json.sig"
  printf '\n' >>"$OUT/release.json.sig"
  chmod 644 "$OUT/release.json.sig"
  printf '%s\n' "Signed $OUT/release.json."
}

cmd_verify() {
  need openssl
  [ -n "$PUBLIC" ] || die 'Give the public key with --public.'
  openssl base64 -d -in "$OUT/release.json.sig" >"$TMP/sig" 2>/dev/null || die 'The signature cannot be read.'
  if [ ! -s "$TMP/sig" ]; then { fold -w 64 "$OUT/release.json.sig"; printf '\n'; } | openssl base64 -d >"$TMP/sig" 2>/dev/null || die 'The signature cannot be read.'; fi
  openssl dgst -sha256 -verify "$PUBLIC" -signature "$TMP/sig" "$OUT/release.json" >/dev/null 2>&1 || die 'The signature does not match.'
  if [ -f "$OUT/bundle.tar.gz" ]; then grep -q "$(sha256 "$OUT/bundle.tar.gz")" "$OUT/release.json" || die 'The bundle is not the one in the release.'; fi
  printf '%s\n' 'The signature is valid.'
}

cmd_publish() {
  need curl openssl
  [ -n "$TO" ] || die 'Say where to publish with --to https://updates.example.com'
  case $TO in https://* | http://localhost* | http://127.0.0.1*) ;; *) die 'The address must start with https://.' ;; esac
  token=$(given TOKEN)
  [ -n "$token" ] || die 'Set RELEASE_TOKEN to the publishing token of the product.'
  [ -f "$OUT/release.json.sig" ] || die 'The release is not signed yet. Run sign first.'
  {
    printf '{"manifest":"'
    openssl base64 -in "$OUT/release.json" | tr -d '\n'
    printf '","signature":"'
    tr -d '\n\r ' <"$OUT/release.json.sig"
    printf '"'
    if [ -f "$OUT/bundle.tar.gz" ]; then
      printf ',"bundle":"'
      openssl base64 -in "$OUT/bundle.tar.gz" | tr -d '\n'
      printf '"'
    fi
    printf '}'
  } >"$TMP/body"
  status=$(printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS --max-time 300 -o "$TMP/reply" -w '%{http_code}' -H 'Content-Type: application/json' -A onprem-release --data-binary "@$TMP/body" -K - "${TO%/}/api/onprem/releases") || die 'The update server could not be reached.'
  cat "$TMP/reply"
  printf '\n'
  case $status in 2??) printf '%s\n' 'Published. It stays a draft until someone rolls it out there.' ;; *) exit 1 ;; esac
}

COMMAND=''
WORD=''
OUT=''
KEY=''
SIGNATURE=''
PUBLIC=''
VERSION=''
FILES=''
ADD_KEY=''
TO=''
while [ $# -gt 0 ]; do
  case $1 in
    --help | -h) usage; exit 0 ;;
    --*)
      [ $# -ge 2 ] || die "$1 needs a value."
      case $1 in
        --out) OUT=$2 ;;
        --key) KEY=$2 ;;
        --signature) SIGNATURE=$2 ;;
        --public) PUBLIC=$2 ;;
        --version) VERSION=$2 ;;
        --files) FILES=$2 ;;
        --add-key) ADD_KEY=$2 ;;
        --to) TO=$2 ;;
        *) die "Unknown option: $1" ;;
      esac
      shift 2
      ;;
    *)
      if [ -z "$COMMAND" ]; then COMMAND=$1; else WORD=$1; fi
      shift
      ;;
  esac
done

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t release)
if [ "$COMMAND" != keygen ]; then OUT=${OUT:-dist}; fi
case $COMMAND in
  keygen) need openssl; cmd_keygen ;;
  prepare) cmd_prepare ${WORD:+"$WORD"} ;;
  sign) cmd_sign ;;
  verify) cmd_verify ;;
  publish) cmd_publish ;;
  *) usage; [ -z "$COMMAND" ] || exit 2 ;;
esac
