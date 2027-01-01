#!/bin/sh
# wizmoni installer for Linux servers (Debian, Ubuntu and any other with Docker) and macOS.
#
# It takes compose.yaml and its companions from the image itself, writes .env, starts the
# console and waits until it answers. Run it again to upgrade or change a setting: .env,
# compose.override.yaml and the data volume are kept.
#
#   sh install.sh --help
set -eu

IMAGE=""
VERSION=""
DIR=""
PORT=""
URL=""
BASE_PATH_ARG=""
BASE_PATH_SET=0
BIND=""
DOMAIN=""
DATABASE=""
DATABASE_URL_ARG=""
CONVERSATIONS=""
OWNER_EMAIL_ARG=""
OWNER_NAME_ARG=""
DOCKER_SOCKET=0
INSTALL_DOCKER=0
START=1
ASSUME_YES=0
DEFAULT_IMAGE="chesswizard07/wizmoni"
PASSWORD_MIN=10

usage() {
  cat <<'EOF'
Usage: sh install.sh [options]

  --dir PATH            folder for the setup (default /opt/wizmoni as root, else ~/wizmoni)
  --image NAME          image repository (default chesswizard07/wizmoni)
  --version TAG         image tag, e.g. 0.1.0 (default latest; an upgrade keeps the current one)
  --port PORT           port on this host (default 3200)
  --url URL             address people open (default http://<this host>:<port><base path>);
                        an https:// address turns on secure cookies
  --base-path PATH      serve under PATH, e.g. /wizmoni behind a proxy shared with other
                        applications (/ for the root)
  --bind ADDRESS        address the port is published on (default 0.0.0.0; 127.0.0.1 behind
                        a proxy on this host)
  --domain NAME         serve https://NAME through Caddy with an automatic certificate
  --database MODE       embedded (default), postgres, timescaledb or external
  --database-url URL    the database for --database external
  --conversations WHERE where old messages of bots are kept: wizmoni (default, its own
                        database) or clickhouse (a container of its own, for tens of
                        millions of messages)
  --owner-email EMAIL   create the first owner; the password is asked for, or read from
                        WIZMONI_OWNER_PASSWORD
  --owner-name NAME     the owner's display name
  --docker-socket       let wizmoni read and scale Docker containers on this host
  --install-docker      install Docker Engine and Compose first (Debian and Ubuntu)
  --no-start            write the files only
  -y, --yes             do not stop for confirmations
  -h, --help            show this text
EOF
}

say() { printf 'wizmoni: %s\n' "$*"; }
die() { printf 'wizmoni: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --*=*)
      option="${1%%=*}"
      value="${1#*=}"
      shift
      set -- "$option" "$value" "$@"
      continue
      ;;
    --dir | --image | --version | --port | --url | --base-path | --bind | --domain | --database | --database-url | --conversations | --owner-email | --owner-name)
      [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
      case "$1" in
        --dir) DIR="$2" ;;
        --image) IMAGE="$2" ;;
        --version) VERSION="$2" ;;
        --port) PORT="$2" ;;
        --url) URL="$2" ;;
        --base-path) BASE_PATH_ARG="$2"; BASE_PATH_SET=1 ;;
        --bind) BIND="$2" ;;
        --domain) DOMAIN="$2" ;;
        --database) DATABASE="$2" ;;
        --database-url) DATABASE_URL_ARG="$2" ;;
        --conversations) CONVERSATIONS="$2" ;;
        --owner-email) OWNER_EMAIL_ARG="$2" ;;
        --owner-name) OWNER_NAME_ARG="$2" ;;
      esac
      shift 2
      ;;
    --docker-socket) DOCKER_SOCKET=1; shift ;;
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --no-start) START=0; shift ;;
    -y | --yes) ASSUME_YES=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done

case "$DATABASE" in
  '' | embedded | postgres | timescaledb) ;;
  external) [ -n "$DATABASE_URL_ARG" ] || die "--database external needs --database-url" ;;
  *) die "--database is embedded, postgres, timescaledb or external" ;;
