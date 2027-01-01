#!/bin/sh
# wizmoni in one container.
#
# Without DATABASE_URL the image runs its own PostgreSQL on the data volume, so `docker
# run` is the whole installation. With DATABASE_URL it uses that database and starts none.
#
# The API the SDKs talk to is a second program: WIZMONI_API=on runs it beside the console,
# and the command `node api/server.mjs` runs it alone, in as many containers as needed.
set -e

PGDATA=/data/postgres
PGLOG="$PGDATA/server.log"
PRISMA=/opt/wizmoni/native/node_modules/prisma/build/index.js
SECRET_FILE=/data/auth-secret
HEALTH_FILE=/run/wizmoni-health
API=/app/api/server.mjs
EMBEDDED=0

say() { echo "wizmoni: $*"; }

# A database of its own may still be starting (a compose service, a server after a reboot):
# wait up to a minute for its port, then go on and let what comes next report what is wrong.
database_answers() {
  node -e '
    let url;
    try { url = new URL(process.env.DATABASE_URL); } catch { process.exit(0); }
    if ((url.searchParams.get("host") || "").startsWith("/")) process.exit(0);
    const host = url.hostname.replace(/^\[|\]$/g, "") || "localhost";
    const socket = require("node:net").connect({ host, port: Number(url.port) || 5432 });
    socket.setTimeout(3000);
    socket.on("connect", () => process.exit(0));
    socket.on("timeout", () => process.exit(1));
    socket.on("error", () => process.exit(1));
  '
}

wait_for_database() {
  TRIES=0
  until database_answers; do
    TRIES=$((TRIES + 1))
    if [ "$TRIES" -ge 30 ]; then
      say "the database does not answer yet; going on anyway"
      break
    fi
    [ "$TRIES" = 1 ] && say "waiting for the database"
    sleep 2
  done
}

# The API server alone: it reads the console's database and secret, and creates neither.
if [ "${2:-}" = "api/server.mjs" ]; then
  if [ -z "$DATABASE_URL" ]; then
    say "the API server needs the console's database: set DATABASE_URL. When the console uses its built-in database, run the API beside it with WIZMONI_API=on instead." >&2
    exit 1
  fi
  if [ -z "$AUTH_SECRET" ]; then
    TRIES=0
    while [ ! -s "$SECRET_FILE" ] && [ "$TRIES" -lt 30 ]; do
      [ "$TRIES" = 0 ] && say "waiting for the console to create $SECRET_FILE"
      TRIES=$((TRIES + 1))
      sleep 2
    done
    if [ ! -s "$SECRET_FILE" ]; then
      say "no AUTH_SECRET: give the API server the console's AUTH_SECRET, or mount the console's /data (read-only is enough)." >&2
      exit 1
    fi
    AUTH_SECRET="$(cat "$SECRET_FILE")"
    export AUTH_SECRET
  fi
  echo "http://127.0.0.1:${WIZMONI_API_PORT:-3201}/health" > "$HEALTH_FILE"
  wait_for_database
  exec su-exec node "$@"
fi

# The build carries a placeholder where its base path goes; WIZMONI_BASE_PATH (empty for
# the root) is written over it before anything is served.
node /usr/local/lib/wizmoni/base-path.mjs /app

[ -z "$DATABASE_URL" ] && EMBEDDED=1

# Every stored secret (NATS tokens, cloud keys, Slack webhooks, the Anthropic key) is
# encrypted with AUTH_SECRET. When none is given, one is made once and kept on the
# volume, so a restart can still read what was stored.
if [ -z "$AUTH_SECRET" ]; then
  if [ ! -s "$SECRET_FILE" ]; then
    mkdir -p /data
    head -c 48 /dev/urandom | base64 | tr -d '\n' > "$SECRET_FILE"
    chmod 600 "$SECRET_FILE"
    say "generated an AUTH_SECRET in $SECRET_FILE; back it up with the volume"
  fi
  AUTH_SECRET="$(cat "$SECRET_FILE")"
  export AUTH_SECRET
fi

# A mounted Docker socket is usable by the app user whichever group owns it on this host
# (docker on a Linux server, root under Docker Desktop): the user joins that group.
if [ -S /var/run/docker.sock ]; then
  SOCKET_GID="$(stat -c %g /var/run/docker.sock)"
  SOCKET_GROUP="$(awk -F: -v gid="$SOCKET_GID" '$3 == gid { print $1; exit }' /etc/group)"
  if [ -z "$SOCKET_GROUP" ]; then
    SOCKET_GROUP=docker-host
    addgroup -S -g "$SOCKET_GID" "$SOCKET_GROUP"
  fi
  addgroup node "$SOCKET_GROUP" 2>/dev/null || true
