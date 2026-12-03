<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/03-projects-resources.md)
<!-- /nav -->

# Projects and resources

A project groups everything about one system; a resource is one thing in it that wizmoni watches.

## Projects

Create a project from **Projects → New project** with a name, an optional description and where it runs: **cloud**, **on-premises** or **hybrid**. Its address is derived from the name. Where it runs decides which providers are suggested first, Google Cloud for cloud and Docker for on-premises; every provider stays available. The projects list shows each project's resources by kind, the providers they run on and their open findings.

**Project settings** has three tabs:

- **General** — name, description and environment.
- **Providers and connections** — one card per provider (Google Cloud, Docker, Kubernetes; AWS and Azure are listed as planned) with what wizmoni does with it and its connections. A connection is one way in: a Google Cloud key file, application default credentials or the metadata server; a Docker engine through its unix socket or its TLS port; a Kubernetes API server with a service-account token. Each can be tested without changing anything (a Google token, the engine's or the cluster's version). Workers and APIs on Docker or Kubernetes pick a connection instead of repeating its address and key, so ten services on one engine share one connection.
- **Danger zone** — deleting the project with its resources, findings, flows, backups and history. Backup files already written are never deleted.

## Resource kinds

wizmoni knows resources by the role they play, not by product, so the map and the relations work the same for every kind:

| Kind | Role | Collected from | Typical interval |
|---|---|---|---|
| NATS server | Hub: carries messages in channels (streams) | Its HTTP monitoring endpoint (`nats-server -m 8222`), optionally a client connection | 10 s |
| Worker | Service: consumes from and publishes into a hub, calls endpoints and other services | Its platform (Cloud Run, Kubernetes, Docker) when connected, and what NATS reports about the consumers it reads | 30 s (10 s for demos) |
| API | Service: answers requests, and may publish into and read from a hub and call endpoints and other services | Its platform; on Cloud Run also requests by status, latency percentiles and concurrency from Cloud Monitoring; its own health check from wizmoni | 30 s |
| Endpoint | Endpoint: an HTTP or TCP address something depends on | A request from wizmoni: status, latency, body, certificate | 30 s |
| Redis | Store: holds data services use | Its INFO over a direct connection; for Memorystore also the instance from the Redis admin API and its Cloud Monitoring metrics | 10 s |

Every resource has a name unique in the project, an interval, a **Collect** switch and an optional description. **Test connection** checks the settings as typed, with the stored secrets filled in, before saving; **Collect now** runs a collection immediately. A new kind of resource is added in code once and then appears everywhere: see [Working on wizmoni](14-development.md).

### NATS server settings

- **Monitoring URL** — required, for example `http://10.0.0.5:8222`. Under **Monitoring access** it can carry basic, bearer or header authentication and TLS, for a monitoring port behind a reverse proxy.
- **Client URL** — optional, for example `nats://10.0.0.5:4222` or `tls://nats.internal:4222`; needed to list subjects, peek at messages and back up streams.
- **Client authentication** — none, token, user and password, NKey seed, or a `.creds` file. **Client TLS** takes a private CA, a client certificate and key for mutual TLS, the expected server name, and a switch to skip verification on a test bench.
- **Account** — the JetStream account to read, `$G` when there are no accounts.
- **Dead-letter streams** — names that count as dead-letter streams in addition to names containing `dlq` or `dead`.
- **Runs on** — informational, and for Compute Engine also the project, zone and disks that disk snapshot backups use.

Secrets — passwords, tokens, seeds, `.creds` files and private keys — are stored encrypted and never shown again. Leave a secret field empty to keep the stored value; **Remove the stored secret** drops all of them.

### Worker settings

- **Platform** — none, Cloud Run service, Cloud Run worker pool, Kubernetes or Docker. See [Workers, APIs, endpoints and relations](05-workers-relations.md).
- **NATS connection name** — the name the worker's NATS connections use; `*` is a wildcard (`order-worker-*`). Matching connections are counted as instances when no platform reports them.
- **Concurrency per instance** and **messages per second per instance** — optional knowledge that improves capacity estimates.

### API settings

- **Platform** — none, Cloud Run service, Kubernetes or Docker, with the same fields as a worker. See [Workers, APIs, endpoints and relations](05-workers-relations.md).
- **Latency target** — the 95th percentile, in milliseconds, the API is judged by (2000 by default).
- **Error target** — the share of 5xx answers the API may have, in percent (1 by default).
- **Concurrent requests per instance** — off Cloud Run only, the most requests one instance serves at once, for the capacity reading; Cloud Run reports its own.
- **NATS connection name** — as for a worker, when no platform reports instances.
- **Health check** — optional: an `http://` or `https://` address wizmoni calls on every collection, with the method, expected status, body text, timeout, headers, authentication and TLS of an endpoint check.

A worker can be switched to an API, and an API back to a worker, on its settings; relations, history and the platform connection stay.

### Redis settings

- **Where it runs** — self-managed (any Redis, anywhere) or Google Cloud Memorystore. For Memorystore give the project, region and instance with a Google Cloud connection that has the *Memorystore Redis Viewer* role; the address and the server CA then come from the instance.
- **Address** — `redis://host:port`, or `rediss://` for TLS. No user or password in the address.
- **ACL user and password** — stored encrypted; leave the user empty for the default user.
- **Timeout** and **TLS** — for a direct connection.

With a direct connection wizmoni reads INFO, PING and SLOWLOG: memory against `maxmemory` and the eviction policy, fragmentation, clients, commands per second with p50/p99 per command, hit ratio, evictions, expirations, rejected connections, persistence and replication. For Memorystore without a direct connection the same figures come from Cloud Monitoring, together with the instance's state, tier, size, version, maintenance window and node memory.

### Endpoint settings

- **Address** — `https://api.example.com/health`, `http://10.0.0.7:8080/ready` or `tcp://db.internal:5432`.
- **Method**, **expected status** (`200-399`, `200,204`, `2xx`), **body contains**, **timeout** and the **slow** threshold.
- **Headers**, one `Name: value` per line, and **authentication**: basic, bearer or a named header.
- **TLS**: a private CA, a client certificate and key, the server name, or skipping verification. The certificate's remaining days are measured on every check.

## The overview

The project overview describes the whole system in terms that hold for every kind of resource, so it reads the same whether the project is a queue with workers, a set of APIs, or both. It refreshes every few seconds.

| Tile | What it counts |
|---|---|
| **Incoming work** | Work per second entering the system from outside: requests to services nothing else calls, messages into queues that no watched service writes, and the output of services nothing feeds. A message an API publishes after a request is the same work as the request, so it is counted once, where it enters; dead-letter queues are not incoming work. |
| **Processed work** | Work per second the services finish: the messages they acknowledge and the requests they answer. |
| **Waiting work** | Work waiting in queues now: not yet delivered, or delivered and not yet acknowledged. |

All three come from the [system model](07-capacity.md): each kind's adapter says what its resources take in, finish and hold, and the relations say where work enters. A kind added later counts in the same tiles without changes to the screen. A tile shows `—` while nothing in the project measures it, for example waiting work in a project without queues.

Beside the topology, the health panel's gauge shows the measured dimension closest to its limit across every resource (a stream's or a server's storage, a cache's memory, a CPU, client connections) and names it; the panel also lists open findings, how many resources are up, and the running instances, request rates and store operations where the project has them. The table at the bottom lists every resource with its status, its own throughput and the work waiting on it.

<!-- foot -->
← Previous: [Install and run](02-install.md) · [Documentation](README.md) · Next: [Watching NATS](04-nats.md) →
<!-- /foot -->