esac
[ -z "$DATABASE_URL_ARG" ] || [ "$DATABASE" = external ] || die "--database-url goes with --database external"
case "$CONVERSATIONS" in '' | wizmoni | clickhouse) ;; *) die "--conversations is wizmoni or clickhouse" ;; esac
case "$PORT" in '' | *[!0-9]*) [ -z "$PORT" ] || die "--port must be a number" ;; esac
if [ "$BASE_PATH_SET" = 1 ]; then
  BASE_PATH_ARG="$(printf '%s' "$BASE_PATH_ARG" | sed -e 's#^/*##' -e 's#/*$##')"
  case "$BASE_PATH_ARG" in
    *[!A-Za-z0-9._~/-]* | *//*) die "--base-path may hold only letters, digits and . _ ~ - between slashes, e.g. /wizmoni" ;;
  esac
  [ -z "$BASE_PATH_ARG" ] || BASE_PATH_ARG="/$BASE_PATH_ARG"
fi

is_root() { [ "$(id -u)" = 0 ]; }

as_root() {
  if is_root; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    die "this step needs root: run the installer as root or with sudo"
  fi
}

has_tty() { (: </dev/tty) 2>/dev/null; }

confirm() {
  [ "$ASSUME_YES" = 1 ] && return 0
  has_tty || die "$1 Run again with --yes to go ahead."
  printf 'wizmoni: %s Continue? [y/N] ' "$1" >/dev/tty
  read -r answer </dev/tty || answer=""
  case "$answer" in y | Y | yes | YES) return 0 ;; *) die "stopped" ;; esac
}

ask_secret() {
  printf '%s' "$1" >/dev/tty
  stty -echo </dev/tty 2>/dev/null || true
  IFS= read -r secret </dev/tty || secret=""
  stty echo </dev/tty 2>/dev/null || true
  printf '\n' >/dev/tty
  printf '%s' "$secret"
}

random_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    od -An -tx1 -N24 /dev/urandom | tr -d ' \n'
  fi
}

os_release() {
  # shellcheck disable=SC1091
  (. /etc/os-release && eval "printf '%s' \"\${$1:-}\"")
}

install_docker() {
  [ -r /etc/os-release ] || die "cannot tell which system this is; install Docker by hand: https://docs.docker.com/engine/install/"
  system="$(os_release PRETTY_NAME)"
  distro=""
  case "$(os_release ID)" in
    debian) distro=debian ;;
    ubuntu) distro=ubuntu ;;
    *)
      case "$(os_release ID_LIKE)" in
        *ubuntu*) distro=ubuntu ;;
        *debian*) distro=debian ;;
      esac
      ;;
  esac
  [ -n "$distro" ] || die "--install-docker knows Debian and Ubuntu; for ${system:-this system} see https://docs.docker.com/engine/install/"
  codename="$(os_release VERSION_CODENAME)"
  if [ "$distro" = ubuntu ] && [ -n "$(os_release UBUNTU_CODENAME)" ]; then codename="$(os_release UBUNTU_CODENAME)"; fi
  [ -n "$codename" ] || die "cannot tell the release name of ${system:-this system}"
  say "installing Docker Engine and Compose from Docker's apt repository ($distro $codename)"
  as_root env DEBIAN_FRONTEND=noninteractive apt-get update -q
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q ca-certificates curl
  as_root install -m 0755 -d /etc/apt/keyrings
  as_root curl -fsSL "https://download.docker.com/linux/$distro/gpg" -o /etc/apt/keyrings/docker.asc
  as_root chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$(dpkg --print-architecture)" "$distro" "$codename" | as_root tee /etc/apt/sources.list.d/docker.list >/dev/null
  as_root env DEBIAN_FRONTEND=noninteractive apt-get update -q
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    as_root systemctl enable --now docker
  fi
}

if ! command -v docker >/dev/null 2>&1; then
  if [ "$INSTALL_DOCKER" = 1 ]; then
    install_docker
  else
    die "Docker is not installed. On Debian or Ubuntu run this again with --install-docker; otherwise see https://docs.docker.com/engine/install/ (Linux) or install Docker Desktop (macOS)."
  fi
fi

if ! problem="$(docker info 2>&1 >/dev/null)"; then
  case "$problem" in
    *"permission denied"*) die "$(id -un) may not use Docker: run with sudo, or join the docker group (sudo usermod -aG docker $(id -un), then sign in again)" ;;
    *) die "the Docker daemon does not answer: start it (sudo systemctl start docker, or open Docker Desktop) and run this again" ;;
  esac