fi

if [ "$EMBEDDED" = "1" ]; then
  if ! command -v postgres >/dev/null 2>&1; then
    say "no DATABASE_URL and no built-in PostgreSQL in this image" >&2
    exit 1
  fi
  mkdir -p "$PGDATA" /run/postgresql
  chown postgres:postgres "$PGDATA" /run/postgresql
  chmod 700 "$PGDATA"
  MAJOR="$(postgres --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
  if [ -s "$PGDATA/PG_VERSION" ] && [ "$(cat "$PGDATA/PG_VERSION")" != "$MAJOR" ]; then
    say "the database in $PGDATA was created by PostgreSQL $(cat "$PGDATA/PG_VERSION"); this image runs PostgreSQL $MAJOR." >&2
    say "start the previous image, dump the database with pg_dump and restore it into this one (docs/en/15-docker.md, Upgrades)." >&2
    exit 1
  fi
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    say "preparing the built-in database (PostgreSQL $MAJOR)"
    su-exec postgres initdb -D "$PGDATA" -U postgres --auth-local=trust --auth-host=trust >/dev/null
    # Listens inside the container only: nothing is published, so no password is needed.
    echo "listen_addresses = '127.0.0.1'" >> "$PGDATA/postgresql.conf"
  fi
  su-exec postgres pg_ctl -D "$PGDATA" -l "$PGLOG" -w -t 60 start
  su-exec postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='wizmoni'" | grep -q 1 \
    || su-exec postgres createdb wizmoni
  DATABASE_URL="postgresql://postgres@127.0.0.1:5432/wizmoni?schema=public"
  export DATABASE_URL
  say "using the built-in database"
else
  say "using DATABASE_URL"
  wait_for_database
fi

say "applying migrations"
node "$PRISMA" migrate deploy --schema /app/prisma/schema.prisma

# The database keeps its own ownership; everything else on the volume belongs to the app.
find /data -mindepth 1 -maxdepth 1 ! -name postgres -exec chown -R node:node {} + 2>/dev/null || true

case "$(echo "${WIZMONI_API:-off}" | tr '[:upper:]' '[:lower:]')" in
  on | true | 1 | yes) BESIDE=1 ;;
  *) BESIDE=0 ;;
esac

if [ "$EMBEDDED" = "0" ] && [ "$BESIDE" = "0" ]; then
  exec su-exec node "$@"
fi

# The API server beside the console. It is started again when it stops on its own, so a
# problem there never takes the console down, and told to finish when the container stops.
# shellcheck disable=SC2329
api_finish() {
  trap '' TERM INT
  kill -TERM "$CHILD" 2>/dev/null || true
  wait "$CHILD" 2>/dev/null || true
  exit 0
}

api_beside() {
  trap api_finish TERM INT
  while :; do
    su-exec node node "$API" &
    CHILD=$!
    STATUS=0
    wait "$CHILD" || STATUS=$?
    say "the API server stopped with $STATUS; starting it again in 5 seconds" >&2
    sleep 5 &
    CHILD=$!
    wait "$CHILD" || true
  done
}

BESIDE_PID=
if [ "$BESIDE" = "1" ]; then
  api_beside &
  BESIDE_PID=$!
fi

# With something else to look after, the console is supervised rather than exec'd, so that
# stopping the container finishes the API's open answers and shuts PostgreSQL down cleanly.
su-exec node "$@" &
APP=$!

stop_the_rest() {
  if [ -n "$BESIDE_PID" ]; then
    kill -TERM "$BESIDE_PID" 2>/dev/null || true
    wait "$BESIDE_PID" 2>/dev/null || true
  fi
  if [ "$EMBEDDED" = "1" ]; then
    su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
  fi
}

# shellcheck disable=SC2329
stop() {
  trap '' TERM INT
  kill -TERM "$APP" ${BESIDE_PID:+"$BESIDE_PID"} 2>/dev/null || true
  wait "$APP" 2>/dev/null || true
  stop_the_rest
  exit 0
}
trap stop TERM INT

STATUS=0
wait "$APP" || STATUS=$?
stop_the_rest
exit "$STATUS"
