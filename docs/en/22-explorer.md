<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/22-explorer.md)
<!-- /nav -->

# Server Query Explorer

The Server Query Explorer asks a resource questions and shows the answers as tables, JSON or messages. It is entered from the resource (its **Query Explorer** tab), and what it offers depends on the resource's kind and on where it runs: a NATS server answers NATS questions, a Cloud Run service answers Cloud Run questions, a ClickHouse server on Docker answers both ClickHouse and Docker questions.

## What it can ask

| Resource | Questions |
|---|---|
| NATS | Server (`varz`), health (`healthz`), JetStream (`jsz`), accounts, connections (sortable), routes, leaf nodes; streams, one stream, its consumers, one consumer, its subjects; **messages** in a stream and one message in full |
| Redis | `INFO` by section, configuration, clients, slow log, latency, memory statistics; **keys** by pattern and type, one key's value |
| ClickHouse | **Read-only SQL**, running queries, slow or failed queries from the query log, merges, tables, columns, parts, mutations, disks, replicas, replication queue, clusters, errors, settings; one query in full |
| PostgreSQL | **Read-only SQL**, sessions and one session in full (its transaction, what blocks it, whom it blocks, its locks), lock waits, statements from `pg_stat_statements` and one statement in full, running vacuums, databases, tables, columns, indexes, wraparound, replication and slots, settings and one setting in full, roles |
| Web server / proxy | Server status, the servers behind it, routes and services, a check of its sites, its configuration files with secrets masked ([more](45-web.md#explorer)) |
| Web app | One page with its headers, its files, its security headers, the links it contains; and the questions of its platform ([more](45-web.md#explorer-1)) |
| ZITADEL | The **event store** and the history of one object, sign-in records, the audit trail, users, sessions, organizations, projects, applications, identity providers, administrators, keys and tokens, policies, projections, failed events ([more](46-zitadel.md#explorer)). The PostgreSQL behind it answers four of these questions as well |
| Endpoint, API with a health check | An HTTP probe: status, timing, size, headers, the certificate and the start of the body |
| Compute Engine | The VM as Google describes it: machine type, status, disks, network; metadata keys without their values |
| Cloud Run | The service or worker pool, its revisions and their traffic or instance split |
| Kubernetes | The workload, its pods, one pod, the events of the workload's objects |
| Docker | The containers, one container's inspect output, its processes |
| Memorystore | The instance as Google describes it: tier, version, memory, replicas, maintenance |
| Cloud SQL, everything on AWS and Azure | The definition as the cloud gives it: settings, network, image and limits. An ECS service also answers with its events: tasks started and stopped, failed placements and health checks |
| Everything in a cloud | **Who changed it** — changes to this resource from Cloud Audit Logs, CloudTrail or the Azure activity log: who, what, from which address and whether it worked. The clouds keep up to 90 days |

A question appears only when the resource can answer it: a NATS server without a client address offers what its monitoring port answers, a host question appears once the host is fully set, and a cluster offers its member kind's questions. Questions about one container or one pod offer the ones that run now as a list, so you do not have to know their names.

## Reading contents

Questions that can show what your data or your clients hold need the **operate** role: NATS messages, Redis keys, configuration, clients and slow log, ClickHouse SQL, running and logged queries, PostgreSQL SQL, sessions, lock waits and statements, ZITADEL people, keys and events, the configuration files of a web server, and who changed a resource in its cloud. Reading messages, keys and SQL results is also written to the audit log with its parameters. Everything else needs **view**. Each kind of question is also a permission of its own: with **Queries** switched off, a person sees the resources without any query, and **Stored data queries**, **Performance queries** and **Own SQL** can be closed one by one ([Roles and permissions](12-settings-security.md#roles-and-permissions)).

- **NATS messages** are read with JetStream's message get API, by sequence: no consumer is created, nothing is acknowledged and delivery to your services is untouched. Browse a stream newest first, filter by subject, page to older or newer messages, and open one to see its headers and its body as formatted JSON, text, or a hex dump for binary data (the first 256 KB). Another queue kind added later gets its own message questions in the same place.
- **ClickHouse SQL** runs only statements that read, and asks the server to refuse writes too (`readonly = 2`), with a 30-second limit, a row limit and a memory limit. The row limit reaches ClickHouse as its `limit` setting, so it works like a `LIMIT` at the end of the statement: `SELECT * … ORDER BY timestamp DESC` without a `LIMIT` sorts only what it returns and reads the wide columns of those rows alone, instead of sorting the whole table. A smaller `LIMIT` in the statement still wins. The memory limit is a quarter of the server's own memory limit (between 64 MiB and 4 GiB; 512 MiB when the server's limit cannot be read). A query that needs more stops with a memory error instead of pushing the whole server to its limit, where ClickHouse would start refusing other work such as inserts; the page then suggests how to narrow it. When the user's settings profile caps one of these settings lower (for example `max_memory_usage` at most 1 GB), wizmoni uses the server's cap instead, remembers it for that server and user until it restarts, and drops a setting the profile does not let it change.
- **Platform answers** mask environment values and cookies: the Explorer shows that a variable is set, not its value.

## Moving through answers

**Every row opens in full.** Click a row, or press Enter on it, and a window shows each of its columns without cutting anything: long text and SQL wrap, JSON is formatted, values over 2,000 characters fold until you ask for all of it, and each value has its own copy button. The row can also be copied as JSON or as tab-separated text, and ↑/↓ (or the buttons) move to the previous and next row without closing the window. In the table itself a long value shows a copy button when you hover its row, and selecting text with the mouse does not open the window. This works the same for every resource kind.

A row can also lead to the next question: a stream to its consumers, a consumer to its details, a subject to its messages, a message to its body, a Redis key to its value; a PostgreSQL session to everything about it (its transaction, what blocks it, whom it blocks, its locks), a blocked lock to the session holding it, a statement to all its `pg_stat_statements` figures, a database to its tables, a table to its columns and indexes, a setting to its range and default; a ClickHouse query (running or from the query log) to its full log entry with settings and profile events, and a merge, mutation or replica to the table's parts and columns. Every question with its parameters is a link (`…/explorer?q=nats.consumer&p.stream=ORDERS&p.consumer=billing`), so it can be shared, bookmarked, opened from a finding in Insights or by the assistant.

## On a cluster

Questions about the data are asked once, through any member that answers. Questions about a server are asked on one member you pick, or on all of them with the answers merged and a column naming the member.

## Nothing is kept

Answers are shown and dropped. Nothing the Explorer reads is stored in wizmoni's database; only the audit entry of a content read remains.

<!-- foot -->
← Previous: [Clusters](21-clusters.md) · [Documentation](README.md) · Next: [Logs Explorer](23-logs.md) →
<!-- /foot -->