fi
[ "$(docker info --format '{{.OSType}}' 2>/dev/null)" = linux ] || die "Docker runs Windows containers here; wizmoni needs Linux containers"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing: install the docker-compose-plugin package from Docker's repository (or run with --install-docker on Debian and Ubuntu)"

case "$URL" in
  "") ;;
  http://http://* | http://https://* | https://http://* | https://https://*) die "--url names the scheme twice ($URL): write it once, e.g. https://example.com/wizmoni" ;;
  http://?* | https://?*) ;;
  *) die "--url must start with http:// or https://, e.g. https://example.com/wizmoni" ;;
esac
case "$DOMAIN" in
  *://* | */*) die "--domain takes a host name only, e.g. status.example.com" ;;
esac

if [ -z "$DIR" ]; then
  if is_root; then DIR=/opt/wizmoni; else DIR="${HOME:-.}/wizmoni"; fi
fi
mkdir -p "$DIR"
cd "$DIR"
DIR="$(pwd)"

env_get() {
  [ -f .env ] || return 0
  KEY="$1" awk -v q="'" '
    BEGIN { key = ENVIRON["KEY"] }
    index($0, key "=") == 1 {
      value = substr($0, length(key) + 2)
      first = substr(value, 1, 1)
      if (length(value) >= 2 && (first == q || first == "\"") && substr(value, length(value), 1) == first) value = substr(value, 2, length(value) - 2)
      found = value
    }
    END { printf "%s", found }
  ' .env
}

env_set() {
  case "$2" in
    *[!A-Za-z0-9_./:@,+=-]*) line="$1='$(printf '%s' "$2" | sed "s/'/\\\\'/g")'" ;;
    *) line="$1=$2" ;;
  esac
  if grep -q "^$1=" .env 2>/dev/null; then
    KEY="$1" LINE="$line" awk '
      BEGIN { key = ENVIRON["KEY"]; line = ENVIRON["LINE"] }
      index($0, key "=") == 1 { if (!done) print line; done = 1; next }
      { print }
    ' .env >.env.new
  else
    { cat .env 2>/dev/null || true; printf '%s\n' "$line"; } >.env.new
  fi
  mv .env.new .env
  chmod 600 .env
}

profiles_with() {
  case ",$1," in
    *",$2,"*) printf '%s' "$1" ;;
    ,,) printf '%s' "$2" ;;
    *) printf '%s,%s' "$1" "$2" ;;
  esac
}

profiles_without() {
  printf '%s\n' "$1" | tr ',' '\n' | awk -v drop="$2" 'NF && $0 != drop' | paste -s -d , -
}

FIRST_INSTALL=1
[ -f .env ] && FIRST_INSTALL=0

[ -n "$IMAGE" ] || IMAGE="$(env_get WIZMONI_IMAGE)"
[ -n "$IMAGE" ] || IMAGE="$DEFAULT_IMAGE"
[ -n "$VERSION" ] || VERSION="$(env_get WIZMONI_VERSION)"
[ -n "$VERSION" ] || VERSION=latest
REF="$IMAGE:$VERSION"

say "pulling $REF"
docker pull "$REF" || die "cannot pull $REF: check the name and version, and run docker login first if the repository is private"

kit() { docker run --rm --entrypoint cat "$REF" "/opt/wizmoni/deploy/$1"; }
for file in compose.yaml Caddyfile clickhouse.xml .env.example install.sh; do
  kit "$file" >"$file.new" || die "cannot read $file from $REF"
  mv "$file.new" "$file"
done
if [ "$FIRST_INSTALL" = 1 ]; then
  cp .env.example .env
  chmod 600 .env
fi

PROFILES_BEFORE="$(env_get COMPOSE_PROFILES)"
PROFILES="$PROFILES_BEFORE"

env_set WIZMONI_IMAGE "$IMAGE"
env_set WIZMONI_VERSION "$VERSION"
[ -z "$PORT" ] || env_set WIZMONI_PORT "$PORT"
PORT="$(env_get WIZMONI_PORT)"
[ -n "$PORT" ] || PORT=3200
[ -z "$BIND" ] || env_set WIZMONI_BIND "$BIND"
[ "$BASE_PATH_SET" = 0 ] || env_set WIZMONI_BASE_PATH "$BASE_PATH_ARG"
BASE="$(env_get WIZMONI_BASE_PATH)"

