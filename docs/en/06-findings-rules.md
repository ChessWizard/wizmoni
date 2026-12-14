<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/06-findings-rules.md)
<!-- /nav -->

# Findings and rules

Rules run after every collection. What they find becomes a finding with evidence and a fix.

## A finding's life

1. A rule reports a hit for a subject — the server, a stream, a consumer, a relation.
2. The hit's fingerprint (resource, rule, subject) opens a finding or updates the open one: its severity, parameters, evidence, occurrences and last-seen time. A higher severity than before **escalates** it.
3. Three clean collections in a row **resolve** it. The same problem coming back within 30 minutes reopens the old finding quietly, counting the reopen, instead of announcing a new one.
4. Anyone with the operator role can **acknowledge** a finding or **reopen** it.

Opening and escalating notify the inbox and matching channels once per severity, and an announced finding notifies again when it resolves; informational findings stay quiet. A finding at or above the project's incident threshold is announced through the [incident](26-incidents.md) it joins; its page shows that incident, why it is quiet when it is held (silenced, maintenance window or deploy grace), the runbooks that match it and **Silence**. Each finding shows its category, first and last seen, occurrences, the evidence and numbered fixes, and can be sent to Claude for an analysis, which is kept as the playbook for that rule on that resource (see [The Claude assistant](11-assistant.md)). Active findings are listed by severity and then by when they opened, resolved ones by when they resolved, thirty at a time. While a finding stays open and unchanged, its numbers and last seen are written at most every 30 seconds; a change in severity is written at once.

Under **Investigate** each finding opens what explains it:

- **Logs at that time** — the resource's logs from 10 minutes before the finding was first seen to 5 minutes after it was last seen (or resolved): warnings and errors for a warning or critical finding, everything for an informational one. A cluster finding about one member opens that member's logs.
- **Open in Explorer** — the [Explorer](22-explorer.md) question that shows the finding's subject, with its parameters filled in: the stream or consumer, the failing or long ClickHouse queries, the parts or replicas, the pods, the revisions. It is offered only when the resource can answer that question.
- **Certificates**, **Revisions**, **Backups** or the **cluster** page for findings that are fixed there.

The list opens with the active findings counted by severity and by category.

**Forecasts.** The `*.forecast` rules fit a straight line to a measurement's recent history and say when it reaches its limit at the current rate. They stay quiet unless the readings cover at least 30 minutes, the line explains the readings well (fit 0.6 or better) and the limit is within the warning horizon, so a single burst does not raise one. The finding names the rate, the hours left and the window it was read from.

**Clusters.** Stream and consumer rules run once on a [cluster](21-clusters.md), on what it reads from each leader; its members keep the rules about the server itself (down, CPU, storage, restarts, version, TLS). Cluster-wide rules — members down, quorum, leaders, replicas, versions, load — run on the cluster.

## Rules

| Rule | Checks | Defaults |
|---|---|---|
| `nats.down` | The monitoring endpoint or `/healthz` failing | — |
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
| `worker.platform.unreachable` | The platform API failing | — |
| `worker.memory.high` | Memory against its limit for every collection in the window | warn 85%, critical 95%, 3 collections |
| `worker.cpu.high` | CPU against its limit for every collection in the window | warn 85%, critical 95%, 6 collections |
| `worker.restarts` | Instances restarting | 1 over 30 collections, critical at 5 |
| `worker.at_max` | At the platform's maximum instances with work waiting | — |
| `worker.not_ready` | The platform reporting the revision or replicas not ready | 2 collections |
| `worker.job_failed` | A job's last finished execution failed; closes when a later one succeeds | — |
| `worker.relation.missing` | A relation to a consumer or stream NATS no longer has | — |
| `worker.overprovisioned` | Far more instances than the measured traffic needed (informational) | 3× the peak over 30 collections |
| `api.down` | The API's health check failing several times in a row | 2 checks |
| `api.errors.high` | The 5xx share over the window against the API's error target | 10 collections, at least 20 requests; critical at 5× the target |
| `api.client_errors.high` | A large share of 4xx answers | 25%, 10 collections, at least 20 requests |
| `api.latency.high` | The 95th percentile above the API's latency target for the whole window | 10 collections; critical at 2× the target |
| `api.traffic.stopped` | No requests after a period with traffic | 20 quiet collections after 40 with at least 0.05 requests/s |
| `api.concurrency.high` | Requests at once per instance close to the concurrency limit; critical at the instance maximum | 80%, 6 collections |
| `api.cpu_throttled` | Cloud Run CPU only during requests on an API that also works with NATS | — |
| `api.platform.unreachable` | The platform API failing | — |
| `api.not_ready` | The platform reporting the revision or replicas not ready | 2 collections |
| `api.memory.high` | Memory near its limit for every collection in the window | warn 85%, crit 95%, 3 collections |
| `api.cpu.high` | CPU near its limit for every collection in the window | warn 85%, crit 95%, 6 collections |
| `api.restarts` | Instances restarting | 1 in 30 collections, critical at 5 |
| `api.relation.missing` | A relation to a stream or consumer NATS no longer has | — |
| `api.cert_expiring` | The health check address's TLS certificate close to expiry | warn 21 days, crit 5 |
| `endpoint.down` | The endpoint not answering, or answering unexpectedly | 2 checks |
| `endpoint.slow` | Checks slower than the endpoint's slow threshold | 3 checks |
| `endpoint.cert_expiring` | TLS certificate close to expiry | warn 21 days, critical 5 |
| `redis.down` | Redis not answering, directly or through the provider | 2 collections |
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
| `redis.latency.high` | Round trip from wizmoni slower than the target | warn 20 ms, crit 100 ms |
| `redis.commands.slow` | A command with p99 above 10 ms that takes a real share of the calls | p99 10 ms, 5% of calls |
| `redis.cpu.high` | The main thread busy most of the time | sustained |
| `redis.restarted` | The server restarted | — |
| `redis.policy.no_ttl` | A `volatile-*` policy while keys have no TTL, so nothing can be evicted | — |
| `redis.errors` | Error replies growing | sustained |
| `redis.slowlog.growing` | The slow log growing | info |
| `redis.version.min` | A version older than 7.0 | info |
| `redis.instance.state` | A managed instance not READY (updating, maintenance, repairing) | — |
| `redis.maintenance.upcoming` | Scheduled maintenance close | notice 7 days, warn 1 day |
| `redis.ha.none` | A managed instance without high availability (BASIC tier) | info |
| `redis.auth.off` | AUTH not required | — |
| `redis.transit.plaintext` | Traffic not encrypted in transit | — |
| `clickhouse.down` | The HTTP interface not answering, refusing the login, or the reading query failing | — |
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
| `cluster.member.down` | A member not read for three of its intervals | — |
| `cluster.quorum.lost` | Fewer members up than the quorum | — |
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

## Per-project rules

**Insights → Rules** lists every rule with what it checks. A rule can be turned off for the project, and its parameters changed; **Reset** returns to the defaults. Changes apply from the next collection.

<!-- foot -->
← Previous: [Workers, APIs, endpoints and relations](05-workers-relations.md) · [Documentation](README.md) · Next: [Capacity and system analysis](07-capacity.md) →
<!-- /foot -->
