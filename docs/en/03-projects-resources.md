<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/03-projects-resources.md)
<!-- /nav -->

# Projects and resources

A project groups everything about one system; a resource is one thing in it that wizmoni watches.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/resources-en-dark.gif"><img alt="Adding a system, then the pages of an nginx server, a ZITADEL and a Next.js web app" src="../assets/resources-en.gif"></picture>

## Projects

Create a project from **Projects → New project** with a name, an optional description and where it runs: **cloud**, **on-premises** or **hybrid**. Its address is derived from the name. Where it runs decides which providers are suggested first, Google Cloud, AWS and Azure for cloud and Docker for on-premises; every provider stays available. An on-premises or hybrid project also gets the **On-prem** page, which manages the installation of your product at a customer: its licence, versions and upgrades ([On-premises customers](43-onprem.md)), and with the customer's permission their servers ([Remote access](44-remote-access.md)). The projects list shows each project's resources by kind, the providers they run on and their open findings.

**Project settings** has seven tabs:

- **General** — name, description and where it runs. A project with an installation cannot become a cloud project.
- **Providers and connections** — one card per provider (Google Cloud, AWS, Azure, Docker, Kubernetes) with what wizmoni does with it and its connections. A connection is one way in: a cloud account with a key or with the identity of the machine wizmoni runs on ([Google Cloud, AWS and Azure](48-clouds.md)); a Docker engine through its unix socket or its TLS port; a Kubernetes API server with a service-account token, or a cluster of a cloud account. Each can be tested without changing anything (a Google token, the engine's or the cluster's version). Workers and APIs on Docker or Kubernetes pick a connection instead of repeating its address and key, so ten services on one engine share one connection. **Rights it needs** on a cloud's card writes the policy or role for the work you choose, and **Find resources** lists what runs behind a connection so you can add it together.
- **Incidents** — how findings become incidents, what channels receive and the deploy grace; see [Incidents](26-incidents.md).
- **Ingest** — the tokens services and pipelines send traces and deploy reports with, and the trace settings; see [Traces](28-traces.md).
- **Status page** — the project's public status page; see [Status page and mobile on-call](33-status-page-oncall.md).
- **Claude** — the model and effort of each kind of work in this project; see [The Claude assistant](11-assistant.md).
- **Danger zone** — deleting the project with its resources, findings, flows, backups, SLOs, checks, traces, installation and licences, and history. Backup files already written are never deleted, and nothing stops at a customer.

## Resource kinds

wizmoni knows resources by the role they play, not by product, so the map and the relations work the same for every kind:

