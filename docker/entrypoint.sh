#!/bin/sh
# wizmoni in one container.
#
# Without DATABASE_URL the image runs its own PostgreSQL on the data volume, so `docker
# run` is the whole installation. With DATABASE_URL it uses that database and starts none.
set -e

PGDATA=/data/postgres
PGLOG="$PGDATA/server.log"
PRISMA=/opt/wizmoni/native/node_modules/prisma/build/index.js
EMBEDDED=0

say() { echo "wizmoni: $*"; }

# The build carries a placeholder where its base path goes; WIZMONI_BASE_PATH (empty for
# the root) is written over it before anything is served.
node /usr/local/lib/wizmoni/base-path.mjs /app

[ -z "$DATABASE_URL" ] && EMBEDDED=1

# Every stored secret (NATS tokens, cloud keys, Slack webhooks, the Anthropic key) is
# encrypted with AUTH_SECRET. When none is given, one is made once and kept on the
# volume, so a restart can still read what was stored.
if [ -z "$AUTH_SECRET" ]; then
  SECRET_FILE=/data/auth-secret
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

# A database of its own may still be starting (a compose service, a server after a reboot):
# wait up to a minute for its port, then let the migrations report whatever is wrong.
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
  TRIES=0
  until database_answers; do
    TRIES=$((TRIES + 1))
    if [ "$TRIES" -ge 30 ]; then
      say "the database does not answer yet; trying the migrations anyway"
      break
    fi
    [ "$TRIES" = 1 ] && say "waiting for the database"
    sleep 2
  done
fi

say "applying migrations"
node "$PRISMA" migrate deploy --schema /app/prisma/schema.prisma

# The database keeps its own ownership; everything else on the volume belongs to the app.
find /data -mindepth 1 -maxdepth 1 ! -name postgres -exec chown -R node:node {} + 2>/dev/null || true

if [ "$EMBEDDED" = "0" ]; then
  exec su-exec node "$@"
fi

# With a database of its own to look after, the console is supervised rather than exec'd,
# so stopping the container shuts PostgreSQL down cleanly instead of leaving it to recover.
su-exec node "$@" &
APP=$!

# shellcheck disable=SC2329
stop() {
  kill -TERM "$APP" 2>/dev/null || true
  wait "$APP" 2>/dev/null || true
  su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
  exit 0
}
trap stop TERM INT

STATUS=0
wait "$APP" || STATUS=$?
su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
exit "$STATUS"
