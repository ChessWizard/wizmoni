# Changelog

What each release brings, newest first. The image for every version is on Docker Hub as [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni); upgrade with `sh install.sh --version <version>` ([Running on a server](docs/en/15-docker.md#upgrades)).

[Türkçe](CHANGELOG.tr.md)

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