if [ -n "$DOMAIN" ]; then
  env_set WIZMONI_DOMAIN "$DOMAIN"
  env_set WIZMONI_BIND 127.0.0.1
  env_set WIZMONI_SECURE_COOKIES true
  [ -n "$URL" ] || URL="https://$DOMAIN$BASE"
  PROFILES="$(profiles_with "$PROFILES" https)"
fi
if [ -z "$URL" ] && [ "$FIRST_INSTALL" = 1 ]; then
  HOST="$(hostname -I 2>/dev/null | awk '{ print $1 }' || true)"
  [ -n "$HOST" ] || HOST="$(ipconfig getifaddr en0 2>/dev/null || true)"
  [ -n "$HOST" ] || HOST=localhost
  URL="http://$HOST:$PORT$BASE"
fi
[ -z "$URL" ] || env_set WIZMONI_URL "$URL"
case "$URL" in https://*) env_set WIZMONI_SECURE_COOKIES true ;; esac

if [ -n "$DATABASE" ]; then
  PREVIOUS="embedded"
  case ",$PROFILES_BEFORE," in
    *,postgres,*) PREVIOUS="postgres" ;;
    *) [ -z "$(env_get DATABASE_URL)" ] || PREVIOUS="external" ;;
  esac
  CHOSEN="$DATABASE"
  [ "$CHOSEN" = timescaledb ] && CHOSEN=postgres
  if [ "$FIRST_INSTALL" = 0 ] && [ "$CHOSEN" != "$PREVIOUS" ]; then
    confirm "The database changes from $PREVIOUS to $DATABASE; the new one starts empty and the old data stays where it is."
  fi
  case "$DATABASE" in
    embedded)
      env_set DATABASE_URL ""
      PROFILES="$(profiles_without "$PROFILES" postgres)"
      ;;
    postgres | timescaledb)
      PASSWORD="$(env_get POSTGRES_PASSWORD)"
      [ -n "$PASSWORD" ] || PASSWORD="$(random_hex)"
      env_set POSTGRES_PASSWORD "$PASSWORD"
      env_set DATABASE_URL "postgresql://wizmoni:$PASSWORD@postgres:5432/wizmoni?schema=public"
      if [ "$DATABASE" = timescaledb ]; then
        env_set POSTGRES_IMAGE timescale/timescaledb:latest-pg17
      else
        env_set POSTGRES_IMAGE postgres:17-alpine
      fi
      PROFILES="$(profiles_with "$PROFILES" postgres)"
      ;;
    external)
      env_set DATABASE_URL "$DATABASE_URL_ARG"
      PROFILES="$(profiles_without "$PROFILES" postgres)"
      ;;
  esac
fi
case "$CONVERSATIONS" in
  clickhouse)
    PASSWORD="$(env_get CLICKHOUSE_PASSWORD)"
    [ -n "$PASSWORD" ] || PASSWORD="$(random_hex)"
    env_set CLICKHOUSE_PASSWORD "$PASSWORD"
    env_set WIZMONI_CONVERSATIONS_URL "http://wizmoni:$PASSWORD@clickhouse:8123/wizmoni"
    PROFILES="$(profiles_with "$PROFILES" clickhouse)"
    ;;
  wizmoni)
    case ",$PROFILES," in
      *,clickhouse,*) confirm "ClickHouse stops. Messages that moved there cannot be opened until it runs again: choose another place for every bot under Storage first, and wait until they are back." ;;
    esac
    env_set WIZMONI_CONVERSATIONS_URL ""
    PROFILES="$(profiles_without "$PROFILES" clickhouse)"
    ;;
esac
env_set COMPOSE_PROFILES "$PROFILES"

if [ "$DOCKER_SOCKET" = 1 ]; then
  if [ ! -f compose.override.yaml ]; then
    cat >compose.override.yaml <<'EOF'
# Changes of your own to compose.yaml; upgrades never replace this file.
services:
  wizmoni:
    volumes:
      # Lets wizmoni read and scale Docker containers on this host.
      - /var/run/docker.sock:/var/run/docker.sock
EOF
  elif ! grep -q docker.sock compose.override.yaml; then
    say "add - /var/run/docker.sock:/var/run/docker.sock under services.wizmoni.volumes in $DIR/compose.override.yaml"
  fi
