<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/01-overview.md)
<!-- /nav -->

# Overview

wizmoni is a self-hosted console for monitoring and operating the resources a system runs on: it collects their metrics, explains what it sees, acts on the measurements through rules and flows, and lets you ask Claude about the system, and act on the answer, whenever you want.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/monitoring-en-dark.gif"><img alt="Acme Store in wizmoni: the overview, the live map, a NATS server and a PostgreSQL database" src="../assets/monitoring-en.gif"></picture>

It is built around resources rather than one technology. Every resource has a kind, and every kind has a role: a **hub** that carries messages (a NATS server), a **service** (a worker, an API, a web app, a web server or proxy, or a ZITADEL, on Google Cloud, AWS, Azure, Kubernetes or Docker), a **store** (Redis, ClickHouse or PostgreSQL, your own or managed by a cloud), an **endpoint** (any HTTP or TCP address) or a **host** (a virtual machine in a cloud, or a customer's server that runs your product). A **cluster** groups servers of one kind — three NATS servers, Redis or ClickHouse replicas — into one resource, so what they hold together is counted once ([Clusters](21-clusters.md)); a **product group** keeps the different parts of one product together, such as ZITADEL with its database ([Product group settings](03-projects-resources.md#product-group-settings)). The map, the relations, the rules, the capacity model and Claude's context follow from the role, so they work the same for every kind, and supporting a new technology means adding a kind, not a new product (see [Working on wizmoni](14-development.md)). Resources live in cloud projects, data centres or both, reached through providers: [Google Cloud, AWS, Azure](48-clouds.md), Docker and Kubernetes. Where a resource runs is set on the resource itself, so a ClickHouse on Docker or a Redis on a virtual machine gets the logs, platform questions, revisions and backups its host can give, and nothing depends on NATS being there.

It answers five questions from the same screen:

- **What is happening now?** Each resource's live metrics (throughput, latency, error share, backlogs, memory, connections, instances) and history, and a moving map of how the resources feed and call one another. Dashboards put the metrics, findings, incidents, SLOs, checks and budgets you choose on one screen ([Dashboards, saved views and search](32-dashboards-views-search.md)).
- **What needs attention, and why?** Rules run after every collection and raise findings with evidence and concrete fixes; system analysis finds bottlenecks, single points of failure and what breaks first under more load; [Planning](29-planning.md) says when each limit is reached at today's growth and what a target such as 50 million messages a day needs; [Tests](37-tests.md) check behaviour with no-code scenarios and prove capacity and resilience with load tests and chaos experiments; [Costs](30-costs.md) shows where the money goes, alerts before a monthly budget is spent, says what 1,000 messages cost and lists idle disks, unused IPs, stopped VMs and oversized services; [Security](31-security.md) scans every resource for weak spots, finds attacks in the logs, and lists management ports open to the internet and the keys, certificates and tokens that are old or about to expire.
- **What should happen next?** Flows act on the measurements: scale or resize a service, notify, call a webhook or run a backup, on a schedule, a finding, an attack or an outside trigger, with dry run and cooldown. The same actions are a click away on each resource, behind a confirmation that names what changes.
- **What does the server say?** The [Server Query Explorer](22-explorer.md) asks a resource what its kind and its host can answer — NATS streams and messages, Redis keys, read-only ClickHouse and PostgreSQL SQL, PostgreSQL sessions and locks, the revisions, tasks and events of a cloud service, Kubernetes pods, Docker containers; every row opens in full — and the [Logs Explorer](23-logs.md) reads its logs from Cloud Logging, CloudWatch, Azure Monitor, Kubernetes, Docker, or ClickHouse and PostgreSQL themselves.
- **What does Claude make of it?** Ask Claude at any time, from a project conversation or from any finding, resource or analysis; every question carries the latest measurements, and Claude can read a resource's logs itself and answer with buttons that open the right logs or Explorer question. Its answers come as prioritised actions, marked where wizmoni can carry them out, so you can go from the answer to the action on the same screen. You can add pictures, PDFs and documents to a question, and get files, charts and diagrams back. Claude can also analyse new findings and review the project on its own.

## The pieces

| Piece | What it is |
|---|---|
| Project | One system you operate, for example *Payments*. Everything below belongs to a project. |
| Resource | Something wizmoni watches and can act on: a NATS server, a worker, an API, a web app, a web server, a ZITADEL, a Redis, a ClickHouse, a PostgreSQL, an endpoint, a machine, a cluster of servers or a product group. Each is collected on its own interval. |
| Relation | How resources depend on one another: what a service consumes from or publishes into, which store it uses, which endpoint it calls, or simply that one depends on another. Relations give joint metrics (utilisation, required instances, drain time) and the impact of a failure. |
| Finding | What a rule found: severity, evidence, how to fix it. Opens, escalates and resolves by itself. |
| Flow | Trigger → optional condition → action, with dry run and cooldown. Autoscaling is a flow. |
| Backup | A policy that backs up what a resource holds — NATS streams, a Redis snapshot, ClickHouse tables, PostgreSQL databases, a platform definition — or snapshots its disks, to a target. |
| Notification | The inbox of everything wizmoni tells you, optionally sent on to Slack, email and other channels. |
| Assistant | Claude, per project: conversations, analyses of findings and resources, reviews and saved playbooks, all grounded in live measurements. |

## How data moves

1. A collector reads the resource the way its kind defines: NATS monitoring endpoints; a worker's platform (a cloud service, Kubernetes, Docker) plus what NATS reports about its consumers; an API's platform, its request counts and latency from the cloud's metrics and its health check; Redis through `INFO` or the APIs of its cloud; ClickHouse through its system tables; PostgreSQL through its statistics views; or an endpoint's address. A cluster merges its members' latest readings: each stream from its leader, connections from every member, the servers' own chatter kept apart from client load.
2. Counters become rates and percentiles; consumers get arrival, processing, backlog growth, saturation and a drain estimate.
3. The result is flattened into a metric frame (one row per collection) and kept in memory for the live screens.
4. Rules evaluate the result and the recent frames; findings are opened, updated or resolved.
5. Findings feed notifications and flows; flows may scale, notify, call a webhook or run a backup.

## What wizmoni does not do

- It is not a time-series database for arbitrary metrics: it collects what each kind of resource defines and keeps that history in tiers: every collection, minute rollups and hourly rollups, all kept forever unless you set a limit. See [Where the data lives](16-data.md).
- It never copies message bodies, stream contents, keys, query results or log lines into its database. The Explorer and the Logs Explorer show them on screen only; reading contents is written to the audit log.
- It sends nothing anywhere you did not configure: no telemetry, no analytics.

## Screens

**Observe** — Overview · Dashboards · Resources (NATS, Redis, ClickHouse, PostgreSQL, worker, API, web app, web server, ZITADEL, endpoint, cluster and product group detail, each with its technology's logo, and per resource the Query Explorer, Logs, Revisions & traffic, Certificates, Backups and Security tabs where they apply) · Topology · Insights (findings, system analysis, Claude analyses and playbooks, rules) · Reliability (SLOs, synthetic checks, log counters, deploys) · Traces. **Respond** — Incidents (with on-call schedules, escalation policies, runbooks, silences and maintenance windows) · Notifications · Assistant. **Operate** — Delivery (pipelines, pull requests, repositories) · Environments (values, targets, stores and keys, approvals, deliveries) · Planning (forecast, what-if, dependencies) · Costs (overview, budgets, unit cost, savings, bills and prices; per resource a Costs tab) · Flows · Backups · On-prem (licence, servers, upgrades, [remote access](44-remote-access.md)). **Quality** — Tests (overview, scenarios, runs, load tests, chaos). **Govern** — Security (open ports, keys and certificates, project access) · Project settings (general, providers and connections, incidents, ingest, status page, Claude, danger zone) · Console settings (general and branding, [appearance](12-settings-security.md#themes), people and invitations, roles and permissions, security: single sign-on and audit log export, assistant, machines, data, email, my account).

**Everywhere** — search and commands with ⌘K or Ctrl K, and saved views in the top bar, with pinned ones in the sidebar ([Dashboards, saved views and search](32-dashboards-views-search.md)). **Outside the console** — each project's public status page at `/status/<address>`, and the on-call view for phones at `/oncall`, which installs as an app ([Status page and mobile on-call](33-status-page-oncall.md)).

Continue with [Install and run](02-install.md).

<!-- foot -->
[Documentation](README.md) · Next: [Install and run](02-install.md) →
<!-- /foot -->
