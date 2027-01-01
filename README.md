# <img src="docs/assets/icon.png" alt="" width="34" align="top"> wizmoni

**See everything you run. Ask why it broke. Fix it from the same screen.**

wizmoni is an open source, self-hosted control room for the systems behind your product: monitoring, security, automation and AI in one console. It watches your servers, databases, queues, websites and sign-in, scans them for security holes, catches attacks as they happen, and acts on what it finds: scale, back up, block, deploy, tell the right person.

Claude is on every screen to explain what is going on and prepare the fix, and nothing changes until you approve it. Turn your own data into dashboards, build bots that answer your team and your customers from the data you choose, and look after the customers who run your product on their own servers.

**Works with** NATS, Redis, ClickHouse, PostgreSQL, ZITADEL, nginx, Traefik, Next.js, your own APIs and workers, on Google Cloud, AWS, Azure, Kubernetes, Docker or plain servers. One container, your server, no telemetry.

[![CI](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml/badge.svg)](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChessWizard/wizmoni?include_prereleases&sort=semver&logo=github)](https://github.com/ChessWizard/wizmoni/releases)
[![Docker pulls](https://img.shields.io/docker/pulls/chesswizard07/wizmoni?logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni)
[![Image version](https://img.shields.io/docker/v/chesswizard07/wizmoni?sort=semver&label=image&logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni/tags)
[![License](https://img.shields.io/github/license/ChessWizard/wizmoni)](LICENSE)

[Try it](#try-it-in-one-minute) · [What it does](#what-you-can-do-with-it) · [Documentation](docs/en/README.md) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/ChessWizard/wizmoni/discussions) · [Contributing](CONTRIBUTING.md) · [Türkçe](README.tr.md)

<!-- tour -->
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/wizmoni-en-dark.gif"><img alt="A short tour of wizmoni: the live map, an incident, an answer from Claude, attacks, a dashboard, a WhatsApp flow and on-prem customers" src="docs/assets/wizmoni-en.gif"></picture>
<!-- /tour -->

## Try it in one minute

```bash
docker run -d --name wizmoni -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Open http://localhost:3200 and create the first owner. It is one container with its own database inside, for Linux (x86-64 and ARM64), macOS and Windows. To keep it on a server, see [On a server](#on-a-server).

## What you can do with it

The recordings show **Acme**, a made-up online store with sample data; Claude's answers in them are examples written for the recording.

| | |
|---|---|
| [👀 Watch every system](#-watch-every-system) | [🚨 Find the cause, not just the alarm](#-find-the-cause-not-just-the-alarm) |
| [🔌 Connect what you already run](#-connect-what-you-already-run) | [⚡ Let routine work run itself](#-let-routine-work-run-itself) |
| [🔒 Scan for holes, stop attacks](#-scan-for-holes-stop-attacks) | [✨ Ask Claude, approve the fix](#-ask-claude-approve-the-fix) |
| [📊 Describe a dashboard, get it live](#-describe-a-dashboard-get-it-live) | [🤖 Build bots for your team and customers](#-build-bots-for-your-team-and-customers) |
| [🧩 Put wizmoni into your own product](#-put-wizmoni-into-your-own-product) | [🏢 Run on-prem customers](#-run-on-prem-customers) |
| [🚀 Release many services in order](#-release-many-services-in-order) | [🔐 Decide who can do what](#-decide-who-can-do-what) |

### 👀 Watch every system

Your databases, queues, servers, websites and sign-in on one page, live. A map draws itself from the real connections, so you see what feeds what and what stops if one part goes down. Open any system to go deeper: NATS streams, slow SQL queries, Redis keys, logs, traces, certificates and up to a year of history.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/monitoring-en-dark.gif"><img alt="Acme Store in wizmoni: the overview, the live map, a NATS server and a PostgreSQL database" src="docs/assets/monitoring-en.gif"></picture>

[Overview](docs/en/01-overview.md) · [Query Explorer](docs/en/22-explorer.md) · [Logs](docs/en/23-logs.md) · [Traces](docs/en/28-traces.md)

### 🔌 Connect what you already run

Pick a kind, give the address, and measuring starts. NATS, Redis, ClickHouse, PostgreSQL, APIs and workers, **web servers and proxies** (nginx, Traefik, Caddy, HAProxy, Envoy), **web apps** (Next.js, React and others) and **ZITADEL** sign-in, on **Google Cloud, AWS, Azure**, Kubernetes, Docker or plain servers. A cloud account shows what runs in it, and you add what you tick. **Product groups** keep the parts of one product together, such as ZITADEL with its database.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/resources-en-dark.gif"><img alt="Adding a system, then the pages of an nginx server, a ZITADEL and a Next.js web app" src="docs/assets/resources-en.gif"></picture>

[Resources](docs/en/03-projects-resources.md) · [Web servers and web apps](docs/en/45-web.md) · [ZITADEL](docs/en/46-zitadel.md)

### 🚨 Find the cause, not just the alarm

Rules check every measurement and say what is wrong, why, and how to fix it. Related problems become **one incident** with a probable cause, an owner and a timeline, and on-call schedules reach the right person. Ask "what if traffic triples?" and see which part breaks first, before it happens.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/incidents-en-dark.gif"><img alt="A finding with its fix, an incident being acknowledged and a what-if for three times the traffic" src="docs/assets/incidents-en.gif"></picture>

[Findings](docs/en/06-findings-rules.md) · [Incidents and on-call](docs/en/26-incidents.md) · [Planning](docs/en/29-planning.md)

### ⚡ Let routine work run itself

A flow is a trigger, a condition and an action. Add workers when orders pile up, block an attacker for a day, tell the team when checkout slows down, back up every night. Try each flow in **dry run** first; every action is written to the audit log. Backups are encrypted, checked where they land and can be opened without wizmoni.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/automation-en-dark.gif"><img alt="Three flows with their latest runs, a new flow being built and the backup page" src="docs/assets/automation-en.gif"></picture>

[Flows and autoscaling](docs/en/08-flows.md) · [Backups](docs/en/09-backups.md)

### 🔒 Scan for holes, stop attacks

**118 security checks**, matched to each system and the OWASP Top 10, look for open doors, versions with known holes, weak settings, missing headers and unprotected backups. Add checks of your own and the results of ZAP, Nuclei, Nmap or Trivy. Every problem comes with the steps that solve it, on screen or as a PDF, Word or Excel report. Your own logs are read for password guessing, SQL injection and scanners, and wizmoni **blocks the attacker itself** on nginx, HAProxy, Traefik, Caddy or your cloud's firewall, from the same page or from a flow. It also reads your Google Cloud, AWS and Azure accounts for open doors, old keys and too many rights, and closes many of them for you.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security-en-dark.gif"><img alt="A security scan running, the list of what to fix first, attacks per day and the details of one attack" src="docs/assets/security-en.gif"></picture>

[Security](docs/en/31-security.md)

### ✨ Ask Claude, approve the fix

"Who attacked us last night, and what should I do?" Claude reads your live measurements, logs and incidents, answers with tables and charts, and prepares the action for you to **apply or reject**. Add screenshots, PDFs and documents to a question; get PDF, Word, Excel and PowerPoint files, charts and pictures back, and open them in the panel or download them. Use the Anthropic API or your own Claude Code.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/assistant-en-dark.gif"><img alt="Asking Claude about last night's attacks, an answer with a chart, and approving a block" src="docs/assets/assistant-en.gif"></picture>

[The Claude assistant](docs/en/11-assistant.md)

### 📊 Describe a dashboard, get it live

Say what you want to see every morning and Claude builds the board, from system metrics **and SQL on your own databases**: orders and revenue beside the health of the servers that carry them. Want it different? Say so: Claude adds, changes or removes just that, and shows you the difference first. Move and resize anything, search and filter the tables, share the board by link, or send it as a PDF or Excel report.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboards-en-dark.gif"><img alt="Claude building a dashboard from one sentence, then a finished board with orders and system health" src="docs/assets/dashboards-en.gif"></picture>

[Dashboards, saved views and search](docs/en/32-dashboards-views-search.md)

### 🤖 Build bots for your team and customers

Describe the bot you need and Claude prepares its character, limits and knowledge. You choose **exactly which projects and which data it may read**. It answers on your own site, WhatsApp, Slack and Google Meet; guided WhatsApp flows add buttons, lists, forms and requests to your own systems, and a colleague takes over when needed. You decide whether conversations are kept, for how long and in which database. Customer bots answer from your help center and status page only.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/bots-en-dark.gif"><img alt="A bot made from a description, the data it may read, and a WhatsApp flow being tried" src="docs/assets/bots-en.gif"></picture>

[Bots](docs/en/38-bots.md) · [WhatsApp flows](docs/en/42-whatsapp-flows.md) · [Help center](docs/en/39-help-center.md)

### 🧩 Put wizmoni into your own product

The [SDK](https://github.com/ChessWizard/wizmoni-sdk) takes the features of wizmoni out of the console and into your own site, app and server, section by section. **Bots** are the first: shape the chat beside a sample page or **tell Claude what you want**: twelve themes, your own logo or GIF, and any place on the page, which visitors can change by dragging. Try every call to WhatsApp, Slack and Google Meet, then take complete files for HTML, React, Next.js, Vue.js, WordPress, mobile apps, Python, Go and more.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/sdk-en-dark.gif"><img alt="A wish typed to Claude, the chat beside a sample page, the finished code, and the shop of Acme with the chat in it" src="docs/assets/sdk-en.gif"></picture>

[Try it live](https://chesswizard.github.io/wizmoni-sdk/) · [npm](https://www.npmjs.com/package/@wizmoni/sdk) · [The SDK in the console](docs/en/49-sdk.md) · [API and SDK](docs/en/47-api-sdk.md)

### 🏢 Run on-prem customers

When customers run your product on their own servers, see every installation in one table: version, licence, servers and who still waits for a security update. Issue **signed licences**, open releases to pilots first and approve upgrades, also for networks with no internet. With the customer's permission, help on their server **without a VPN**; they set the limits and can close the door at any time.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/onprem-en-dark.gif"><img alt="Releases, the installations of four customers, one customer's licence and upgrades, and remote access" src="docs/assets/onprem-en.gif"></picture>

[On-premises customers](docs/en/43-onprem.md) · [Remote access](docs/en/44-remote-access.md)

### 🚀 Release many services in order

Follow every pipeline of GitHub Actions, GitLab, Cloud Build and Argo CD beside the servers it changes. A deploy flow releases services one after another, compares the speed before and after, waits for your yes, and rolls back if something fails. Compare the settings and secrets of each environment side by side and spot what is missing before the release does.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/delivery-en-dark.gif"><img alt="Pipelines, a deploy flow waiting for approval and environments compared side by side" src="docs/assets/delivery-en.gif"></picture>

[Delivery](docs/en/34-delivery.md) · [Environments and secrets](docs/en/41-environments-secrets.md)

### 🔐 Decide who can do what

Start with six roles and change any of **221 permissions** for a role, a person or a project. Sign in with Google Workspace or any OpenID Connect provider. Make the console yours with seven themes, each in dark and light, in English and Turkish.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/access-en-dark.gif"><img alt="The permission tree of a role, then two of the seven themes" src="docs/assets/access-en.gif"></picture>

[Settings, people and security](docs/en/12-settings-security.md)

## Why wizmoni

- **One container, nothing else to run.** The console, its background jobs and its database ship as one image; upgrades are one command.
- **It knows what each resource is for.** Every resource has a role (a message hub, a service, a store or an endpoint), and the live map, the rules, the capacity model and Claude's context follow from it. A new technology is a new kind.
- **From a metric to an action on the same screen.** Findings come with evidence and numbered fixes; flows scale, resize, back up and notify on their own; every action is confirmed and audited.
- **Claude with your live measurements.** Ask from any finding, resource or analysis and get prioritised actions it can carry out, through the Anthropic API or Claude Code on the server or on your own machine.
- **Yours.** Self-hosted, no telemetry, Apache 2.0, in English and Turkish.

<details>
<summary><b>Everything it does</b></summary>

wizmoni is a self-hosted console for monitoring and operating the resources your systems run on. It collects their metrics, explains what it sees, acts on the measurements through rules and flows, and lets you ask Claude about the system at any moment and act on the answer from the same screen.

It is not tied to one technology: every resource is a kind with a role (a message hub, a service, a store or an endpoint), and the map, rules, capacity model and Claude's context follow from that role. Today's kinds are NATS servers, workers, APIs, web apps, web servers and proxies, ZITADEL, Redis, ClickHouse, PostgreSQL, HTTP/TCP endpoints, machines, clusters of servers and product groups, on Google Cloud, AWS, Azure, Kubernetes, Docker or plain addresses; a new technology is a new kind.

- **Resources of every kind** — NATS servers (streams, consumers, connections, JetStream storage), workers and APIs on Cloud Run, Amazon ECS, AWS Lambda, Azure Container Apps, App Service, Kubernetes or Docker (instances, utilisation, request rate, p50/p95/p99 latency, error share), web apps such as Next.js and React sites (pages, speed, security headers, versions), web servers and proxies such as nginx, Traefik, Caddy, HAProxy and Envoy (requests, errors, upstreams, certificates), ZITADEL (sign-ins, events, policies, projections), Redis self-managed or on Memorystore, ElastiCache or Azure (memory, hit ratio, commands, persistence, replication), ClickHouse (queries, inserts, parts, merges, replication, disks), PostgreSQL (transactions, cache hit, connections, locks, wraparound, replication and slots, the heaviest tables and statements), also as Cloud SQL, Amazon RDS, Aurora or Azure Database, virtual machines of the three clouds (processor, memory, disks) and HTTP/TCP endpoints (latency, status, body, certificate expiry). A cluster of NATS, Redis or ClickHouse servers is one resource, so what its members hold together is counted once; a product group shows the parts of one product together, such as ZITADEL with its database.
- **Live monitoring and history** — each resource's metrics as they change, a moving map of how resources feed and call one another, and history from 15 minutes to a year in tiers of raw, minute and hourly data.
- **Ask the server, read its logs** — the Query Explorer asks each resource what its kind and its host can answer: NATS streams and messages, Redis keys, read-only ClickHouse and PostgreSQL SQL, sessions, locks and statements, Cloud Run revisions, ECS tasks, Kubernetes pods, Docker containers, who changed a resource in its cloud; every row opens in full and copies, and leads to its own detail. The Logs Explorer reads Cloud Logging, CloudWatch, Azure Monitor, Kubernetes, Docker, ClickHouse and PostgreSQL logs with one query language. Revisions with their traffic and the certificates every TLS address presents sit beside them.
- **Findings** — rules for availability, capacity, performance, durability, security and configuration run after every collection, with evidence and numbered fixes, per-project thresholds, and deliberate retries told apart from failures.
- **System analysis and capacity** — flow balance, paths, blast radius, single points of failure and load scenarios such as "what breaks first at twice today's traffic", all from measured figures.
- **Actions from the metrics** — flows with interval, cron (in a time zone), finding or external triggers, conditions, and actions: scale, autoscale, resize, notify, webhook, backup, block an attacker; dry run and cooldown. The same actions on every resource behind a confirmation, written to the audit log.
- **Claude, whenever you want it** — ask about the system in a project conversation or from any finding, resource or analysis, always with the latest measurements; answers come as prioritised actions marked where wizmoni can carry them out. Claude can also analyse new findings and review the project on its own, and good answers are kept as playbooks that answer the next occurrence without a call. Through the Anthropic API, Claude Code on the server, or Claude Code on each person's own paired machine, with the model chosen per call. Pictures, PDFs and documents go in, up to Claude's own limits; PDF, Word, Excel and PowerPoint files, charts, pictures and diagrams come back, to look at in the panel and to download.
- **Backups** — NATS streams, Redis RDB copies and Memorystore exports, ClickHouse exports and native backups, PostgreSQL dumps, ZITADEL exports, web server configurations, whole product groups and platform definitions to a folder, Cloud Storage or an SFTP server: encrypted before they leave, verified where they land, copied for 3-2-1, kept by daily, weekly and monthly retention, opened with `openssl` alone, each with its restore commands. Compute Engine disk snapshots.
- **Incidents and on-call** — related findings grouped into one incident with an owner, a timeline and a probable root; runbooks with one-click flows; silences, maintenance windows and deploy grace against noise; on-call rotations and escalation policies that page people by email or through PagerDuty and Opsgenie until someone acknowledges; postmortems drafted by Claude.
- **Reliability and traces** — SLOs with error budgets and multi-window burn-rate alerts; multi-step HTTP, TCP/TLS and DNS synthetic checks with secrets and extracted values; log counters that turn matching log lines into metrics with alarms; a deploy timeline fed by detected revisions, CI reports and notes, drawn on charts and into incidents; OpenTelemetry traces over OTLP/HTTP with whole-trace sampling, per-service request, error and latency series and a waterfall view.
- **Planning** — forecasts with a trend and a daily or weekly pattern that date when each limit is reached and alert ahead of time; what-if for growth targets such as 50 million messages a day, with a dated growth timeline; k6 load tests imported by hand or from CI that measure capacity per instance and feed it into the model; chaos experiments with a hypothesis, guardrails, automatic rollback and a verdict; and, per resource, what stops if it goes down, with declared behaviour and chaos proof.
- **Costs** — daily, weekly and monthly cost per resource, service and SKU from the Google Cloud billing export in BigQuery, AWS Cost Explorer and Azure Cost Management, plus entered prices for servers without a bill; monthly budgets for the project, a resource or a service, with alerts at each threshold and on the month-end forecast, and an alert on an unusual day; the cost per 1,000 messages with a projection at a target volume; and savings: unattached disks, unused external IPs, long-stopped VMs and oversized services, with the amount each costs.
- **Security** — scans of every resource against 118 checks matched to its kind and the OWASP Top 10 and against the known vulnerabilities of its version, quick, standard or deep, on your own schedule; checks you write yourself, and the results of ZAP, Burp, Nuclei, Nmap, Nessus, OpenVAS, Trivy and other scanners; every problem with the steps, commands and settings that solve it, in the panel and in reports as PDF, Word, Excel, HTML, CSV or SARIF; attacks, bots and break-in attempts found in the logs, with their addresses blocked by wizmoni itself, by hand or by a flow, on nginx, HAProxy, Apache, Traefik, Caddy, Kubernetes ingresses, the firewalls of Google Cloud, AWS and Azure or any firewall that reads a list; the weaknesses of your cloud accounts, among them the findings of Security Command Center, GuardDuty, Security Hub and Defender for Cloud, with repairs that show first what they change and can mostly be undone; a plan of what to do first, also from Claude; management ports that firewall rules open to the internet; the age and expiry of every stored key, certificate and token, with ingest token rotation and guided replacement of service account keys; per-project roles and members-only projects; single sign-on with Google Workspace or any OpenID Connect provider; and the audit log copied to Cloud Storage, BigQuery, Amazon S3, Azure Blob Storage, a webhook, Splunk or syslog.
- **Dashboards, saved views and search** — drag-and-drop boards of twenty kinds of widgets: metric charts, single values with thresholds, gauges, rankings, heatmaps, your own SQL as a table, a chart or a funnel, findings, incidents, on-call, SLOs, checks, resource health, deploys, pipelines, security, certificates, costs, budgets and notes; tables you can search, filter, sort and page through; boards that start from a ready-made one or from a sentence to Claude, change when you say what should be different, and are arranged by mouse or keyboard; saved views that remember a page with its filters and tabs, shared with the project or pinned to the sidebar; and ⌘K search with commands across every project you can open.
- **Status page and on-call on the phone** — a public status page per project built from checks, SLOs and resources, with daily uptime bars, public incidents and maintenance, an Atom feed and JSON; and an on-call view for phones that installs as an app, to acknowledge, resolve and silence with one tap.
- **Notifications** — an in-app inbox and channels to Slack, signed webhooks, PagerDuty, Opsgenie and email, with severity and kind filters and the fix or Claude's plan written into the message.
- **Cloud and on-premises** — providers for Google Cloud, AWS, Azure, Docker and Kubernetes, each with the exact rights it needs, written out to paste; private CAs and mutual TLS, tokens, NKeys and `.creds`, proxies in front of monitoring, Docker over TLS.
- **Yours to shape** — seven themes for the whole console, each in dark and light, that change where the menu is, the type, the density and the shapes, not only the colors; your own branding; English and Turkish; six roles over a tree of more than 200 single permissions that you can change for a role, for one person or for a project; invitations and audit. No telemetry.
- **Delivery** — GitHub Actions, GitLab CI, Cloud Build and Argo CD in one place: pull requests, live run logs, deploys and rollbacks tied to the servers they reach, and deploy flows that run step by step, on a schedule or for part of the fleet, with Claude's review of what a release changes.
- **Environments and secrets** — the settings and secrets of every environment in one place, compared side by side and sent to GitHub, GitLab, Cloud Run, ECS, Lambda, Azure, Kubernetes, Docker or a `.env` file after a preview; encrypted in wizmoni or kept in Google Secret Manager, AWS Secrets Manager, Azure Key Vault or Vault, with versions, reminders to renew, approvals and a check for values changed by hand.
- **On-premises customers** — licences, releases and upgrades of your product on servers you cannot reach: signed licences the server verifies without a connection, releases signed in your CI and rolled out to pilot customers first, and upgrades that the customer runs with one command, that start in a maintenance window the customer approved, or that travel on a USB stick into a closed network. The servers ask; wizmoni never connects to them.
- **Remote access** — with a customer's permission, see and operate their server like your own: metrics, logs, queries, restarts and settings. The customer decides what is allowed and until when, passwords stay on their server, and a log there says what was done.
- **Jobs and tests** — every run of a Cloud Run job, ECS task, Azure Container Apps job or Kubernetes CronJob with its logs, to run now, stop or pause; and tests built without code: smoke, API regression, contract, load and protocol checks and chaos experiments, in a sandbox by default.
- **Bots and help center** — assistants with their own name, role, knowledge and project access, set up from a plain description if you like, that answer on your own site, Slack, WhatsApp and Google Meet (with meeting notes and action plans) in the language people write in; a chat for your pages with twelve themes, and an API with a typed [SDK](https://github.com/ChessWizard/wizmoni-sdk) to use the bots from your own software, with a place of its own in the console, one section per feature, where you try every version, set the chat up by hand or by describing it, and take finished files for React, Next.js, Vue.js, WordPress and many more; conversations kept as long and where you choose, in wizmoni or in a PostgreSQL or ClickHouse of your own, to search, export and delete; guided WhatsApp flows with buttons, lists, cards, forms, templates and requests to your own systems, built on a map or by describing them, tested with real messages on a phone, run on a schedule, and explained and improved by Claude; whole bots saved to a file and moved; and a multilingual public help center, on your own domain, that customer bots answer from.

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
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.20 /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0-beta.20 --owner-email you@example.com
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

Apache License 2.0 — see [LICENSE](LICENSE). The font and the security lists that come with wizmoni keep their own licences, named in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
