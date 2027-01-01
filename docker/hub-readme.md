# wizmoni

**See everything you run. Ask why it broke. Fix it from the same screen.**

wizmoni is an open source, self-hosted control room for the systems behind your product: monitoring, security, automation and AI in one console. It watches your servers, databases, queues, websites and sign-in, scans them for security holes, catches attacks as they happen, and acts on what it finds: scale, back up, block, deploy, tell the right person.

Claude is on every screen to explain what is going on and prepare the fix, and nothing changes until you approve it. Turn your own data into dashboards, build bots that answer your team and your customers from the data you choose, and look after the customers who run your product on their own servers.

**Works with** NATS, Redis, ClickHouse, PostgreSQL, ZITADEL, nginx, Traefik, Next.js, your own APIs and workers, on Google Cloud, AWS, Azure, Kubernetes, Docker or plain servers. One container, your server, no telemetry.

- **Watch every system**: live metrics, a map of how systems feed each other, logs, traces and a year of history
- **Find the cause**: findings with a fix, incidents with a probable cause, on-call, what-if capacity
- **Scan and block**: 118 security checks, attacks read from your own logs, blocking from the same page
- **Automate**: flows that scale, notify, block and back up; encrypted backups; deploy flows with approval and rollback
- **Ask Claude**: answers from live data, dashboards from one sentence, bots for your own site, WhatsApp, Slack and Google Meet
- **Run on-prem customers**: signed licences, releases, approved upgrades and remote help without a VPN
- **Build it into your product**: the SDK [`@wizmoni/sdk`](https://www.npmjs.com/package/@wizmoni/sdk) for your site, app and server ([try it live](https://chesswizard.github.io/wizmoni-sdk/), [source](https://github.com/ChessWizard/wizmoni-sdk))

See it move: [recordings of every feature on GitHub](https://github.com/ChessWizard/wizmoni#what-you-can-do-with-it).

What each version brings: [CHANGELOG](https://github.com/ChessWizard/wizmoni/blob/main/CHANGELOG.md) and the repository's releases.

## Platforms

One tag carries `linux/amd64` and `linux/arm64`, so the same command runs on:

- Linux servers: Debian, Ubuntu, RHEL and others, on x86-64 or ARM64 (Graviton, Ampere, Raspberry Pi 4 and 5 with a 64-bit system)
- macOS on Intel or Apple silicon, with Docker Desktop, OrbStack or Colima
- Windows 10 and 11 with Docker Desktop in Linux containers mode (WSL 2), and Windows Server through WSL 2

## Quick start

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Open http://localhost:3200 and create the owner account. On first start the container generates its secret, prepares its own PostgreSQL on the `/data` volume and applies migrations; nothing else is needed.

## Install, step by step

The examples pin `0.1.0-beta.20`; the **Tags** tab lists every version. Each installer asks for the first owner's password (at least 10 characters), writes `compose.yaml` and `.env` into one folder, starts the console, waits until it answers and prints the address.

### Debian or Ubuntu server

Install Docker Engine with the Compose plugin from Docker's apt repository (https://docs.docker.com/engine/install/debian/ or `/ubuntu/`); Debian's `docker.io` package lacks Compose v2. Then:

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.20 /opt/wizmoni/deploy/install.sh > install.sh
sudo sh install.sh --version 0.1.0-beta.20 --owner-email you@example.com
curl -s http://localhost:3200/api/health
```

The setup goes to `/opt/wizmoni` and opens at `http://<the server's IP>:3200`. Docker publishes ports past `ufw`'s rules: limit access with a cloud firewall, or use `--domain` for HTTPS behind Caddy.

### Windows 10 and 11

Install Docker Desktop (`winget install -e --id Docker.DockerDesktop`), start it once and leave it in Linux containers mode; `docker version` must show `linux` under `Server`. Then, in PowerShell:

```powershell
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.20 /opt/wizmoni/deploy/install.ps1 > install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.1.0-beta.20 -OwnerEmail you@example.com
```

The setup goes to `%USERPROFILE%\wizmoni` and opens at http://localhost:3200. On Windows Server, run the Debian steps inside a WSL 2 distribution.

### macOS

With Docker Desktop or OrbStack running:

```bash
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.20 /opt/wizmoni/deploy/install.sh > install.sh
sh install.sh --version 0.1.0-beta.20 --owner-email you@example.com
```

The setup goes to `~/wizmoni` and opens at http://localhost:3200.

### Options

Add HTTPS with automatic certificates (`--domain`), a separate PostgreSQL or TimescaleDB container (`--database postgres|timescaledb`), an existing database (`--database external --database-url ...`) access to the host's Docker (`--docker-socket`), and a path such as `/wizmoni` behind an nginx shared with other applications (`--base-path /wizmoni --bind 127.0.0.1 --url https://example.com/wizmoni`; nginx forwards `/wizmoni/` and `/wizmoni` to `http://127.0.0.1:3200` unchanged). On Windows the same options are written `-Domain`, `-Database`, `-DatabaseUrl`, `-DockerSocket`, `-BasePath`, `-Bind`. `sh install.sh --help` lists them all. Run the installer again with `--version <new version>` to upgrade.

## After installing

Sign in with the owner's e-mail and password. Then create a project (**Projects → New project**), add its resources (**Resources → Add resource**: the servers first, such as a NATS server with its monitoring address or a Redis, then the workers and APIs that use them), and the **Overview**, **Topology** and **Insights** fill in within a minute. Add a Slack channel under **Notifications**, an Anthropic API key under **Settings → Assistant** to ask Claude, and people under **Settings → People**.

In the setup folder: `docker compose ps` shows the state, `docker compose logs -f wizmoni` the logs, `docker compose stop` and `docker compose start` stop and start it with the data kept.

## Tags

| Tag | Meaning |
|---|---|
| `1.4.2` | One release; never moves |
| `1.4`, `1` | The newest release of that line |
| `latest` | The newest stable release (before 1.0, the newest release) |
| `beta`, `rc` | The newest pre-release of that kind |
| `edge` | The main branch; for trying, not for servers |

Pin a release on servers and upgrade when you choose.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | empty | PostgreSQL to use. Empty: the container runs its own on `/data` |
| `AUTH_SECRET` | generated | Encrypts stored secrets. Empty: generated once into `/data/auth-secret` |
| `WIZMONI_URL` | `http://localhost:3200` | The address people open; used in Slack links |
| `WIZMONI_BASE_PATH` | empty | Serve under a path such as `/wizmoni` behind a proxy shared with other applications; applied at start, no rebuild |
| `WIZMONI_SECURE_COOKIES` | `false` | `true` behind HTTPS |
| `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD` | empty | The first owner, created while no user exists |
| `WIZMONI_JOBS` | `on` | Background jobs; `off` on extra instances that only serve screens |
| `WIZMONI_METRICS_ENGINE` | `auto` | Metric history on TimescaleDB when the database has it |
| `ANTHROPIC_API_KEY` | empty | Optional; a key stored in Settings takes precedence |
| `WIZMONI_CONVERSATIONS_URL` | empty | ClickHouse for the older conversations of bots, `http://user:password@host:8123/database`; the installer sets it with `--conversations clickhouse` |
| `WIZMONI_API` | `off` | `on` also runs the API for the SDK `@wizmoni/sdk`, on port 3201 |
| `WIZMONI_API_URL` | empty | The API's public address when it is not on `WIZMONI_URL`'s domain |
| `WIZMONI_API_TRUST_PROXY` | `off` | `on` behind a proxy that sets `X-Forwarded-For` |

Port `3200`, and `3201` for the API with `WIZMONI_API=on`. Volume `/data`: the generated secret, the built-in database, local backups and the assistant's working folder; back it up. Health: `GET /api/health`, used by the image's health check. Mount `/var/run/docker.sock` to watch and scale Docker containers on the host; the image includes the Docker CLI with Compose.

## License

Apache License 2.0.