| Kind | Role | Collected from | Typical interval |
|---|---|---|---|
| NATS server | Hub: carries messages in channels (streams) | Its HTTP monitoring endpoint (`nats-server -m 8222`), optionally a client connection | 10 s |
| Worker | Service: consumes from and publishes into a hub, calls endpoints and other services | Its platform (Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes, Docker) when connected, and what NATS reports about the consumers it reads | 30 s (10 s for demos) |
| API | Service: answers requests, and may publish into and read from a hub and call endpoints and other services | Its platform; in a cloud also requests by status and latency from the cloud's own metrics; its own health check from wizmoni | 30 s |
| Endpoint | Endpoint: an HTTP or TCP address something depends on | A request from wizmoni: status, latency, body, certificate | 30 s |
| Redis | Store: holds data services use | Its INFO over a direct connection; for Memorystore, ElastiCache and Azure Redis also the instance and its metrics from the cloud | 10 s |
| ClickHouse | Store: holds data services write and query | Its system tables over the HTTP interface ([Watching ClickHouse](20-clickhouse.md)) | 30 s |
| PostgreSQL | Store: holds data services write and query | Its statistics views over a normal connection; for Cloud SQL, RDS, Aurora and Azure also the instance from the cloud ([Watching PostgreSQL](25-postgres.md)) | 30 s |
| Web server / proxy | Service: stands in front of others and passes requests on | Its status address, its access log, and the sites it serves ([Watching web servers and web apps](45-web.md)) | 30 s |
| Web app | Service: the pages visitors open; may call other services | Its pages from outside, their files and headers, and its platform ([Watching web servers and web apps](45-web.md#web-app)) | 60 s |
| ZITADEL | Service: the server users sign in with; others call it or depend on it | Its API and events, its process metrics, and where it runs ([Watching ZITADEL](46-zitadel.md)) | 60 s |
| Machine | Host: a virtual machine in a cloud, or a customer's server that runs your product | Its cloud, for a Compute Engine, EC2 or Azure machine; otherwise the agent on that server: processor, memory, disks and the product's containers ([Remote access](44-remote-access.md)) | 60 s |
| Cluster | Takes the role of its members: NATS servers, Redis or ClickHouse grouped into one | Its members' latest readings, merged ([Clusters](21-clusters.md)) | 10 s |
| Product group | The resources that make up one product, such as ZITADEL with its database and its proxy; each stays a resource of its own | Its members' latest readings ([Product group settings](#product-group-settings)) | 30 s |

Every resource has a name unique in the project, an interval, a **Collect** switch and an optional description. **Test connection** checks the settings as typed, with the stored secrets filled in, before saving; **Collect now** runs a collection immediately. A new kind of resource is added in code once and then appears everywhere: see [Working on wizmoni](14-development.md).

Each kind declares its traits in one place: its role, whether it can be grouped in a cluster, which relations it can start and accept, whether it has channels and readable messages, and its default interval. The forms, the relation editor, the map, the rules, the Explorer and the backups read those traits instead of naming kinds, so nothing assumes NATS is there: a project of APIs, a Redis and a ClickHouse works the same as one built around a queue.

### Recognising and changing a kind

When resources are added from a server, wizmoni works out what each container is: first from its image, then from its settings, its name and its ports. nginx becomes a proxy, a Next.js container a web app, a ZITADEL image a ZITADEL server. Containers that only prepare or check others, such as `migrate` or `healthcheck`, are listed as helpers and are not selected. What nothing says becomes a worker.

- The list shows why each kind was chosen, and you can change it before adding.
- If existing resources look like another kind, the **Resources** page says so. **Review kinds** proposes the right ones; change them together, or keep them as they are and the note goes away.
- Workers, APIs, web apps, proxies and ZITADEL can also be changed into one another in their settings. Relations, history and the connection to where they run stay, and open findings move to the matching rule of the new kind.

### NATS server settings

- **Monitoring URL** — required, for example `http://10.0.0.5:8222`. Under **Monitoring access** it can carry basic, bearer or header authentication and TLS, for a monitoring port behind a reverse proxy.
- **Client URL** — optional, for example `nats://10.0.0.5:4222` or `tls://nats.internal:4222`; needed to list subjects, peek at messages and back up streams.
- **Client authentication** — none, token, user and password, NKey seed, or a `.creds` file. **Client TLS** takes a private CA, a client certificate and key for mutual TLS, the expected server name, and a switch to skip verification on a test bench. The server name is what the certificate is checked against, on every client connection and in the certificate check, when the address is an internal host name the certificate does not list.
- **Account** — the JetStream account to read, `$G` when there are no accounts.
- **Dead-letter streams** — names that count as dead-letter streams in addition to names containing `dlq` or `dead`.
- **Runs on** — a virtual machine (Compute Engine, EC2 or Azure), a service (ECS or Container Apps), Docker, Kubernetes or other; the same field is on Redis, ClickHouse and PostgreSQL, where PostgreSQL can also be Cloud SQL, RDS or Azure Database for PostgreSQL. It decides what wizmoni reads beside the server's own protocol: on a virtual machine its state, its logs in the cloud and disk snapshots as backups; on ECS and Container Apps the tasks or replicas, their logs and versions; on Docker the container's state, processes and logs and its definition as a backup; on Kubernetes the pods, their logs and events, rollouts and the namespace's cert-manager certificates. With **Other** wizmoni reads only the server itself.

Secrets — passwords, tokens, seeds, `.creds` files and private keys — are stored encrypted and never shown again. Leave a secret field empty to keep the stored value; **Remove the stored secret** drops all of them.

### Worker settings

- **Platform** — none, or one of the services of Google Cloud, AWS and Azure, Kubernetes or Docker. See [Workers, APIs, endpoints and relations](05-workers-relations.md).
- **NATS connection name** — the name the worker's NATS connections use; `*` is a wildcard (`order-worker-*`). Matching connections are counted as instances when no platform reports them.
- **Concurrency per instance** and **messages per second per instance** — optional knowledge that improves capacity estimates.

### API settings

- **Platform** — none, Cloud Run service, ECS service, Lambda, Container App, App Service, Kubernetes or Docker, with the same fields as a worker. See [Workers, APIs, endpoints and relations](05-workers-relations.md).
- **Latency target** — the 95th percentile, in milliseconds, the API is judged by (2000 by default).
- **Error target** — the share of 5xx answers the API may have, in percent (1 by default).
- **Concurrent requests per instance** — off Cloud Run only, the most requests one instance serves at once, for the capacity reading; Cloud Run reports its own.
- **NATS connection name** — as for a worker, when no platform reports instances.
- **Health check** — optional: an `http://` or `https://` address wizmoni calls on every collection, with the method, expected status, body text, timeout, headers, authentication and TLS of an endpoint check.

### Web server, web app and ZITADEL settings

See [Watching web servers and web apps](45-web.md) and [Watching ZITADEL](46-zitadel.md#settings).

### Redis settings

- **Where it runs** — self-managed (any Redis, anywhere), Google Cloud Memorystore, Amazon ElastiCache or Azure Redis (Azure Managed Redis and Azure Cache for Redis). For a managed one give its name and a connection to its cloud; the address then comes from the instance, for Memorystore together with the server CA. Memorystore also needs the project and region, and the role *Memorystore Redis Viewer*.
- **Address** — `redis://host:port`, or `rediss://` for TLS. No user or password in the address.
- **ACL user and password** — stored encrypted; leave the user empty for the default user.
- **Timeout** and **TLS** — for a direct connection.

With a direct connection wizmoni reads INFO, PING and SLOWLOG: memory against `maxmemory` and the eviction policy, fragmentation, clients, commands per second with p50/p99 per command, hit ratio, evictions, expirations, rejected connections, persistence and replication. For a managed Redis without a direct connection the figures its cloud measures come from there, together with the instance's state, tier, size, version, maintenance window and node memory.

### ClickHouse settings

The HTTP address, a read-only user, the default database, TLS, the `remote_servers` cluster name and where it runs. See [Watching ClickHouse](20-clickhouse.md).

### Machine settings

A machine in a cloud is added like any other resource: choose Compute Engine, EC2 or Azure and give its name and connection, or let **Find resources** list your machines. Its cloud reports the state, processor and network without anything installed on it. Memory and disks need the cloud's own agent on the machine (CloudWatch agent, Ops Agent); Azure reports memory by itself, but not how full a disk is.

A customer's machine has no settings: it is added on the **Remote access** tab of the On-prem page, and its address exists only inside the connection its agent opened. The same goes for the other services of a customer's server: they are added there without an address or a password, and their other settings, such as thresholds and the interval, are changed here as usual.

### Cluster settings

The kind of its members, an optional quorum and a note; the members are picked on the cluster's page. See [Clusters](21-clusters.md).

### Product group settings

A group belongs to a **product**: ZITADEL, Keycloak or another one. Choose its members on the form, or start from **Create the group** on the page of a ZITADEL. For each member, say whether the product **needs** it: when a needed member is down, the product counts as down; when another one is down, it counts as degraded.

The group's page shows how many members are healthy, degraded or down, each member with its role (sign-in, database, proxy…) and state, and what is missing, such as a ZITADEL without its database. On the **Resources** page and the map its members stand inside one frame. One backup policy can save the whole group in one set ([Backups](09-backups.md)).

| Rule | Watches |
|---|---|
| `stack.member.down` | A member that is down; critical when the product needs it |
| `stack.role.missing` | A part the product has, but the group does not |
| `stack.empty` | A group without members |

A product group and a [cluster](21-clusters.md) are different things: a cluster joins servers of one kind that hold the same data, a group joins different parts of one product. A member may be a cluster.

### Endpoint settings

- **Address** — `https://api.example.com/health`, `http://10.0.0.7:8080/ready` or `tcp://db.internal:5432`.
- **Method**, **expected status** (`200-399`, `200,204`, `2xx`), **body contains**, **timeout** and the **slow** threshold.
- **Headers**, one `Name: value` per line, and **authentication**: basic, bearer or a named header.
- **TLS**: a private CA, a client certificate and key, the server name, or skipping verification. The certificate's remaining days are measured on every check.

## A resource's tabs

| Tab | Appears when | What it holds |
|---|---|---|
| Overview | Always | Live metrics, history, relations and findings, laid out for the kind |
| Query Explorer | The kind or where it runs can answer questions | The [Server Query Explorer](22-explorer.md) |
| Logs | It runs somewhere with logs (a cloud, Kubernetes, Docker), or it is a ClickHouse or a PostgreSQL | The [Logs Explorer](23-logs.md) |
| Revisions & traffic | It runs on Cloud Run, ECS, Lambda, Container Apps, App Service or Kubernetes | [Revisions and traffic](24-revisions-certificates.md) |
| Certificates | It has a TLS address | [Certificates](24-revisions-certificates.md#certificates) |
| Executions | It is a Cloud Run job, an ECS scheduled task, a Container Apps job or a Kubernetes CronJob | [Job executions](35-executions.md) |
| Backups | It can be backed up | Its policies and runs ([Backups](09-backups.md)) |
| Security | Always, except for a customer's machines | Its checks, attacks and scans ([Security](31-security.md)) |
| Costs | Always, except for endpoints and product groups | Its share of the [costs](30-costs.md) |
| Settings | Always | The form above |

A member of a cluster or a product group links to it from its tabs, and the group lists its members.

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
