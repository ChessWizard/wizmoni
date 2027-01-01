<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/20-clickhouse.md)
<!-- /nav -->

# Watching ClickHouse

A ClickHouse resource is read over its HTTP interface from the system tables. Every collection turns two readings into rates and leaves wizmoni's own queries out, so the numbers are your workload's.

## Settings

| Setting | Meaning |
|---|---|
| HTTP address | `http://host:8123`, or `https://host:8443` with TLS |
| User and password | A read-only user is enough: `GRANT SELECT ON system.*`, plus `SELECT` on the databases you want to explore. The password is stored encrypted. |
| Default database | Where the Explorer's SQL runs when a statement names no database |
| TLS | Trust for a private CA and, when the server checks clients, a client certificate |
| Cluster name | The `remote_servers` name when the server is part of a ClickHouse cluster; the Explorer's Clusters question then shows only that cluster's hosts |
| Where it runs | A virtual machine of Google Cloud, AWS or Azure, ECS, Container Apps, Kubernetes, Docker or not set: decides logs, platform questions, disk snapshots and definition backups ([what each gives](48-clouds.md#databases-caches-and-machines)) |

The Explorer's SQL console works with a user whose profile is already read-only: it then leaves out the settings such a user may not change.

## What the page shows

- **Load** — queries per second split into SELECT and INSERT, failed queries and the mean query time, rows and bytes inserted and read.
- **Now** — running queries with the longest one and the memory they hold; connections over TCP, HTTP and between servers.
- **Server** — version, uptime, time zone, CPU cores and use, memory against the server's limit, the operating system's free and the server's resident memory.
- **Background work** — merges and mutations running, pending mutations with the oldest, the merge pool in use, and the most parts in one partition against the levels where inserts slow down and are rejected.
- **Replication** — replicated tables, the largest delay and the queue, with a notice for read-only replicas and a lost Keeper session.
- **Disks and storage** — every disk's free space, stored rows and bytes, the largest tables with their engine and parts.
- **Distributed inserts** — files waiting to be sent and broken ones.
- **Errors** — errors since the server started, new ones per minute, failing mutations.

## Findings

ClickHouse has its own rules: server down or restarted, disk filling up and **disk running out at the current rate**, memory high, too many parts, inserts delayed or rejected, read-only replicas, replica delay and replication queue, Keeper session lost, mutations stuck, queries failing, long-running queries, connections near the limit, merges saturated, distributed sends piling up. Each finding opens the matching Explorer question (parts, merges, replicas, the failed queries) from Insights.

## Backups and logs

Two backup strategies fit ClickHouse: a portable **export** (schema plus one Native file per table, delivered to your targets) and the server's own **native backup** to a configured backup disk. See [Backups](09-backups.md). Without a known host, the [Logs Explorer](23-logs.md) reads the server's `system.text_log`.

<!-- foot -->
← Previous: [Building and publishing images](19-images.md) · [Documentation](README.md) · Next: [Clusters](21-clusters.md) →
<!-- /foot -->
