# <img src="docs/assets/icon.png" alt="" width="34" align="top"> wizmoni

**See inside every resource, know when to act, act from the same screen.**

<!-- tour -->
![A short tour of wizmoni: the overview, the map, resources, findings, system analysis, capacity, the assistant and the dark theme](docs/assets/wizmoni-en.gif)
<!-- /tour -->

wizmoni is a self-hosted console for monitoring and operating the resources your systems run on. It collects their metrics, explains what it sees, acts on the measurements through rules and flows, and lets you ask Claude about the system at any moment and act on the answer from the same screen.

It is not tied to one technology: every resource is a kind with a role (a message hub, a service, a store or an endpoint), and the map, rules, capacity model and Claude's context follow from that role. Today's kinds are NATS servers, workers, APIs, Redis, ClickHouse, PostgreSQL, HTTP/TCP endpoints and clusters of servers, on Google Cloud, Kubernetes, Docker or plain addresses; a new technology is a new kind.

[Türkçe](README.tr.md) · [Documentation](docs/en/README.md) · [Changelog](CHANGELOG.md)

## What it does

- **Resources of every kind** — NATS servers (streams, consumers, connections, JetStream storage), workers and APIs on Cloud Run, Kubernetes or Docker (instances, utilisation, request rate, p50/p95/p99 latency, error share), Redis self-managed or on Memorystore (memory, hit ratio, commands, persistence, replication), ClickHouse (queries, inserts, parts, merges, replication, disks), PostgreSQL (transactions, cache hit, connections, locks, wraparound, replication and slots, the heaviest tables and statements) and HTTP/TCP endpoints (latency, status, body, certificate expiry). A cluster of NATS, Redis or ClickHouse servers is one resource, so what its members hold together is counted once.
- **Live monitoring and history** — each resource's metrics as they change, a moving map of how resources feed and call one another, and history from 15 minutes to a year in tiers of raw, minute and hourly data.
- **Ask the server, read its logs** — the Query Explorer asks each resource what its kind and its host can answer: NATS streams and messages, Redis keys, read-only ClickHouse and PostgreSQL SQL, sessions, locks and statements, Cloud Run revisions, Kubernetes pods, Docker containers; every row opens in full and copies, and leads to its own detail. The Logs Explorer reads Cloud Logging, Kubernetes, Docker, ClickHouse and PostgreSQL logs with one query language. Revisions with their traffic and the certificates every TLS address presents sit beside them.
- **Findings** — rules for availability, capacity, performance, durability, security and configuration run after every collection, with evidence and numbered fixes, per-project thresholds, and deliberate retries told apart from failures.
- **System analysis and capacity** — flow balance, paths, blast radius, single points of failure and load scenarios such as "what breaks first at twice today's traffic", all from measured figures.
- **Actions from the metrics** — flows with interval, cron (in a time zone), finding or external triggers, conditions, and actions: scale, autoscale, resize, notify, webhook, backup; dry run and cooldown. The same actions on every resource behind a confirmation, written to the audit log.
- **Claude, whenever you want it** — ask about the system in a project conversation or from any finding, resource or analysis, always with the latest measurements; answers come as prioritised actions marked where wizmoni can carry them out. Claude can also analyse new findings and review the project on its own, and good answers are kept as playbooks that answer the next occurrence without a call. Through the Anthropic API, Claude Code on the server, or Claude Code on each person's own paired machine, with the model chosen per call.
- **Backups** — NATS streams, Redis RDB copies and Memorystore exports, ClickHouse exports and native backups, PostgreSQL dumps and platform definitions to a folder, Cloud Storage or an SFTP server: encrypted before they leave, verified where they land, copied for 3-2-1, kept by daily, weekly and monthly retention, opened with `openssl` alone, each with its restore commands. Compute Engine disk snapshots.
- **Notifications** — an in-app inbox and Slack channels with severity and kind filters, and the fix or Claude's plan written into the message.
- **Cloud and on-premises** — providers for Google Cloud, Docker and Kubernetes; private CAs and mutual TLS, tokens, NKeys and `.creds`, proxies in front of monitoring, Docker over TLS.
- **English and Turkish**, dark and light, your own branding, roles, invitations and audit, secrets encrypted at rest. No telemetry.

## Quick start

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
cp .env.example .env
```

Set `AUTH_SECRET` in `.env` (`openssl rand -base64 48`), then:

```bash
npm install
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

Open http://localhost:3200. For traffic to look at, run `npm run demo:nats`.

## On a server

The image is on Docker Hub as [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni), for Linux (x86-64 and ARM64), macOS and Windows with Docker, with its own database inside. To try it:

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

For a machine you keep, the installers pin a version, create the first owner, add HTTPS or a separate database on request and upgrade with one command. On a Debian or Ubuntu server with Docker:

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.3 /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0-beta.3 --owner-email you@example.com
```

Step-by-step guides for [Debian or Ubuntu](docs/en/15-docker.md#debian-or-ubuntu-step-by-step), [Windows](docs/en/15-docker.md#windows-10-and-11-step-by-step) and [macOS](docs/en/15-docker.md#macos-step-by-step), and the [first steps after installing](docs/en/15-docker.md#after-installing), are in [Running on a server](docs/en/15-docker.md). Publishing the image: [Building and publishing images](docs/en/19-images.md).

## Documentation

Start with the [overview](docs/en/01-overview.md); the [documentation index](docs/en/README.md) lists every section. Working on the code: [How the code is organised](docs/en/13-architecture.md) and [Working on wizmoni](docs/en/14-development.md).

## License

Apache License 2.0 — see [LICENSE](LICENSE).
