<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/02-install.md)
<!-- /nav -->

# Install and run

Run wizmoni locally for development in a few minutes, or as one container on a server.

## Requirements

- Node.js 20.9 or newer (22 recommended) and npm.
- PostgreSQL 15 or newer. `docker-compose.dev.yml` provides one.
- Optional: the `nats` CLI for stream backups and subject listing, Docker for Docker workers, Claude Code or an Anthropic API key for the assistant.

## Local development

```bash
docker compose -f docker-compose.dev.yml up -d
```

This starts PostgreSQL on port 55432 and a NATS server with JetStream on ports 14222 (clients) and 18222 (monitoring), both on their own volumes.

```bash
cp .env.example .env
```

Set `AUTH_SECRET` in `.env` (generate one with `openssl rand -base64 48`). Optionally set `OWNER_EMAIL`, `OWNER_NAME` and `OWNER_PASSWORD` to create the first owner on boot; otherwise the sign-in page offers to create it.

```bash
npm install
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

Open http://localhost:3200 and sign in.

## Demo traffic

```bash
npm run demo:nats
```

The demo is an order pipeline: it creates four streams (`INTAKE`, `ORDERS`, `AUDIT`, `ORDERS_DLQ`) on the development NATS and runs intake workers, fulfillers and an audit writer against them, with a burst every three minutes and a small share of line items that end in the dead-letter stream. `npm run demo:nats -- --help` lists the options. Add `nats://localhost:14222` with monitoring `http://localhost:18222` as a NATS resource, and workers named `intake`, `fulfiller` and `audit-writer` with the connection names `intake-*`, `fulfiller-*` and `audit-writer-*`.

## Environment

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. |
| `AUTH_SECRET` | Signs sessions and encrypts every stored secret. Keep it; changing it makes stored secrets unreadable. |
| `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD` | The first owner, created once when no user exists. |
| `WIZMONI_HOME` | Folder for local backups and the assistant's working folder. Default `./.wizmoni`. |
| `WIZMONI_URL` | The address people open wizmoni at; used for links in messages, the acknowledge links in pages, flow trigger URLs, the single sign-on redirect, and the public status page's address and feed links. Without it messages carry no buttons, pages no acknowledge link, and the status page address is shown relative to where the console runs. |
| `WIZMONI_BASE_PATH` | The path wizmoni is served under behind a shared proxy, such as `/wizmoni`; empty for the root. Read at build time here, and at start in the image. |
| `WIZMONI_JOBS` | `on` (default) runs collectors, rules, flows, backups and retention. Set `off` on extra instances. |
| `WIZMONI_METRICS_ENGINE` | `auto` (default) uses TimescaleDB for metric history when the server has it, else plain PostgreSQL; `postgres` or `timescaledb` to choose. Read once, when the metric store is created. |
| `WIZMONI_SECURE_COOKIES` | `true` when served over HTTPS. |
| `ANTHROPIC_API_KEY` | Optional; a key stored in Settings takes precedence. |
| `WIZMONI_GATEWAY_API_URL`, `WIZMONI_GATEWAY_API_VERSION` | Optional; the Gateway API address and version that WhatsApp numbers connected through Gateway use. Default `https://api.gateway.connexease.com` and `v1`. Set them when Gateway publishes a new address or version and restart wizmoni; no number has to be connected again. |
| `WIZMONI_EMBED_AUTO_DOWNLOAD`, `WIZMONI_MODELS_DIR`, `WIZMONI_EMBED_MODEL_URL` | Optional; the local embedding model of [semantic search](40-semantic-search.md). `true` downloads it at start (otherwise only from the settings), the folder it is kept in (default `models` under `WIZMONI_HOME`) and a mirror to download it from. |
| `WIZMONI_SOURCES_ALLOW_PRIVATE` | Optional; `true` lets bots read external sources on private networks ([External sources](38-bots.md)). Loopback, link-local and cloud metadata addresses stay refused. |
| `CLAUDE_BIN`, `NATS_BIN`, `DOCKER_BIN`, `PG_DUMP_BIN`, `PG_DUMPALL_BIN` | Optional full paths when `PATH` finds the wrong program, or a newer `pg_dump` and `pg_dumpall` for PostgreSQL servers newer than the client installed. |

## Production

```bash
npm run build
```

```bash
npm start
```

Or run the published image, on Linux, macOS or Windows, as described in [Running on a server](15-docker.md).

<!-- foot -->
← Previous: [Overview](01-overview.md) · [Documentation](README.md) · Next: [Projects and resources](03-projects-resources.md) →
<!-- /foot -->