fi

OWNER_PASSWORD_VALUE=""
if [ -n "$OWNER_EMAIL_ARG" ]; then
  OWNER_PASSWORD_VALUE="${WIZMONI_OWNER_PASSWORD:-}"
  if [ -z "$OWNER_PASSWORD_VALUE" ]; then
    has_tty || die "--owner-email needs a password: set WIZMONI_OWNER_PASSWORD, or run in a terminal"
    OWNER_PASSWORD_VALUE="$(ask_secret "Password for $OWNER_EMAIL_ARG (at least $PASSWORD_MIN characters): ")"
    AGAIN="$(ask_secret "Once more: ")"
    [ "$OWNER_PASSWORD_VALUE" = "$AGAIN" ] || die "the passwords differ"
  fi
  [ "${#OWNER_PASSWORD_VALUE}" -ge "$PASSWORD_MIN" ] || die "the password needs at least $PASSWORD_MIN characters"
fi

if [ "$START" = 0 ]; then
  say "files written to $DIR; start with: cd $DIR && docker compose up -d"
  exit 0
fi

for profile in $(printf '%s\n' "$PROFILES_BEFORE" | tr ',' ' '); do
  case ",$PROFILES," in
    *",$profile,"*) ;;
    *)
      case "$profile" in
        https) docker compose --profile https rm -sf caddy >/dev/null 2>&1 || true ;;
        postgres) docker compose --profile postgres rm -sf postgres >/dev/null 2>&1 || true ;;
        clickhouse) docker compose --profile clickhouse rm -sf clickhouse >/dev/null 2>&1 || true ;;
      esac
      ;;
  esac
done

wait_healthy() {
  container="$(docker compose ps -q wizmoni)"
  [ -n "$container" ] || die "the wizmoni container did not start; see: cd $DIR && docker compose logs wizmoni"
  printf 'wizmoni: waiting for the console to answer'
  tries=0
  while :; do
    state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}} {{.RestartCount}}' "$container" 2>/dev/null || echo "missing 0")"
    case "$state" in
      healthy*) printf '\n'; return 0 ;;
      unhealthy* | exited* | dead* | missing*) printf '\n'; die "the console is ${state% *}; see: cd $DIR && docker compose logs wizmoni" ;;
    esac
    [ "${state#* }" -lt 3 ] || { printf '\n'; die "the console keeps restarting; see: cd $DIR && docker compose logs wizmoni"; }
    tries=$((tries + 1))
    [ "$tries" -lt 120 ] || { printf '\n'; die "no answer after 10 minutes; see: cd $DIR && docker compose logs wizmoni"; }
    printf '.'
    sleep 5
  done
}

say "starting"
if [ -n "$OWNER_EMAIL_ARG" ]; then
  OWNER_EMAIL="$OWNER_EMAIL_ARG" OWNER_NAME="$OWNER_NAME_ARG" OWNER_PASSWORD="$OWNER_PASSWORD_VALUE" docker compose up -d
  wait_healthy
  # The owner is created when the sign-in page is first rendered; the container is then
  # recreated without the password, so it stays in no file and no container.
  if docker compose exec -T wizmoni sh -c 'wget -q -O /dev/null http://127.0.0.1:3200$(cat /app/.next/.wizmoni-base-path 2>/dev/null)/login'; then
    say "first owner: $OWNER_EMAIL_ARG (unless an account already existed)"
  else
    say "could not open the sign-in page to create the owner; create it in the browser"
  fi
  docker compose up -d
  wait_healthy
else
  docker compose up -d
  wait_healthy
fi

URL="$(env_get WIZMONI_URL)"
PROJECT="${COMPOSE_PROJECT_NAME:-$(env_get COMPOSE_PROJECT_NAME)}"
say "running: $URL"
say "setup: $DIR (compose.yaml, .env); data: Docker volume ${PROJECT:-wizmoni}_data"
say "logs: cd $DIR && docker compose logs -f wizmoni"
say "upgrade: sh $DIR/install.sh --dir $DIR --version <new version>"
if [ -z "$OWNER_EMAIL_ARG" ] && [ "$FIRST_INSTALL" = 1 ]; then
  say "open $URL now and create the owner account: until one exists, anyone who reaches this address can"
fi
