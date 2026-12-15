# Changelog

What each release brings, newest first. The image for every version is on Docker Hub as [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni); upgrade with `sh install.sh --version <version>` ([Running on a server](docs/en/15-docker.md#upgrades)).

[Türkçe](CHANGELOG.tr.md)

## 0.1.0-beta.5

### New

- **Query widgets** — put the answer of any Query Explorer question on a dashboard, read-only SQL on PostgreSQL and ClickHouse included, as a table, a number, or a line, bar or pie chart. The SQL editor suggests databases, tables and columns; columns can be reordered, renamed and hidden; long values open in full; `{{from}}` and `{{to}}` follow the board's time range; Claude can design boards with them ([Dashboards](docs/en/32-dashboards-views-search.md#query-widgets)).
- **Sharing a dashboard** — a read-only link inside the company, for listed office or VPN addresses, or public, with an expiry, a new-link button and an optional custom domain ([Sharing a board](docs/en/32-dashboards-views-search.md#sharing-a-board)).
- **Reports** — download a dashboard as PDF, Excel or CSV, send it to a Slack channel with download links, schedule it daily, on weekdays, weekly or monthly, and see the history of sent reports ([Reports](docs/en/32-dashboards-views-search.md#reports)).
- **Report periods** — a report can cover any dates up to 366 days, with Today, Yesterday, This week, Last week, This month and Last month in one click; the export address takes `startDate` and `endDate` ([Report period](docs/en/32-dashboards-views-search.md#report-period)).

### Improved

- **Pull request impact analysis** — a tabbed window that is easier to read, and the analysis no longer fails when Claude's answer runs out of room or comes back malformed: it tries again, up to three times, with a lower effort or a shorter input.
- **Installer** — `--url` written with the scheme twice (`https://https://…`) or without one is refused with an example, and `--domain` takes a host name only; a `WIZMONI_URL` with a doubled scheme is also corrected in links.

### Fixed

- Incident notifications in the in-app inbox showed `{number}` and `{title}` instead of the incident's number and title; older notifications show them too now.

### Upgrade notes

- Two database migrations run by themselves on start; take a backup first.

## 0.1.0-beta.4

### New

- **Incidents and on-call** — related findings become one incident with an owner, a timeline, runbooks and a postmortem; on-call schedules, escalation policies, silences and maintenance windows.
- **More notification channels** — webhooks, PagerDuty, Opsgenie and email beside Slack.
- **Reliability** — SLOs with error budgets and burn-rate alerts, synthetic checks, log counters and a deploy timeline on the charts.
- **Traces** — OpenTelemetry over OTLP/HTTP, per-service request, error and latency series, and a waterfall for each trace.
- **Planning** — forecasts, what-if load targets, load tests and chaos runs, each from measured figures.
- **Costs** — daily, weekly and monthly cost per resource, budgets, cost per 1,000 messages and unused spend, from the Google Cloud bill or prices you enter.
- **Security** — open management ports, the age and expiry of keys, certificates and tokens, project roles, single sign-on (Google Workspace, OpenID Connect) and audit log export.
- **Dashboards, saved views and search** — boards of your own, pages saved with their filters, and ⌘K search with commands.
- **Status page and mobile on-call** — a public status page with themes, layouts and a custom domain; an installable `/oncall` view for the phone.
- **Delivery** — GitHub pipelines with live job logs, deploys and approvals from wizmoni, tag deploys, a 30-minute regression watch after every deploy, and pull requests with reviews, merges, history and a Claude impact analysis.
- **Claude in CI/CD** — Claude explains a failed run from its logs and proposes a fix; a workflow studio writes and checks workflow files and saves them as a pull request; a conflict resolver merges conflicting pull requests step by step, with Claude's suggestions on request.
- **Claude per process** — each project picks the Claude model and effort for every process (chat, analyses, delivery and more).
- **Job executions** — Cloud Run jobs and Kubernetes CronJobs get an Executions tab: runs, tasks, logs, run now, stop and pause.

### Improved

- **Loading** — tab switches, sidebar moves and every page show a skeleton the moment you click, with a thin progress bar, instead of freezing on the old page.
- **Password fields** — every password and secret field has an eye button to show or hide its value.

### Upgrade notes

- Fourteen database migrations run by themselves on start; take a backup first.
- Delivery needs a GitHub token: fine-grained with Contents, Workflows, Actions and Pull requests (read and write) plus Metadata, or classic with `repo` and `workflow` ([Delivery](docs/en/34-delivery.md)).
- Real spend in Costs needs the Cloud Billing detailed export in BigQuery ([Costs](docs/en/30-costs.md)).

## 0.1.0-beta.3

### New

- **PostgreSQL resources** — transactions, cache hit, connections, locks, wraparound, replication and slots, the heaviest tables and statements; 15 rules; a test that reports version, role, TLS and `pg_monitor`.
- **ClickHouse resources** — queries, inserts, parts, merges, replication, disks and memory, with their own rules.
- **Clusters** — NATS, Redis or ClickHouse servers grouped into one resource: quorum, leader, split brain and replica rules, load counted once.
- **Server Query Explorer** — ask each resource what its kind and host can answer, read-only SQL for ClickHouse and PostgreSQL included.
- **Row detail in the Explorer** — every row opens in full, each value copies, and a row leads to its own detail (a session, a statement, a query, a setting).
- **Logs Explorer** — Cloud Logging, Kubernetes, Docker, ClickHouse and PostgreSQL logs with one query language, merged across cluster members.
- **Revisions & traffic** — a service's deployed revisions and their traffic split, with checked changes from the same screen.
- **Certificates** — every TLS address of a resource with its expiry, chain and strength, and rules for them.
- **Backups for every data store** — Redis RDB copies, Memorystore exports, ClickHouse exports and native backups, PostgreSQL dumps and platform definitions, beside NATS streams and disk snapshots.
- **Forecasts** — when NATS storage and Redis memory run out at the current rate.
- **A map you arrange** — move cards on the topology map; positions are kept per project.

### Improved

- **Backup policies** — the resource list shows every resource that has something to back up, grouped by kind; the hints follow the chosen strategy.
- **Resource cards and the overview** — ClickHouse, PostgreSQL and cluster cards show their own figures.
- **The assistant** — knows ClickHouse, PostgreSQL and clusters, and links to the Explorer and Logs questions it can answer.
- **The image** — carries the PostgreSQL 17 client (`pg_dump`, `pg_dumpall`).

### Upgrade notes

- One database migration runs by itself on start.
- Optional: `PG_DUMP_BIN` and `PG_DUMPALL_BIN` point to a newer PostgreSQL client for servers newer than 17.

## 0.1.0-beta.2

### New

- **Serving under a path** — `WIZMONI_BASE_PATH` (installer: `--base-path`, `--bind`, `--url`) runs the console at a path such as `/wizmoni` behind an nginx shared with other applications, set at start without a rebuild.

### Improved

- **Installation guides** — step by step on Debian or Ubuntu, Windows and macOS from Docker Hub.

## 0.1.0-beta.1

### New

- **First public image** — `linux/amd64` and `linux/arm64`, its own PostgreSQL inside, and installers for Linux, macOS and Windows.
- **Resources** — NATS servers, workers and APIs on Cloud Run, Kubernetes or Docker, Redis (self-managed or Memorystore) and HTTP/TCP endpoints.
- **Findings, system analysis and capacity** — rules with evidence and fixes, flow balance, blast radius and load scenarios.
- **Flows, backups and notifications** — actions from the metrics, NATS stream backups and disk snapshots, an inbox and Slack.
- **Claude** — ask about the system through the Anthropic API or Claude Code, with the latest measurements.
