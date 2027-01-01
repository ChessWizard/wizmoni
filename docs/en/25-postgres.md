<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/25-postgres.md)
<!-- /nav -->

# Watching PostgreSQL

A PostgreSQL resource is read with its statistics views (`pg_stat_database`, `pg_stat_activity`, `pg_stat_replication`, `pg_replication_slots`, `pg_stat_wal`, `pg_stat_checkpointer` or `pg_stat_bgwriter`). Every collection turns two readings into rates and leaves out the transactions wizmoni itself runs to read them, so the numbers are your workload's.

## Settings

| Setting | Meaning |
|---|---|
| Host, port | The server's name or address and port (5432). No scheme. |
| User, password | A role with `pg_monitor` sees every session and statistic without being a superuser: `CREATE ROLE wizmoni LOGIN PASSWORD '…'; GRANT pg_monitor TO wizmoni;` |
| Database | The database wizmoni connects to. Server-wide figures (transactions, connections, replication, wraparound) cover every database; table figures cover this one. |
| SSL mode | `disable`, `prefer` (TLS when the server offers it), `require` (TLS, certificate not checked) or `verify-full` (TLS and a certificate verified against the CA in the TLS section). |
| Runs on | A machine or container (Compute Engine, EC2, an Azure virtual machine, ECS, Container Apps, Docker, Kubernetes), a managed database (Cloud SQL, Amazon RDS or Aurora, Azure Database for PostgreSQL) or other. It decides where logs, platform questions and snapshots come from. |

**Test connection** reports the version, the role (primary or standby), whether the connection uses TLS, and whether the user has `pg_monitor`.

PostgreSQL 10 and newer are read. `pg_stat_statements`, when it is installed, adds the costliest statements; without it the screen says how to add it.

## The screen

| Part | What it shows |
|---|---|
| Transactions | Commits and rollbacks per second, the share rolled back, rows read and written per second. |
| Cache hit ratio | Blocks found in shared buffers against blocks read from disk. Below 99% on a busy server the working set no longer fits. |
| Connections | Client sessions against `max_connections` minus the reserved slots, split into active, idle and idle in transaction. |
| Wraparound | The oldest unfrozen transaction ID against the 2³¹ limit, the age at which PostgreSQL stops accepting writes. |
| Longest query, idle in transaction, lock waits | The sessions that hold locks and keep VACUUM from cleaning rows. |
| Replication | On a primary each standby's state and lag in bytes and seconds, and every replication slot with the WAL it holds; on a standby the WAL receiver and how far replay is behind. |
| Largest tables, databases, statements | Read every five minutes: sizes, dead-row share, last autovacuum, XID age per database, and the statements with the most total time. |

The history charts keep transactions, rows, cache hit, connections, durations, WAL and temp bytes, and replication lag.

## PostgreSQL run by a cloud

Cloud SQL, Amazon RDS and Aurora, and Azure Database for PostgreSQL run the server for you. Choose the service under **Runs on** with the connection of that cloud, and the page gets a **Managed service** panel:

- state, size and version, storage and whether it grows by itself, a standby in another zone, read replicas;
- automatic backups, how long they are kept and how far back the database can be restored;
- the maintenance window and what the cloud has planned;
- public address, whether any address may connect, TLS, encryption and protection from deletion.

Processor, memory and storage are the cloud's own measurements. The panel needs only the cloud connection: when wizmoni cannot reach the database itself, because it has a private address or the password is wrong, the page still shows what the cloud says, with the reason why the rest is missing.

Snapshots of the managed service are a [backup strategy](09-backups.md) of their own, and logs come from the service ([Logs Explorer](23-logs.md)).

## Findings

