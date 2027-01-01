<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/06-findings-rules.md)
<!-- /nav -->

# Findings and rules

Rules run after every collection. What they find becomes a finding with evidence and a fix.

## A finding's life

1. A rule reports a hit for a subject — the server, a stream, a consumer, a relation.
2. The hit is a **candidate** until it is confirmed (see [Confirmation](#confirmation)). A candidate is not stored, not announced and cannot open an incident; a hit seen once that does not come back leaves nothing behind.
3. Once confirmed, the hit's fingerprint (resource, rule, subject) opens a finding or updates the open one: its severity, parameters, evidence, occurrences and last-seen time. A higher severity **escalates** it once the higher severity is itself confirmed.
4. Three clean collections in a row, and no hit for the rule's confirmation window, **resolve** it. A resolved finding that comes back reopens the same finding and counts the return (**came back N×**); coming back within 30 minutes of clearing by itself is quiet unless it is worse than before, any other return is announced again.
5. Anyone with the developer role can **acknowledge**, **resolve**, **archive** or **reopen** a finding (see [Resolve, archive, reopen](#resolve-archive-reopen)). Nothing is ever deleted.

Opening and escalating notify the inbox and matching channels once per severity, and an announced finding notifies again when it resolves; informational findings stay quiet. A finding at or above the project's incident threshold is announced through the [incident](26-incidents.md) it joins; its page shows that incident, why it is quiet when it is held (silenced, maintenance window or deploy grace), the runbooks that match it and **Silence**. Each finding shows its category, first and last seen, occurrences, the evidence and numbered fixes, and can be sent to Claude for an analysis, which is kept as the playbook for that rule on that resource. Active findings are listed by severity and then by when they opened, resolved ones by when they resolved, thirty at a time. While a finding stays open and unchanged, its numbers and last seen are written at most every 30 seconds; a change in severity is written at once.

**Ask Claude** on a finding (developers and above) asks Claude about that finding where it is shown, with its evidence, its resource and the project's current state. The answer opens under the finding's buttons and fills in while Claude writes; a saved playbook that answers the finding in the chosen language answers at once, without a Claude call, and a question someone else already started is joined rather than asked twice. The answer stays with the finding as a thread: **Ask a follow-up question** continues it, **Ask again** starts a fresh analysis with the latest data, and **Open in Analyses** shows the same thread on **Insights → Analyses** (see [Asking Claude about a finding](11-assistant.md#asking-claude-about-a-finding)).

Under **Investigate** each finding opens what explains it:

- **Logs at that time** — the resource's logs from 10 minutes before the finding was first seen to 5 minutes after it was last seen (or resolved): warnings and errors for a warning or critical finding, everything for an informational one. A cluster finding about one member opens that member's logs.
- **Open in Explorer** — the [Explorer](22-explorer.md) question that shows the finding's subject, with its parameters filled in: the stream or consumer, the failing or long ClickHouse queries, the parts or replicas, the pods, the revisions. It is offered only when the resource can answer that question.
- **Certificates**, **Revisions**, **Backups** or the **cluster** page for findings that are fixed there.

The list opens with the active findings counted by severity and by category.

### Confirmation

Every rule has a confirmation window in readings (**Readings**) and minutes (**Minutes**), shown and editable under **Confirm before opening** on the Rules tab. A steady condition must be seen that many readings in a row and for that long; a repeating one (restarts, rejected inserts, out-of-memory errors) must be seen that many times within the minutes. The defaults follow the rule's family:

| Family | Rules | Default |
|---|---|---|
| Steady state | down, not ready, leaderless, read-only replica, broken replication | 3 readings over 1 minute |
| Monitoring gap | "wizmoni cannot read …", platform reads, unreadable members and endpoints | 3 readings over 5 minutes |
| Repeating events | restarts, out-of-memory, rejected commands or inserts | 2 times within 30 minutes |
| Intermittent latency | slow health check, slow endpoint | 3 times within 10 minutes |
| Everything else | thresholds that already look at a window or a trend | the first reading |

Related rules share one candidate, so a server that first times out and then refuses connections is still confirmed after three bad readings. A single slow sample, a deploy that warms up within the window, or a restart that recovers before it ends raises nothing. Where a second signal exists, the rule needs it as well:

- **API down** needs the health check to fail on the API's side (refused, no answer, a server error) for its consecutive checks *and* no successful traffic in the same readings. A health check that times out while the API keeps answering in between is **Health check is slow** (a latency warning); a failure on wizmoni's side, or a health check that fails while the API is serving, is **Health check failing** (a monitoring finding).
- **Server down** (`nats.down`, `redis.down`, `clickhouse.down`, `postgres.down`) needs a failure on the server's side: connection refused, no answer, a server error or a failing `/healthz`. A failure on wizmoni's side — the name does not resolve, the network or TLS fails, the login is refused — opens **wizmoni cannot read …** instead, with the error that wizmoni got.
- **Cluster member down** needs the member to be unreadable for its window *and* the other members to stop seeing it as a peer, or the member to refuse connections itself. Otherwise it is **wizmoni cannot read a cluster member**. **Quorum lost** counts only members confirmed down.
- When at least three resources fail with network errors at the same moment and they are at least half of what wizmoni read in the last two minutes, the problem is most likely wizmoni's own network or DNS: every such failure becomes an informational "cannot read" finding that names how many resources failed, and none of them reads as an outage.

- A resource on a customer's server ([remote access](44-remote-access.md)) counts as unknown, not as down, while that server is not connected or the customer does not allow reading it. It opens none of these findings; the project gets one notification after 15 minutes.

Monitoring findings (category **Monitoring**) say that wizmoni lost sight of something, not that it broke. They are announced like other findings when they are warnings, but they never open an incident.

### Resolve, archive, reopen

- **Resolve** closes a finding now, with an optional note. It sends the same resolved notice as a finding that clears by itself, says who resolved it, and moves it to **Resolved**. If the condition comes back, the finding reopens, counts the return and is announced again.
- **Archive** hides a finding from the open list while its condition continues, either **until it gets worse** than it is now or for **1 hour**, **24 hours** or **7 days**. An archived finding keeps counting occurrences silently. A worse severity, confirmed like any escalation, brings it back and announces it; when the time runs out it comes back if it was seen in the last 10 minutes and resolves quietly if not.
- **Reopen** puts a resolved or archived finding back on the open list; **Unarchive** does the same for an archived one.

The list has **Open**, **Resolved** and **Archived** tabs. Tick findings, or **Select all on this page**, to acknowledge, resolve, archive or reopen them together.

**Forecasts.** The `*.forecast` rules fit a straight line to a measurement's recent history and say when it reaches its limit at the current rate. They stay quiet unless the readings cover at least 30 minutes, the line explains the readings well (fit 0.6 or better) and the limit is within the warning horizon, so a single burst does not raise one. The finding names the rate, the hours left and the window it was read from.

**Clusters.** Stream and consumer rules run once on a [cluster](21-clusters.md), on what it reads from each leader; its members keep the rules about the server itself (down, CPU, storage, restarts, version, TLS). Cluster-wide rules — members down, quorum, leaders, replicas, versions, load — run on the cluster.

## Rules

| Rule | Checks | Defaults |
|---|---|---|
| `nats.down` | The server refusing connections, not answering, or `/healthz` failing, confirmed | 3 readings, 1 min |
| `nats.unreadable` | wizmoni failing to read the server for a reason on its own side (name, network, TLS, credentials) | monitoring; 3 readings, 5 min |
| `nats.jetstream.off` | JetStream not enabled | — |
| `nats.storage.usage` | Used JetStream storage against `max_storage` | warn 70%, critical 85% |
| `nats.storage.projection` | Projected stream sizes against `max_storage` | warn at 0.8, critical at 1.0 |
| `nats.storage.forecast` | When JetStream storage reaches `max_storage` at the rate of the recent collections | warn 24 h ahead, critical 6 h; 120 collections over at least 30 min, fit 0.6 |
| `nats.store.volatile` | `store_dir` under `/tmp` | — |
| `nats.slow_consumers` | Rise of the slow consumer counter | over 30 collections |
| `nats.version.min` | Server version below a minimum | 2.11.0 |
| `nats.monitor.public` | Monitoring endpoint on a public address | — |
| `nats.client.plaintext` | Public server without TLS | — |
| `stream.no_byte_limit` | Stream without `max_bytes` or `max_msgs` | warn when its projection is 25% of storage |
| `stream.dlq.activity` | Messages in a dead-letter stream | — |
| `consumer.saturated` | Awaiting acknowledgement near `max_ack_pending` | 90% for 2 collections |
| `consumer.backlog.growing` | Backlog growing over recent collections | 4 of 6, at least 100; critical at 10,000 |
| `consumer.unbound` | Push consumer with a backlog and no subscriber | — |
| `consumer.redelivery` | Redelivery that costs work: retries are a real share of deliveries, many messages keep waiting for a retry, or nothing bounds them (critical) | 1.5× over 12 collections with at least 30 deliveries; 10 messages for 12 collections |
| `consumer.retrying` | Retries within max_deliver while the consumer keeps up; informational, never sent to channels | — |
| `consumer.stalled` | Undelivered messages wait (or every max_ack_pending slot is held) and the server delivered nothing, not even a retry, for the whole window, as its last-delivery time confirms; says whether workers hold everything, nobody fetches, or nothing is delivered | warn after 5 min, critical after 15 |
| `nats.cpu.high` | Server CPU per usable core, high for every collection in the window | warn 75%, critical 90%, 6 collections |
| `nats.jetstream.api_errors` | JetStream answering API requests with errors, steadily | 1 a minute over 6 collections |
| `nats.restarted` | The server started again since the last collection | — |
| `nats.cluster.ungrouped` | A server that reports cluster routes but is not a member of a cluster here | — |
| `stream.near_limit` | Stream bytes or messages against its own `max_bytes` or `max_msgs`; critical when discard is `new` | warn 80%, critical 95% |
| `stream.no_consumers` | Messages arriving in a stream no consumer reads | 6 collections |
| `stream.memory_storage` | Stream kept in memory only | — |
| `consumer.max_deliver.unlimited` | Explicit-ack consumers with unlimited `max_deliver`, one finding per server | — |
| `consumer.expiry_risk` | Drain time against the stream's `max_age`: the oldest messages would expire unread | warn at half, critical when longer |
| `consumer.drain.slow` | A backlog that drains, but slowly | warn 15 min, critical 60 min, at least 100 |
| `worker.capacity.short` | Required instances above the current or maximum count | — |
| `worker.no_instances` | Zero instances with a backlog | — |
| `worker.cpu_throttled` | Cloud Run CPU throttling on a background consumer | — |
| `worker.output.silent` | Input but no output into a produced stream; dead-letter streams are left out | 6 collections, at least 20 messages in |
| `worker.platform.unreachable` | wizmoni failing to read the worker's platform; says nothing about the worker itself | monitoring; 3 readings, 5 min |
| `worker.memory.high` | Memory against its limit for every collection in the window | warn 85%, critical 95%, 3 collections |
| `worker.cpu.high` | CPU against its limit for every collection in the window | warn 85%, critical 95%, 6 collections |
| `worker.restarts` | Instances restarting | 1 over 30 collections, critical at 5 |
| `worker.at_max` | At the platform's maximum instances with work waiting | — |
| `worker.not_ready` | The platform reporting the revision or replicas not ready | 2 collections |
| `worker.job_failed` | A job's last finished execution failed; closes when a later one succeeds | — |
| `worker.relation.missing` | A relation to a consumer or stream NATS no longer has | — |
| `worker.overprovisioned` | Far more instances than the measured traffic needed (informational) | 3× the peak over 30 collections |
| `api.down` | The API's health check failing on the API's side several times in a row while no successful traffic is served | 2 checks, confirmed |
| `api.health.slow` | The health check answering close to its timeout, or timing out now and then while the API answers in between | 80% of the timeout; 3 times in 10 min |
| `api.health.failing` | The health check failing while the API serves traffic, on wizmoni's side, or with an unexpected answer | monitoring |
| `api.errors.high` | The 5xx share over the window against the API's error target | 10 collections, at least 20 requests and 5 failed ones; critical at 5× the target over at least 100 requests; once open, stays until below 0.8× the target |
| `api.client_errors.high` | A large share of 4xx answers; never shown on the status page | 25%, 10 collections, at least 100 requests; once open, stays until below 20% |
| `api.latency.high` | The 95th percentile above the API's latency target for the whole window | 10 collections, at least 100 requests; critical at 2× the target over at least 200 requests; once open, stays until below 0.8× the target |
| `api.mean_latency.high` | The same for platforms that measure only the average latency, such as Azure Container Apps and App Service | 10 collections, at least 100 requests; critical at 2× the target over at least 200 requests |
| `api.traffic.stopped` | No requests after a period with traffic | 20 quiet collections after 40 with at least 0.05 requests/s |
| `api.concurrency.high` | Requests at once per instance close to the concurrency limit; critical at the instance maximum | 80%, 6 collections |
| `api.cpu_throttled` | Cloud Run CPU only during requests on an API that also works with NATS | — |
| `api.platform.unreachable` | wizmoni failing to read the API's platform; says nothing about whether the API serves | monitoring; 3 readings, 5 min |
| `api.not_ready` | The platform reporting the revision or replicas not ready | 2 collections |
| `api.memory.high` | Memory near its limit for every collection in the window | warn 85%, crit 95%, 3 collections |
| `api.cpu.high` | CPU near its limit for every collection in the window | warn 85%, crit 95%, 6 collections |
| `api.restarts` | Instances restarting | 1 in 30 collections, critical at 5 |
| `api.relation.missing` | A relation to a stream or consumer NATS no longer has | — |
| `api.cert_expiring` | The health check address's TLS certificate close to expiry | warn 21 days, crit 5 |
| `endpoint.down` | The endpoint refusing, failing with a server error, answering unexpectedly or failing TLS; timeouts only when no check in the window succeeded | 2 checks, confirmed |
| `endpoint.slow` | Checks slower than the endpoint's slow threshold, or timing out while others in the window succeed | 3 times in 10 min |
| `endpoint.unreadable` | The check failing before it reaches the address (name, network) | monitoring |
| `endpoint.cert_expiring` | TLS certificate close to expiry | warn 21 days, critical 5 |
| `redis.down` | Redis refusing connections, not answering or not ready, confirmed | 3 readings, 1 min |
| `redis.unreadable` | wizmoni failing to read Redis for a reason on its own side, including a rejected login | monitoring |
| `redis.direct.unreachable` | A managed Redis read only from the provider because the direct connection fails | info |
| `redis.memory.high` | Memory near `maxmemory` for every collection in the window; skipped when the policy evicts by design (`allkeys-*`) | warn 80%, crit 95%, 3 collections |
| `redis.memory.forecast` | When used memory reaches `maxmemory` at the current rate; only when the policy does not evict every key | warn 24 h ahead, critical 6 h, as above |
| `redis.maxmemory.unset` | No `maxmemory`: Redis grows until the machine runs out | — |
| `redis.system_memory.high` | A managed node's memory against its machine, which the provider watches to fail over | warn 80%, crit 90% |
| `redis.evictions` | Keys evicted under memory pressure | sustained |
| `redis.oom` | Commands refused with OOM | any |
| `redis.hit_ratio.low` | Cache hit ratio below the floor with enough traffic | 80% |
| `redis.fragmentation` | Fragmentation or swapping wasting memory | ratio 1.5 / swap |
| `redis.clients.high` | Clients close to `maxclients` | 80% |
| `redis.rejected_connections` | Connections rejected at the client limit | any |
| `redis.replication.link_down` | A replica's link to its primary down | — |
| `redis.replication.lag` | A replica falling behind | sustained |
| `redis.persistence.failed` | The last RDB or AOF write failed | — |
| `redis.latency.high` | Round trip from wizmoni slower than the target; not judged for a Redis on a customer's server, where the way through the agent is part of the time | warn 20 ms, crit 100 ms |
| `redis.commands.slow` | A command with p99 above 10 ms that takes a real share of the calls | p99 10 ms, 5% of calls |
| `redis.cpu.high` | The main thread busy most of the time | sustained |
| `redis.restarted` | The server restarted | — |
| `redis.policy.no_ttl` | A `volatile-*` policy while keys have no TTL, so nothing can be evicted | — |
| `redis.errors` | Error replies growing | sustained |
| `redis.slowlog.growing` | The slow log growing | info |
| `redis.version.min` | A version older than 7.0 | info |
| `redis.instance.state` | A managed instance not READY (updating, maintenance, repairing) | — |
| `redis.maintenance.upcoming` | Scheduled maintenance close | notice 7 days, warn 1 day |
| `redis.ha.none` | A managed instance without a replica to take over: the Basic tier of Memorystore or Azure, or an ElastiCache group of one node | info |
| `redis.auth.off` | AUTH not required | — |
| `redis.transit.plaintext` | Traffic not encrypted in transit | — |
| `clickhouse.down` | The HTTP interface refusing connections, not answering or failing with a server error, confirmed | 3 readings, 1 min |
| `clickhouse.unreadable` | wizmoni failing to read ClickHouse for a reason on its own side, including a rejected login | monitoring |
| `clickhouse.restarted` | Uptime went down between two readings | — |
| `clickhouse.disk.usage` | A disk's used space | warn 80%, critical 90% |
| `clickhouse.disk.forecast` | When a disk's free space runs out at the current rate | warn 24 h ahead, critical 6 h, as above |
| `clickhouse.memory.high` | Tracked memory against `max_server_memory_usage` | warn 80%, critical 90%, 3 collections |
| `clickhouse.parts.too_many` | The most parts in a partition against `parts_to_delay_insert` | 50%, 3 collections |
| `clickhouse.inserts.delayed` | The server slowing inserts down | — |
| `clickhouse.inserts.rejected` | Inserts refused past `parts_to_throw_insert` | — |
| `clickhouse.replica.readonly` | Replicated tables turned read-only | — |
| `clickhouse.replica.delay` | The largest replica delay | warn 5 min, critical 30 min, 3 collections |
| `clickhouse.replication.queue` | A replication queue that stays long | 100 entries, 20 collections |
| `clickhouse.keeper.session` | The Keeper or ZooKeeper session lost | — |
| `clickhouse.mutations.stuck` | A mutation failing, or running for long | 1 hour |
| `clickhouse.queries.failing` | The failed share of queries, wizmoni's own left out | 5%, at least 10 a minute, 3 collections |
| `clickhouse.queries.long` | A query running for long | 10 min, 2 collections |
| `clickhouse.connections.high` | Connections against `max_connections` | 80%, 3 collections |
| `clickhouse.merges.saturated` | The background merge pool always busy | 90%, 20 collections |
| `clickhouse.distributed.pending` | Files Distributed tables have not sent yet; critical when any is broken | 1,000 files, 10 collections |
| `postgres.down` | The server refusing connections, not answering, starting up or out of connections, confirmed | 3 readings, 1 min |
| `postgres.unreadable` | wizmoni failing to read PostgreSQL for a reason on its own side, including a rejected login | monitoring |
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
| `postgres.managed.backups_off` | A managed database without automatic backups | 3 readings, 1 min |
| `postgres.managed.open_to_all` | A managed database with a public address whose network rule lets every address in | critical; 3 readings, 1 min |
| `postgres.managed.maintenance` | Work the cloud has planned on the database | notice 7 days, warn 1 day |
| `nats.not_ready`, `redis.not_ready`, `clickhouse.not_ready`, `postgres.not_ready` | The container, pod, machine or managed service a server runs in reporting trouble, whatever the server answers | critical; 2 collections |
| `nats.restarts`, `redis.restarts`, `clickhouse.restarts`, `postgres.restarts` | The restarts of that container or pod growing | 2 within 30 collections, critical at 5 |
| `nats.host_memory.high`, `redis.host_memory.high`, `clickhouse.host_memory.high`, `postgres.host_memory.high` | Memory against the limit of the container or pod, without the page cache | warn 85%, critical 95%, 5 collections |
| `nats.host_disk.high`, `redis.host_disk.high`, `clickhouse.host_disk.high`, `postgres.host_disk.high` | The storage of the machine or managed database the server lives on, as its cloud measures it | warn 80%, critical 92%, 3 collections |
| `machine.down` | The agent on a machine connected, but failing to read the machine, confirmed | 3 readings, 1 min |
| `machine.unreadable` | wizmoni failing to read the machine for another reason than the connection or the permissions | monitoring |
| `machine.cloud.state` | The cloud reporting that the machine is stopped or fails its health checks | critical; 3 readings, 1 min |
| `machine.disk.full` | The used space, or the used inodes, of the disk with the product's files or with Docker's data | warn 85%, critical 95% |
| `machine.memory.high` | Memory in use, with the container that uses most | warn 90%, critical 96%, 5 collections; confirmed 3 times within 10 min |
| `machine.cpu.high` | Processor use, with the busiest container | 90%, 10 collections; confirmed 3 times within 10 min |
| `machine.container.down` | A container that should run and has stopped, keeps restarting or fails its health check. One that is a worker or an API here has its own finding, so only a failing health check counts for it | 3 readings, 1 min |
| `machine.container.restarting` | The restarts of a container growing that is not a worker or an API here | 3 within 30 collections |
| `cluster.member.down` | A member unreadable for its window that the other members no longer see, or that refuses connections | 3 readings, 1 min |
| `cluster.member.unreadable` | A member wizmoni cannot read while nothing shows it stopped | monitoring; 3 readings, 5 min |
| `cluster.quorum.lost` | Fewer members up than the quorum, counting only members confirmed down | 3 readings, 1 min |
| `cluster.unreadable` | No member of the cluster could be read | monitoring |
| `cluster.leaderless` | No NATS meta leader, or no Redis primary | 2 collections |
| `cluster.split_brain` | Two Redis primaries at once | critical |
| `cluster.stream.leaderless` | A replicated stream without a leader | — |
| `cluster.replica.behind` | A stream replica offline or not current | 6 collections; 5 min delay |
| `cluster.peer.unmonitored` | Peers the cluster reports that are not members here | — |
| `cluster.version.mixed` | Members on different versions for long | 30 collections |
| `cluster.leaders.unbalanced` | One member leading most streams and consumers | 70%, at least 6 |
| `cluster.load.skewed` | One member taking most of the client load, three or more up | 80%, at least 50 messages/s, 10 collections |
| `cluster.relations.members` | Relations that still end at a member instead of the cluster | — |
| `cert.expiry` | The end date of a certificate a TLS address presents | warn 21 days, critical 7 |
| `cert.invalid` | A certificate that does not verify against the trust given to the resource | — |
| `cert.handshake` | A TLS address where the handshake does not finish | — |
| `cert.weak` | TLS older than 1.2, RSA keys under 2048 bits, EC keys under 256 | — |
| `backup.unprotected` | A data store holding something, with a strategy available and no enabled policy (informational) | — |
| `backup.failing` | Consecutive failed runs of an enabled policy | warn 2, critical 3 |

More rules are described with what they watch: [web servers and web apps](45-web.md#findings), [ZITADEL](46-zitadel.md#findings), [product groups](03-projects-resources.md#product-group-settings) and [security](31-security.md#scans). A security scan opens one finding per failed check and resource, and closes it when a later scan passes.

## Per-project rules

**Insights → Rules** lists every rule with what it checks. A rule can be turned off for the project, and its parameters changed; **Reset** returns to the defaults. Changes apply from the next collection.

<!-- foot -->
← Previous: [Workers, APIs, endpoints and relations](05-workers-relations.md) · [Documentation](README.md) · Next: [Capacity and system analysis](07-capacity.md) →
<!-- /foot -->
