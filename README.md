# <img src="docs/assets/icon.png" alt="" width="34" align="top"> wizmoni

**See inside every resource, know when to act, act from the same screen.**
A self-hosted observability and operations console for the systems behind your product: NATS, Redis, ClickHouse, PostgreSQL, ZITADEL, web servers, web apps, APIs and workers on Google Cloud, Kubernetes, Docker or plain servers, with Claude built in.

[![CI](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml/badge.svg)](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChessWizard/wizmoni?include_prereleases&sort=semver&logo=github)](https://github.com/ChessWizard/wizmoni/releases)
[![Docker pulls](https://img.shields.io/docker/pulls/chesswizard07/wizmoni?logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni)
[![Image version](https://img.shields.io/docker/v/chesswizard07/wizmoni?sort=semver&label=image&logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni/tags)
[![License](https://img.shields.io/github/license/ChessWizard/wizmoni)](LICENSE)

[Try it](#try-it-in-one-minute) · [Documentation](docs/en/README.md) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/ChessWizard/wizmoni/discussions) · [Contributing](CONTRIBUTING.md) · [Türkçe](README.tr.md)

<!-- tour -->
![A short tour of wizmoni: the overview, the map, resources, findings, system analysis, capacity, the assistant and the dark theme](docs/assets/wizmoni-en.gif)
<!-- /tour -->

## Try it in one minute

```bash
docker run -d --name wizmoni -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Open http://localhost:3200 and create the first owner. It is one container with its own database inside, for Linux (x86-64 and ARM64), macOS and Windows. To keep it on a server, see [On a server](#on-a-server).

## Why wizmoni

- **One container, nothing else to run.** The console, its background jobs and its database ship as one image; upgrades are one command.
- **It knows what each resource is for.** Every resource has a role (a message hub, a service, a store or an endpoint), and the live map, the rules, the capacity model and Claude's context follow from it. A new technology is a new kind.
- **From a metric to an action on the same screen.** Findings come with evidence and numbered fixes; flows scale, resize, back up and notify on their own; every action is confirmed and audited.
- **Claude with your live measurements.** Ask from any finding, resource or analysis and get prioritised actions it can carry out, through the Anthropic API or Claude Code on the server or on your own machine.
- **Yours.** Self-hosted, no telemetry, Apache 2.0, in English and Turkish.

## At a glance

| | |
|---|---|
| **Observe** | Live metrics and a year of history, a moving map of how resources feed and call each other, the Query and Logs Explorers, OpenTelemetry traces, dashboards |
| **Understand** | Findings with evidence, system analysis and blast radius, forecasts and what-if capacity, costs and savings, security scans and attacks |
| **Act** | Flows that scale, resize, back up, notify and block attackers; encrypted backups; deploy flows across GitHub, GitLab, Cloud Build and Argo CD; tests, load tests and chaos experiments; licences and upgrades for customers who run your product on their own servers |
| **Respond** | Incidents with a probable root, on-call and escalation, SLOs and synthetic checks, a public status page, postmortems drafted by Claude |
| **Assist** | Claude on every screen; bots for your team on Slack and Google Meet and for your customers on WhatsApp, answering from the same data, your status page and your help center |

<details>
<summary><b>Everything it does</b></summary>

wizmoni is a self-hosted console for monitoring and operating the resources your systems run on. It collects their metrics, explains what it sees, acts on the measurements through rules and flows, and lets you ask Claude about the system at any moment and act on the answer from the same screen.

It is not tied to one technology: every resource is a kind with a role (a message hub, a service, a store or an endpoint), and the map, rules, capacity model and Claude's context follow from that role. Today's kinds are NATS servers, workers, APIs, web apps, web servers and proxies, ZITADEL, Redis, ClickHouse, PostgreSQL, HTTP/TCP endpoints, machines, clusters of servers and product groups, on Google Cloud, Kubernetes, Docker or plain addresses; a new technology is a new kind.

- **Resources of every kind** — NATS servers (streams, consumers, connections, JetStream storage), workers and APIs on Cloud Run, Kubernetes or Docker (instances, utilisation, request rate, p50/p95/p99 latency, error share), web apps such as Next.js and React sites (pages, speed, security headers, versions), web servers and proxies such as nginx, Traefik, Caddy, HAProxy and Envoy (requests, errors, upstreams, certificates), ZITADEL (sign-ins, events, policies, projections), Redis self-managed or on Memorystore (memory, hit ratio, commands, persistence, replication), ClickHouse (queries, inserts, parts, merges, replication, disks), PostgreSQL (transactions, cache hit, connections, locks, wraparound, replication and slots, the heaviest tables and statements) and HTTP/TCP endpoints (latency, status, body, certificate expiry). A cluster of NATS, Redis or ClickHouse servers is one resource, so what its members hold together is counted once; a product group shows the parts of one product together, such as ZITADEL with its database.
- **Live monitoring and history** — each resource's metrics as they change, a moving map of how resources feed and call one another, and history from 15 minutes to a year in tiers of raw, minute and hourly data.
- **Ask the server, read its logs** — the Query Explorer asks each resource what its kind and its host can answer: NATS streams and messages, Redis keys, read-only ClickHouse and PostgreSQL SQL, sessions, locks and statements, Cloud Run revisions, Kubernetes pods, Docker containers; every row opens in full and copies, and leads to its own detail. The Logs Explorer reads Cloud Logging, Kubernetes, Docker, ClickHouse and PostgreSQL logs with one query language. Revisions with their traffic and the certificates every TLS address presents sit beside them.
- **Findings** — rules for availability, capacity, performance, durability, security and configuration run after every collection, with evidence and numbered fixes, per-project thresholds, and deliberate retries told apart from failures.
- **System analysis and capacity** — flow balance, paths, blast radius, single points of failure and load scenarios such as "what breaks first at twice today's traffic", all from measured figures.
- **Actions from the metrics** — flows with interval, cron (in a time zone), finding or external triggers, conditions, and actions: scale, autoscale, resize, notify, webhook, backup; dry run and cooldown. The same actions on every resource behind a confirmation, written to the audit log.
- **Claude, whenever you want it** — ask about the system in a project conversation or from any finding, resource or analysis, always with the latest measurements; answers come as prioritised actions marked where wizmoni can carry them out. Claude can also analyse new findings and review the project on its own, and good answers are kept as playbooks that answer the next occurrence without a call. Through the Anthropic API, Claude Code on the server, or Claude Code on each person's own paired machine, with the model chosen per call. Pictures, PDFs and documents go in; files, charts and diagrams come back.
- **Backups** — NATS streams, Redis RDB copies and Memorystore exports, ClickHouse exports and native backups, PostgreSQL dumps, ZITADEL exports, web server configurations, whole product groups and platform definitions to a folder, Cloud Storage or an SFTP server: encrypted before they leave, verified where they land, copied for 3-2-1, kept by daily, weekly and monthly retention, opened with `openssl` alone, each with its restore commands. Compute Engine disk snapshots.
- **Incidents and on-call** — related findings grouped into one incident with an owner, a timeline and a probable root; runbooks with one-click flows; silences, maintenance windows and deploy grace against noise; on-call rotations and escalation policies that page people by email or through PagerDuty and Opsgenie until someone acknowledges; postmortems drafted by Claude.
- **Reliability and traces** — SLOs with error budgets and multi-window burn-rate alerts; multi-step HTTP, TCP/TLS and DNS synthetic checks with secrets and extracted values; log counters that turn matching log lines into metrics with alarms; a deploy timeline fed by detected revisions, CI reports and notes, drawn on charts and into incidents; OpenTelemetry traces over OTLP/HTTP with whole-trace sampling, per-service request, error and latency series and a waterfall view.
- **Planning** — forecasts with a trend and a daily or weekly pattern that date when each limit is reached and alert ahead of time; what-if for growth targets such as 50 million messages a day, with a dated growth timeline; k6 load tests imported by hand or from CI that measure capacity per instance and feed it into the model; chaos experiments with a hypothesis, guardrails, automatic rollback and a verdict; and, per resource, what stops if it goes down, with declared behaviour and chaos proof.
- **Costs** — daily, weekly and monthly cost per resource, service and SKU from the Google Cloud billing export in BigQuery, plus entered prices for servers without a bill; monthly budgets for the project, a resource or a service, with alerts at each threshold and on the month-end forecast, and an alert on an unusual day; the cost per 1,000 messages with a projection at a target volume; and savings: unattached disks, unused external IPs, long-stopped VMs and oversized services, with the amount each costs.
- **Security** — scans of every resource against 60 checks matched to its kind and the OWASP Top 10, quick, standard or deep, on your own schedule; attacks, bots and break-in attempts found in the logs, with their addresses blocked by hand, by a flow or through Google Cloud; a plan of what to do first, also from Claude; management ports that firewall rules open to the internet; the age and expiry of every stored key, certificate and token, with ingest token rotation and guided replacement of service account keys; per-project roles and members-only projects; single sign-on with Google Workspace or any OpenID Connect provider; and the audit log copied to Cloud Storage, BigQuery, a webhook, Splunk or syslog.
- **Dashboards, saved views and search** — drag-and-drop boards of metric charts, single values with thresholds, findings, incidents, SLOs, checks, resource health, budgets and notes, starting from a ready-made board and arranged by mouse or keyboard; saved views that remember a page with its filters and tabs, shared with the project or pinned to the sidebar; and ⌘K search with commands across every project you can open.
- **Status page and on-call on the phone** — a public status page per project built from checks, SLOs and resources, with daily uptime bars, public incidents and maintenance, an Atom feed and JSON; and an on-call view for phones that installs as an app, to acknowledge, resolve and silence with one tap.
- **Notifications** — an in-app inbox and channels to Slack, signed webhooks, PagerDuty, Opsgenie and email, with severity and kind filters and the fix or Claude's plan written into the message.
- **Cloud and on-premises** — providers for Google Cloud, Docker and Kubernetes; private CAs and mutual TLS, tokens, NKeys and `.creds`, proxies in front of monitoring, Docker over TLS.
- **Yours to shape** — seven themes for the whole console, each in dark and light, that change where the menu is, the type, the density and the shapes, not only the colors; your own branding; English and Turkish; six roles over a tree of more than 200 single permissions that you can change for a role, for one person or for a project; invitations and audit. No telemetry.
- **Delivery** — GitHub Actions, GitLab CI, Cloud Build and Argo CD in one place: pull requests, live run logs, deploys and rollbacks tied to the servers they reach, and deploy flows that run step by step, on a schedule or for part of the fleet, with Claude's review of what a release changes.
- **Environments and secrets** — the settings and secrets of every environment in one place, compared side by side and sent to GitHub, GitLab, Cloud Run, Kubernetes, Docker or a `.env` file after a preview; encrypted in wizmoni or kept in Google Secret Manager or Vault, with versions, reminders to renew, approvals and a check for values changed by hand.
- **On-premises customers** — licences, releases and upgrades of your product on servers you cannot reach: signed licences the server verifies without a connection, releases signed in your CI and rolled out to pilot customers first, and upgrades that the customer runs with one command, that start in a maintenance window the customer approved, or that travel on a USB stick into a closed network. The servers ask; wizmoni never connects to them.
- **Remote access** — with a customer's permission, see and operate their server like your own: metrics, logs, queries, restarts and settings. The customer decides what is allowed and until when, passwords stay on their server, and a log there says what was done.
- **Jobs and tests** — every run of a Cloud Run job or Kubernetes CronJob with its logs, to run now, stop or pause; and tests built without code: smoke, API regression, contract, load and protocol checks and chaos experiments, in a sandbox by default.
- **Bots and help center** — assistants with their own name, role, knowledge and project access, set up from a plain description if you like, that answer on Slack, WhatsApp and Google Meet (with meeting notes and action plans) in the language people write in; guided WhatsApp flows with buttons, lists, cards, forms, templates and requests to your own systems, built on a map or by describing them, tested with real messages on a phone, run on a schedule, and explained and improved by Claude; whole bots saved to a file and moved; and a multilingual public help center, on your own domain, that customer bots answer from.

</details>

## Run from source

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
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.19 /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0-beta.19 --owner-email you@example.com
```

Step-by-step guides for [Debian or Ubuntu](docs/en/15-docker.md#debian-or-ubuntu-step-by-step), [Windows](docs/en/15-docker.md#windows-10-and-11-step-by-step) and [macOS](docs/en/15-docker.md#macos-step-by-step), and the [first steps after installing](docs/en/15-docker.md#after-installing), are in [Running on a server](docs/en/15-docker.md). Publishing the image: [Building and publishing images](docs/en/19-images.md).

## Documentation

Start with the [overview](docs/en/01-overview.md); the [documentation index](docs/en/README.md) lists every section. Working on the code: [How the code is organised](docs/en/13-architecture.md) and [Working on wizmoni](docs/en/14-development.md).

## Community

- Questions, ideas and show-and-tell: [Discussions](https://github.com/ChessWizard/wizmoni/discussions).
- Bugs and feature requests: [Issues](https://github.com/ChessWizard/wizmoni/issues/new/choose).
- Want to help? Read [CONTRIBUTING.md](CONTRIBUTING.md); issues labelled `good first issue` are a good start.
- Security issues: privately, as described in [SECURITY.md](SECURITY.md).
- Everyone is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

If wizmoni is useful to you, a ⭐ helps other people find it.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
