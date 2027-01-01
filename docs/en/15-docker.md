<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/15-docker.md)
<!-- /nav -->

# Running on a server

The published image carries the console, its background jobs, the [API server](#the-api-server) for the SDK, the `nats` CLI, the Docker CLI with Compose, `sftp` and `ssh-keyscan` for SFTP backup targets, the PostgreSQL 17 client (`pg_dump`, `pg_dumpall`) for PostgreSQL backups and, unless you point it at your own database, PostgreSQL 17. One tag holds `linux/amd64` and `linux/arm64`, so the same command works on a Debian server, a Mac and a Windows machine.

## The image on Docker Hub

The image is published at [hub.docker.com/r/chesswizard07/wizmoni](https://hub.docker.com/r/chesswizard07/wizmoni) as `chesswizard07/wizmoni`. Its **Tags** tab lists every version; the examples on this page use `0.1.0-beta.11`. Pin a version on a server you keep and move to a newer one when you choose (see [Upgrades](#upgrades)); `latest` is the newest release and `edge` follows the main branch, for trying only.

```bash
docker pull chesswizard07/wizmoni:0.1.0-beta.11
```

## Where it runs

| Host | What runs the container |
|---|---|
| Debian, Ubuntu and other Linux servers, x86-64 or ARM64 | Docker Engine with the Compose plugin |
| macOS, Intel or Apple silicon | Docker Desktop, OrbStack or Colima |
| Windows 10 and 11 | Docker Desktop with the WSL 2 backend, in Linux containers mode |
| Windows Server | Docker Engine inside a WSL 2 distribution (Debian or Ubuntu), then the Linux steps |

The image is a Linux image: Docker Desktop's Windows containers mode cannot run it. 32-bit ARM is not supported. Docker pulls the variant for the machine's processor by itself.

## Trying it with one command

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

The same line works in a Linux shell, macOS Terminal, PowerShell and the Windows command prompt. Open http://localhost:3200 (or the server's address) and create the owner account. On first start the container generates an `AUTH_SECRET` into `/data/auth-secret`, prepares its database under `/data/postgres`, applies migrations and starts; its health check turns healthy within seconds.

For a machine you keep, follow the steps for its system below instead: the installer pins a version, keeps settings in one file, creates the owner and makes upgrades one command.

## Debian or Ubuntu, step by step

These steps install on a Linux server over SSH. They need a user who can run `sudo`.

**1. Install Docker Engine with Compose.** It comes from Docker's own apt repository; Debian's `docker.io` package lacks Compose v2. Skip this step when `docker compose version` already answers.

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

On Ubuntu, write `ubuntu` in place of `debian` in both URLs. Check it:

```bash
sudo docker compose version
```

**2. Take the installer out of the image.**

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.sh > install.sh
```

**3. Run it.** Give the e-mail of the first owner; it asks for the password (at least 10 characters).

```bash
sudo sh install.sh --version 0.1.0-beta.11 --owner-email you@example.com
```

It writes `/opt/wizmoni/compose.yaml` and `/opt/wizmoni/.env`, starts the console, waits until it is healthy, creates the owner and prints the address. The address defaults to `http://<the server's first IP>:3200`; give `--url http://wizmoni.example.com:3200` when people reach it by a name, or `--domain wizmoni.example.com` for HTTPS (see [HTTPS](#https)). The containers start again with the server, since Docker starts on boot and the service restarts unless stopped.

**4. Check it.**

```bash
curl -s http://localhost:3200/api/health
```

The answer is `{"status":"ok"}`. Then open the printed address in a browser and go on with [After installing](#after-installing).

Docker publishes ports past `ufw`'s rules. Keep the console reachable only where it should be: a cloud firewall, `--domain` (which binds it to 127.0.0.1 behind Caddy), or `WIZMONI_BIND=127.0.0.1` behind a proxy of your own.

From a checkout of the repository, `deploy/install.sh` is the same file: copy it to the server and add `--install-docker`, which does step 1 in the same run.

## Windows 10 and 11, step by step

**1. Install Docker Desktop.** In PowerShell, or with the installer from docker.com:

```powershell
winget install -e --id Docker.DockerDesktop
```

Docker Desktop uses WSL 2. If it asks for it, run `wsl --install` in an administrator PowerShell and restart the computer.

**2. Start Docker Desktop** once, accept its terms and leave it in Linux containers mode (the default; the tray menu offers "Switch to Windows containers…" when it is). Check it in PowerShell:

```powershell
docker version
```

Under `Server`, `OS/Arch` must read `linux/amd64` or `linux/arm64`.

**3. Take the installer out of the image.** In PowerShell, in the folder you want the file in:

```powershell
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.ps1 > install.ps1
```

**4. Run it.** It asks for the owner's password.

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.1.0-beta.11 -OwnerEmail you@example.com
```

The setup goes to `%USERPROFILE%\wizmoni` (`-Dir` to choose) and opens at http://localhost:3200. The script works in Windows PowerShell 5.1 and PowerShell 7 and takes the same options as the Linux installer (see [Installer options](#installer-options)). If it starts Docker Desktop itself, allow a minute.

**5. Let others in (optional).** Give `-Url http://<computer name>:3200` in step 4 and allow the port, in an administrator PowerShell:

```powershell
New-NetFirewallRule -DisplayName "wizmoni" -Direction Inbound -Protocol TCP -LocalPort 3200 -Action Allow
```

For wizmoni to come back after a restart, let Docker Desktop start when you sign in (its default).

On Windows Server, install WSL 2 with a Debian or Ubuntu distribution, then follow [Debian or Ubuntu, step by step](#debian-or-ubuntu-step-by-step) inside it.

## macOS, step by step

**1. Install a container runtime**: Docker Desktop from docker.com (choose Apple silicon or Intel), or OrbStack (`brew install --cask orbstack`). Start it once, then check it in Terminal:

```bash
docker compose version
```

**2. Take the installer out of the image.**

```bash
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.sh > install.sh
```

**3. Run it.** It asks for the owner's password.

```bash
sh install.sh --version 0.1.0-beta.11 --owner-email you@example.com
```

Without `sudo` the setup goes to `~/wizmoni` and opens at http://localhost:3200. For wizmoni to come back after a restart, let Docker Desktop or OrbStack start when you sign in.

## After installing

Open the address the installer printed and sign in with the owner's e-mail and password. If no owner was given to the installer, the first screen is **Welcome to wizmoni**: create the owner there with **Create owner**, at once, because until an owner exists anyone who reaches the address can.

Then, in this order:

1. **Projects → New project.** A project groups the resources of one system, for example Payments. See [Projects and resources](03-projects-resources.md).
2. **Resources → Add resource.** Start with the servers the system depends on, such as a NATS server with its monitoring address (`http://<host>:8222`) or a Redis, then the workers and APIs that use them, then the endpoints. Each kind is described in [Monitoring NATS](04-nats.md) and [Workers, APIs, endpoints and relations](05-workers-relations.md); [Cloud and on-premises](18-environments.md) shows how to reach them from where wizmoni runs.
3. **Overview** and **Topology** fill in after the first collections, within a minute. **Insights** lists the findings, the system analysis and capacity ([Findings and rules](06-findings-rules.md), [Capacity and system analysis](07-capacity.md)).
4. **Notifications.** Add a channel (Slack, a webhook, PagerDuty, Opsgenie or email) so findings, incidents and flow results reach people ([Notifications and channels](10-notifications.md)), and set up **Settings → Email** so on-call people can be paged ([Incidents](26-incidents.md)).
5. **Settings → Assistant.** Add an Anthropic API key, or pair a machine with Claude Code, to ask Claude about the system and have findings analysed ([The Claude assistant](11-assistant.md)).
6. **Settings → People.** Add the people who will use the console, with their roles ([Settings, people and security](12-settings-security.md)).

## Everyday commands

Run these in the setup folder: `/opt/wizmoni` (with `sudo`) on a Linux server, `~/wizmoni` on a Mac, `%USERPROFILE%\wizmoni` on Windows (`cd $env:USERPROFILE\wizmoni` in PowerShell).

| To | Command |
|---|---|
| See whether it runs | `docker compose ps` |
| Follow the logs | `docker compose logs -f wizmoni` |
| Stop it, data kept | `docker compose stop` |
| Start it again | `docker compose start` |
| Restart the console | `docker compose restart wizmoni` |
| Upgrade, Linux or macOS | `sh install.sh --version <new version>` (`sudo` on a server) |
| Upgrade, Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version <new version>` |
| Remove it, data kept | `docker compose down` |

## Installer options

| Linux, macOS | Windows | Effect |
|---|---|---|
| `--dir PATH` | `-Dir` | Folder for the setup: `/opt/wizmoni` as root, else `~/wizmoni` |
| `--image NAME` | `-Image` | Image repository, default `chesswizard07/wizmoni` |
| `--version TAG` | `-Version` | Tag to run, e.g. `0.1.0`; default `latest`, and an upgrade keeps the current one |
| `--port PORT` | `-Port` | Port on the host, default 3200 |
| `--url URL` | `-Url` | The address people open; used in Slack links and pairing commands. An `https://` address turns on secure cookies |
| `--base-path PATH` | `-BasePath` | Serve under a path such as `/wizmoni` behind a proxy shared with other applications; `/` for the root |
| `--bind ADDRESS` | `-Bind` | Address the port is published on; `127.0.0.1` behind a proxy on the same host |
| `--domain NAME` | `-Domain` | HTTPS for that domain through Caddy, with a certificate from Let's Encrypt |
| `--database MODE` | `-Database` | `embedded` (default), `postgres`, `timescaledb` or `external` |
| `--database-url URL` | `-DatabaseUrl` | The database for `external` |
| `--conversations WHERE` | `-Conversations` | `wizmoni` (default) or `clickhouse`, for tens of millions of messages ([ClickHouse for conversations](#clickhouse-for-conversations)) |
| `--owner-email`, `--owner-name` | `-OwnerEmail`, `-OwnerName` | The first owner; the password is asked for, or read from `WIZMONI_OWNER_PASSWORD` |
| `--docker-socket` | `-DockerSocket` | Lets wizmoni read and scale Docker containers on this host |
| `--install-docker` | | Installs Docker Engine and Compose first (Debian, Ubuntu) |
| `--no-start` | `-NoStart` | Writes the files without starting |
| `-y`, `--yes` | `-Yes` | Does not stop for confirmations |

The owner's password is never written to a file: it reaches the first container through the environment, the installer opens the sign-in page once so the owner is created, then recreates the container without it. Without an owner, the first person to open the address can create one, so on a reachable server either pass `--owner-email` or create the owner right away.

## Compose by hand

The installers only write files you can also write yourself. Take the kit from the image (or from `deploy/` in the repository):

```bash
mkdir wizmoni && cd wizmoni
for f in compose.yaml Caddyfile .env.example; do docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/$f > $f; done
cp .env.example .env
```

Edit `.env` (every setting is described in it), then:

```bash
docker compose up -d
```

Changes of your own (more volumes, resource limits, labels) go in `compose.override.yaml` next to it, which Compose reads by itself and upgrades never replace.

## HTTPS

`--domain wizmoni.example.com` adds Caddy in front: it obtains and renews the certificate itself, binds the console to 127.0.0.1 and sets `WIZMONI_URL` and `WIZMONI_SECURE_COOKIES`. The domain's DNS must point at the server and ports 80 and 443 must be open. By hand: `COMPOSE_PROFILES=https`, `WIZMONI_DOMAIN`, `WIZMONI_URL=https://...`, `WIZMONI_BIND=127.0.0.1` and `WIZMONI_SECURE_COOKIES=true` in `.env`.

Behind a proxy of your own (nginx, Traefik, a load balancer), forward to port 3200, keep `WIZMONI_BIND=127.0.0.1` when the proxy is on the same host, and set `WIZMONI_URL` and `WIZMONI_SECURE_COOKIES=true`. Let the proxy accept uploads of 100 MB, because people attach [files](11-assistant.md#files-charts-and-drawings) for Claude and import [bots](38-bots.md#backing-up-and-moving-a-bot); nginx accepts only 1 MB unless `client_max_body_size` says otherwise.

## Under a path, behind nginx

When one host serves several applications, each under its own path (`https://example.com/wizmoni` next to `https://example.com/other`), give wizmoni its path. The image writes it into the console when the container starts, so the published image serves under any path without being rebuilt.

```bash
sudo sh install.sh --version 0.1.0-beta.11 --base-path /wizmoni --bind 127.0.0.1 --url https://example.com/wizmoni --owner-email you@example.com
```

`--bind 127.0.0.1` keeps port 3200 reachable from this host only, so people come in through nginx, and an `https://` address turns on secure cookies. By hand, the same is `WIZMONI_BASE_PATH=/wizmoni`, `WIZMONI_BIND=127.0.0.1`, `WIZMONI_URL=https://example.com/wizmoni` and `WIZMONI_SECURE_COOKIES=true` in `.env`, then `docker compose up -d`. The console answers its health check at `http://127.0.0.1:3200/wizmoni/api/health`, and nothing at the root.

Then, in nginx's `server` block for that host:

```nginx
# The assistant's answers arrive as a stream: no buffering, a long timeout.
location ~ ^/wizmoni/api/(chat|bots/advice)/ {
    proxy_pass http://127.0.0.1:3200;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}

location = /wizmoni {
    proxy_pass http://127.0.0.1:3200;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /wizmoni/ {
    client_max_body_size 100m;
    proxy_pass http://127.0.0.1:3200;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

`proxy_pass` names no path, so nginx passes `/wizmoni/...` on unchanged. Check and load the change with `sudo nginx -t && sudo systemctl reload nginx`. The `Host` header must be the address people open, since the console refuses a form sent from another address. `client_max_body_size` is what people may upload: 4 MB for a logo, 32 MB for a bot from a file, 90 MB for a file given to Claude. No request has to stay open for long: work that takes Claude longer than about 20 seconds (planning a dashboard, a pipeline diagnosis, a pull request review or impact analysis, a workflow draft, a conflict suggestion) continues on the server, and the browser collects the answer in rounds of at most 20 seconds, while the assistant's stream sends a keep-alive line every 15 seconds. So nginx's default 60-second timeout and the 100 seconds of a proxy such as Cloudflare are enough. A different path later means `--base-path` (or `WIZMONI_BASE_PATH`) and the nginx locations together; the container is recreated with the new path.

## The API server

The API that [`@wizmoni/sdk`](47-api-sdk.md) and your own programs use is a second program in the image. It answers on port 3201, shares the console's database and `AUTH_SECRET`, and is off until you turn it on.

**In the console's container**, the simplest way: set `WIZMONI_API=on` in `.env`, then `docker compose up -d`. If the API stops, it is started again by itself and the console is not affected.

**In containers of its own**, for heavy traffic. This needs a database other than the built-in one:

```bash
# .env
WIZMONI_API=off
COMPOSE_PROFILES=https,postgres,api
WIZMONI_API_UPSTREAM=api
```

```bash
docker compose up -d --scale api=3
```

Each copy works on its own; limits, sessions and repeated requests are shared through the database. On other machines or Kubernetes, run the image with the command `node api/server.mjs`, `DATABASE_URL` and the console's `AUTH_SECRET`; send live and ready checks to `/health` and `/ready`. Update the copies together with the console, which applies the migrations.

| Setting | Default | Effect |
|---|---|---|
| `WIZMONI_API` | `off` | `on` runs the API beside the console |
| `WIZMONI_API_PORT` | empty | Port on the host for the API beside the console; empty takes any free one |
| `WIZMONI_API_PORTS` | empty | Ports for the containers of the `api` profile, such as `3211-3219` |
| `WIZMONI_API_BIND` | `127.0.0.1` | Address those ports are published on |
| `WIZMONI_API_URL` | empty | The API's public address when it is not the console's domain, such as `https://api.example.com` |
| `WIZMONI_API_TRUST_PROXY` | `off` | `on` behind a proxy that sets `X-Forwarded-For`, so that limits and allowed addresses see the caller and not the proxy |
| `WIZMONI_API_RATE` | `1200` | Requests a minute for each secret key |
| `WIZMONI_API_LOG` | `on` | One line for each request, without its content |

The `https` profile sends `/v1` on your domain to the API by itself; set `WIZMONI_API_TRUST_PROXY=on` with it. In your own nginx, with `WIZMONI_API_PORT=3201`:

```nginx
location /v1/ {
    client_max_body_size 110m;
    proxy_pass http://127.0.0.1:3201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

`/v1` stays at the root of the domain also when the console is served under a path. Set `WIZMONI_API_TRUST_PROXY=on` only when every request comes through the proxy: without one, anybody could write the header and pass for another address.

## The database

| Choice | What runs | When |
|---|---|---|
| `embedded` | PostgreSQL 17 inside the wizmoni container, on the `/data` volume | One server, the simplest setup |
| `postgres` | A `postgres:17-alpine` container next to it, password generated | When you want to back up and tune the database on its own |
| `timescaledb` | A `timescale/timescaledb:latest-pg17` container | Long metric history: about 4.5 times smaller for raw frames and 3 times for rollups |
| `external` | Nothing; `DATABASE_URL` points at your server | Managed databases (Cloud SQL, RDS) and existing clusters |

Choose before the first start: the metric store picks its engine when it is created, and changing the choice later starts an empty database (the installer asks before it does). With a database of its own the console waits up to a minute for it at start. Build with `--build-arg EMBEDDED_POSTGRES=false` for an image without the built-in PostgreSQL. See [Where the data lives](16-data.md).

## ClickHouse for conversations

The conversations of bots are in wizmoni's database. For tens of millions of messages, let the older ones move to ClickHouse:

```bash
sudo sh /opt/wizmoni/install.sh --conversations clickhouse
```

On Windows, `install.ps1 -Conversations clickhouse` from the setup folder. It works for a new installation and for one that is running: a `clickhouse` container starts next to the console with a generated password, reachable only from the other containers. Then choose it for a bot under **Storage** ([Tens of millions of messages](38-bots.md#tens-of-millions-of-messages)). With `--docker-socket` you can also install it from there with one click.

- **Memory:** `CLICKHOUSE_MEMORY` in `.env`, 4 GB at most by default. It uses about 100 MB while nothing happens.
- **By hand:** add `clickhouse` to `COMPOSE_PROFILES`, set `CLICKHOUSE_PASSWORD` (letters and digits) and `WIZMONI_CONVERSATIONS_URL=http://wizmoni:<password>@clickhouse:8123/wizmoni`, then `docker compose up -d`.
- **Going back:** first choose **In wizmoni** for every bot that uses it and let the messages come back. After that `--conversations wizmoni` stops it; the volume stays.

## Upgrades

```bash
sudo sh /opt/wizmoni/install.sh --version 0.2.0
```

On Windows, `install.ps1 -Version 0.2.0` from the setup folder. By hand: set `WIZMONI_VERSION` in `.env`, then `docker compose pull` and `docker compose up -d`. Migrations run at every start and are idempotent; going back to an older version is not supported once a newer one has migrated the database, so back up first.

The built-in database stays on PostgreSQL 17. If a future image moves to another major version, it refuses to open the old data folder and says so instead of damaging it: dump the database with the previous image, start the new one empty and restore.

## Backup and restore

The `wizmoni_data` volume holds everything wizmoni owns, including `auth-secret`, without which stored secrets cannot be read. For a consistent copy, stop the console for a moment:

```bash
docker compose stop wizmoni
docker run --rm --entrypoint tar -v wizmoni_data:/data -v "$PWD":/backup chesswizard07/wizmoni:latest czf /backup/wizmoni-data.tgz -C /data .
docker compose start wizmoni
```

Restoring is the reverse into an empty volume (`tar xzf` into `/data`), then `docker compose up -d`. Without stopping, a SQL dump of the built-in database works too: `docker compose exec -T wizmoni su-exec postgres pg_dump wizmoni > wizmoni.sql`; keep a copy of `/data/auth-secret` with it. With the `postgres` profile, dump that service's database the same way and back up the `wizmoni_data` volume for the secret.

ClickHouse keeps the older conversations in a volume of its own: `wizmoni_clickhouse` from the installer, `wizmoni-clickhouse` from the panel. Back it up as well, with its container stopped, at about the same time. Meanwhile bots go on answering, and what is new is written there afterwards.

## Docker workers

`--docker-socket` (or the socket line in `compose.override.yaml`) mounts `/var/run/docker.sock`. The container lets the app user into whatever group owns the socket, `docker` on a Linux server and `root` under Docker Desktop, so nothing else is needed for reading containers or, with the compose file mounted at the path set on the worker, for scaling them. Mounting the socket gives wizmoni control of the host's Docker; do it only where that is intended.

## Claude Code in the container

Build with `--build-arg INSTALL_CLAUDE_CODE=true` and mount a signed-in Claude Code home for the `node` user, or use the API engine with a key instead. For a shared console, people's own paired machines are usually the better Claude Code: nobody's account sits on the server. Set `WIZMONI_URL` to the address people reach wizmoni at, so the pairing commands name it.

## Kubernetes

Run the image as a Deployment with one replica for the background jobs, a Service, and the database in `DATABASE_URL`. Give it the `wizmoni` service account from [Cloud and on-premises](18-environments.md) to read and scale workers in the cluster.

## More than one instance

Background jobs must run once. Keep `WIZMONI_JOBS=on` on one instance and set it `off` on the others, which then only serve screens; they need the same `DATABASE_URL` and the same `AUTH_SECRET`. On Cloud Run, the instance that runs jobs needs at least one instance and CPU that is always allocated.

## Build arguments

| Argument | Default | Effect |
|---|---|---|
| `EMBEDDED_POSTGRES` | `true` | Include PostgreSQL in the image |
| `POSTGRES_MAJOR` | `17` | Major version of the built-in PostgreSQL |
| `INSTALL_DOCKER_CLI` | `true` | Include the Docker CLI with Compose, for scaling Docker workers |
| `INSTALL_CLAUDE_CODE` | `false` | Include Claude Code for the assistant's Claude Code engine |
| `NODE_IMAGE` | `node:22-alpine3.24` | Base image |
| `NATS_BOX_IMAGE` | `natsio/nats-box:0.20.2` | Where the `nats` CLI is copied from |

Building and publishing the image is described in [Building and publishing images](19-images.md).

## Health and logs

`GET /api/health` answers `{"status":"ok"}` when the database is reachable; the image's health check uses it. The API server answers `/health` while it runs and `/ready` when it also reaches the database. `docker compose logs -f wizmoni` shows the start (secret, database, migrations) and the console; Docker keeps five files of 10 MB per container.

## Removing it

`docker compose down` in the setup folder stops and removes the containers and keeps the data; `docker compose down -v` deletes the volumes too, the data and the generated secret with them.

<!-- foot -->
← Previous: [Working on wizmoni](14-development.md) · [Documentation](README.md) · Next: [Where the data lives](16-data.md) →
<!-- /foot -->
