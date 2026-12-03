<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/15-docker.md)
<!-- /nav -->

# Running on a server

The published image carries the console, its background jobs, the `nats` CLI, the Docker CLI with Compose, `sftp` and `ssh-keyscan` for SFTP backup targets and, unless you point it at your own database, PostgreSQL 17. One tag holds `linux/amd64` and `linux/arm64`, so the same command works on a Debian server, a Mac and a Windows machine.

## Where it runs

| Host | What runs the container |
|---|---|
| Debian, Ubuntu and other Linux servers, x86-64 or ARM64 | Docker Engine with the Compose plugin |
| macOS, Intel or Apple silicon | Docker Desktop, OrbStack or Colima |
| Windows 10 and 11 | Docker Desktop with the WSL 2 backend, in Linux containers mode |
| Windows Server | Docker Engine inside a WSL 2 distribution (Debian or Ubuntu), then the Linux steps |

The image is a Linux image: Docker Desktop's Windows containers mode cannot run it. 32-bit ARM is not supported.

## One command, any system

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

The same line works in a Linux shell, macOS Terminal, PowerShell and the Windows command prompt. Open http://localhost:3200 (or the server's address) and create the owner account. On first start the container generates an `AUTH_SECRET` into `/data/auth-secret`, prepares its database under `/data/postgres`, applies migrations and starts; its health check turns healthy within seconds.

For a server you keep, use the installer or compose below: they pin a version, keep settings in one file and make upgrades one command.

## Debian or Ubuntu server

Docker Engine comes from Docker's own apt repository; Debian's `docker.io` package lacks Compose v2. If the server has no Docker yet, the installer can set it up (`--install-docker`), or follow Docker's guide once:

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

On Ubuntu, write `ubuntu` in place of `debian` in both URLs. Then take the installer out of the image and run it:

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0 --owner-email you@example.com
```

It asks for the owner's password, writes `/opt/wizmoni/compose.yaml` and `/opt/wizmoni/.env`, starts the console, waits until it is healthy and prints the address. The address defaults to `http://<the server's first IP>:3200`; give `--url` when people reach it by a name. The containers start again with the server, since Docker starts on boot and the service restarts unless stopped.

From a checkout of the repository, `deploy/install.sh` is the same file: copy it to the server, and add `--install-docker` to install Docker in the same run.

Docker publishes ports past `ufw`'s rules. Keep the console reachable only where it should be: a cloud firewall, `--domain` (which binds it to 127.0.0.1 behind Caddy), or `WIZMONI_BIND=127.0.0.1` behind a proxy of your own.

## Windows

Install Docker Desktop (`winget install -e --id Docker.DockerDesktop`), start it once and leave it in Linux containers mode. Then, in PowerShell:

```powershell
docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.ps1 > install.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.1.0 -OwnerEmail you@example.com
```

The setup goes to `%USERPROFILE%\wizmoni` (`-Dir` to choose) and opens at http://localhost:3200; give `-Url http://<computer name>:3200` when others connect, and allow the port in Windows Firewall. The script works in Windows PowerShell 5.1 and PowerShell 7 and takes the same options as the Linux installer, written `-Port`, `-Domain`, `-Database`, `-DatabaseUrl`, `-OwnerEmail`, `-OwnerName`, `-DockerSocket`, `-NoStart`, `-Yes`. If it starts Docker Desktop itself, allow a minute. For wizmoni to come back after a restart, let Docker Desktop start when you sign in (its default).

On Windows Server, install WSL 2 with a Debian or Ubuntu distribution, install Docker Engine inside it as on a Linux server and run `install.sh` there.

## macOS

With Docker Desktop, OrbStack or Colima running:

```bash
docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sh install.sh --owner-email you@example.com
```

Without `sudo` the setup goes to `~/wizmoni`.

## Installer options

| Linux, macOS | Windows | Effect |
|---|---|---|
| `--dir PATH` | `-Dir` | Folder for the setup: `/opt/wizmoni` as root, else `~/wizmoni` |
| `--image NAME` | `-Image` | Image repository, default `chesswizard07/wizmoni` |
| `--version TAG` | `-Version` | Tag to run, e.g. `0.1.0`; default `latest`, and an upgrade keeps the current one |
| `--port PORT` | `-Port` | Port on the host, default 3200 |
| `--url URL` | `-Url` | The address people open; used in Slack links and pairing commands |
| `--domain NAME` | `-Domain` | HTTPS for that domain through Caddy, with a certificate from Let's Encrypt |
| `--database MODE` | `-Database` | `embedded` (default), `postgres`, `timescaledb` or `external` |
| `--database-url URL` | `-DatabaseUrl` | The database for `external` |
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

Behind a proxy of your own (nginx, Traefik, a load balancer), forward to port 3200, keep `WIZMONI_BIND=127.0.0.1` when the proxy is on the same host, and set `WIZMONI_URL` and `WIZMONI_SECURE_COOKIES=true`.

## The database

| Choice | What runs | When |
|---|---|---|
| `embedded` | PostgreSQL 17 inside the wizmoni container, on the `/data` volume | One server, the simplest setup |
| `postgres` | A `postgres:17-alpine` container next to it, password generated | When you want to back up and tune the database on its own |
| `timescaledb` | A `timescale/timescaledb:latest-pg17` container | Long metric history: about 4.5 times smaller for raw frames and 3 times for rollups |
| `external` | Nothing; `DATABASE_URL` points at your server | Managed databases (Cloud SQL, RDS) and existing clusters |

Choose before the first start: the metric store picks its engine when it is created, and changing the choice later starts an empty database (the installer asks before it does). With a database of its own the console waits up to a minute for it at start. Build with `--build-arg EMBEDDED_POSTGRES=false` for an image without the built-in PostgreSQL. See [Where the data lives](16-data.md).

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

`GET /api/health` answers `{"status":"ok"}` when the database is reachable; the image's health check uses it. `docker compose logs -f wizmoni` shows the start (secret, database, migrations) and the console; Docker keeps five files of 10 MB per container.

## Removing it

`docker compose down` in the setup folder stops and removes the containers and keeps the data; `docker compose down -v` deletes the volumes too, the data and the generated secret with them.

<!-- foot -->
← Previous: [Working on wizmoni](14-development.md) · [Documentation](README.md) · Next: [Where the data lives](16-data.md) →
<!-- /foot -->