| Rule | Watches | Default |
|---|---|---|
| `postgres.down` | The connection or the reading query failing | — |
| `postgres.restarted` | Uptime went down between two readings | — |
| `postgres.connections.high` | Sessions against usable connections | warn 80%, critical 95%, 3 collections |
| `postgres.queries.long` | The longest running statement | 5 min, 2 collections |
| `postgres.transactions.idle` | The oldest session idle in a transaction | warn 5 min, critical 1 h |
| `postgres.locks.waiting` | Sessions waiting on locks | 3 sessions, 3 collections |
| `postgres.deadlocks` | Deadlocks since the last collection | any |
| `postgres.cache.low` | Cache hit while blocks are read from disk | warn below 95%, critical below 90%, 6 collections |
| `postgres.wraparound` | Transaction ID age against the limit | warn 25%, critical 50% |
| `postgres.replication.lag` | Standby lag in seconds or bytes | warn 60 s or 1 GB, critical 10 min |
| `postgres.replication.broken` | A standby or WAL receiver that is not streaming | — |
| `postgres.slots.retaining` | An inactive or lost slot holding WAL | warn 5 GB, critical 20 GB or lost |
| `postgres.rollbacks.high` | Share of transactions rolled back | 10% at 1 tx/s or more |
| `postgres.temp.high` | Temp files written per second | 20 MB/s |
| `postgres.tables.bloat` | Dead rows in a large table | 20% and 100,000 rows |
| `postgres.managed.backups_off` | A managed database without automatic backups | — |
| `postgres.managed.open_to_all` | A managed database that lets every address in | critical |
| `postgres.managed.maintenance` | Work the cloud has planned on the database | notice 7 days, warn 1 day |
| `postgres.host_disk.high` | The storage of the managed database or of its machine | warn 80%, critical 92%, 3 collections |
| `postgres.not_ready`, `postgres.restarts`, `postgres.host_memory.high` | Trouble, restarts and memory of the container, pod or machine it runs in | [Rules](06-findings-rules.md#rules) |

Each finding links to the Explorer question that shows its subject, and notifications follow the project's channels like every other rule ([Findings and rules](06-findings-rules.md), [Notifications](10-notifications.md)).

## Explorer

The [Server Query Explorer](22-explorer.md) asks a PostgreSQL resource: **SQL query**, **Sessions**, **Lock waits**, **Statements**, **Running vacuums**, **Databases**, **Tables** (leading to **Columns** and **Indexes**), **Wraparound**, **Replication**, **Settings** and **Roles**. Every row opens in full with each value copyable, and leads further: a session to **Session** (its transaction, what blocks it, whom it blocks and every lock it holds or waits for), a lock wait to the session holding the lock, a statement to **Statement** (every `pg_stat_statements` figure), a database to its tables, an index to its table's columns, and a setting to **Setting** (unit, allowed range or values, default, pending restart).

The SQL console runs one statement that reads (`SELECT`, `WITH`, `VALUES`, `TABLE`, `SHOW`, `EXPLAIN`) inside `BEGIN TRANSACTION READ ONLY` with a 30-second `statement_timeout`, a 5-second `lock_timeout` and a row limit read through a cursor, then rolls back. Statements that write, lock rows, change settings, read server files, end sessions or sleep are refused before they reach the server. Every run is written to the audit log. A different database can be named per question.

## Logs

When `logging_collector` is on, the [Logs Explorer](23-logs.md) reads the server's own log files (`jsonlog` when it is enabled, otherwise `stderr`) through `pg_current_logfile()`, `pg_ls_logdir()` and `pg_read_file()`, newest first, up to 8 MB per search; it joins `DETAIL`, `HINT` and `STATEMENT` lines to their message. Reading files needs a superuser or `GRANT pg_read_server_files TO wizmoni` plus `GRANT EXECUTE ON FUNCTION pg_read_file(text, bigint, bigint) TO wizmoni`. When the collector is off, logs come from where the server runs (Docker, Kubernetes, Cloud Logging, the log files of RDS or a Log Analytics workspace).

## Backups

The **PostgreSQL dump** strategy runs `pg_dump --format=custom` for each chosen database: one compressed file per database, read from one consistent snapshot without stopping writes. It can take every database the user may connect to, and roles and tablespaces with `pg_dumpall --globals-only --no-role-passwords`. Files are packaged, encrypted when the target says so, and delivered like every other file strategy ([Backups](09-backups.md)); each file carries its `pg_restore` command.

`pg_dump` must be at least the server's major version. The image ships the PostgreSQL 17 client; set `PG_DUMP_BIN` and `PG_DUMPALL_BIN` to a newer client for newer servers. The dry run shows both versions, the sizes on disk and any database the user may not connect to.

<!-- foot -->
← Previous: [Revisions, traffic and certificates](24-revisions-certificates.md) · [Documentation](README.md) · Next: [Incidents](26-incidents.md) →
<!-- /foot -->
