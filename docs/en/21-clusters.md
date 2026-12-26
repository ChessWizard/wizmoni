<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/21-clusters.md)
<!-- /nav -->

# Clusters

A cluster groups resources of one kind — three NATS servers, a Redis primary with its replicas, ClickHouse replicas — into one resource. Relations attach to the cluster, so a replicated stream is counted once, the servers' own chatter stays apart from real load, and findings land where they belong.

To keep the different parts of one product together, such as ZITADEL with its PostgreSQL and its proxy, use a [product group](03-projects-resources.md#product-group-settings) instead.

## Making one

Add a resource of kind **Cluster**, choose what its members are (NATS, Redis or ClickHouse) and pick the members on its page. A resource belongs to at most one cluster, and only resources of the chosen kind can join. The members keep their own settings, collection and history; the cluster has no connection of its own and reads everything through them.

| Setting | Meaning |
|---|---|
| Member kind | NATS, Redis or ClickHouse. It decides which views, rules, Explorer questions and backups the cluster gets. |
| Quorum | How many members must answer for the cluster to be healthy. Empty: a majority for NATS (2 of 3), one member for the others. |
| Note | Free text shown on the page and on the map. |

## How a NATS cluster is read

Every collection merges the members that answered recently (within three of their intervals, at least 30 seconds):

- **Each stream and consumer once, from its leader.** Every member lists the replicated streams it holds; wizmoni takes the leader's copy. When the leader does not answer, it takes the most advanced copy (highest sequence) from a healthy member, says it is not the leader's, and still names the leader. When the leader comes back, it reads from it again.
- **Subscribers and instances from all members.** A worker connected to `nats-1` and another connected to `nats-3` are two instances of the same consumer: the members' connection lists are merged before they are counted.
- **Real load apart from chatter.** Servers in a cluster talk to each other over routes (and gateways and leaf nodes): heartbeats, RAFT traffic, interest updates. wizmoni reads those links' counters and subtracts them, so the cluster's *in* and *out* rates are what clients send and receive. An idle three-node cluster shows its few messages a second as internal chatter, not as load.
- **Real messages apart from connection traffic.** What clients send still includes acknowledgements, pull requests and heartbeats, so the headline numbers of a NATS cluster are **published** (the streams' sequences, each stream once, from its leader) and **processed** (what the consumers acknowledged). Beside them, two stacked tiles show *client traffic* (everything on the connections, in and out) and the traffic *between members* (replication, RAFT and routing), which is never counted as load.

The cluster page shows the members with their role, version, client and internal rates, connections, CPU and the streams and consumers each one leads; health (members up, quorum, meta leader, peers the cluster reports that wizmoni does not watch, mixed versions); and the merged streams and consumers with the member each was read from. On a NATS cluster with JetStream the member table also shows each member's Published and Processed: the messages written to the streams it leads and acknowledged on the consumers it leads. A client may send through any member, but only the stream leader writes the message, so these columns add up to the cluster's Published and Processed, while Client in also carries acks, pulls and heartbeats.

### Incoming messages

Published counts every stream once, but one message from outside often lands in several streams: a service reads it from the stream it arrived on and publishes it again — to a work stream, an archive, a retry stream. Published counts each of those writes, so it is higher than what really came in. To see the real number, mark the streams messages from outside arrive on: the Streams table shows each stream's **Written/s**, and its **Entry** column has a **Mark** button (for people who may configure the cluster). The **Incoming** tile at the top adds up the write rates of the marked streams, and the Published and processed chart draws it next to them as `cluster.entry_rate`, which you can also put on a dashboard or forecast. Marking changes only how the numbers are read, never the streams themselves, and each change is audited. Until a stream is marked the tile stays empty and says where to mark one.

Redis and ClickHouse clusters merge in the same spirit: Redis shows primaries, replicas with their link and lag, and operations, memory and keys across members; ClickHouse shows queries and inserted rows across members, the largest replica delay, read-only replicas and members that lost Keeper.

## A member wizmoni cannot read is not a member that is down

A member without a fresh reading is first **late**: its last reading is older than three of its intervals (at least 30 seconds), but it was answering before. wizmoni then asks the rest of the cluster about it:

- **NATS**: the member is still seen when the members that answer list it as an online peer of the JetStream meta group that was active within the last minute, when a stream or consumer leader read in this collection lists it the same way among its replicas, or when the members that answer name it as the meta leader. Without JetStream there is no such view, so only the member's own error decides.
- **Redis**: a replica is still seen while the primary lists it as connected; a primary is still seen while its replicas report their link to it as up.

| What wizmoni sees | What the cluster says | Result |
|---|---|---|
| Fresh reading | — | up |
| No fresh reading | The other members still see it | **wizmoni cannot read a cluster member** (informational); it still counts as up, in *Members up* and for the quorum, so the cluster stays up |
| No fresh reading, error on wizmoni's side (name, network, TLS, login) | Nothing either way | **wizmoni cannot read a cluster member** (warning), after the monitoring window |
| No fresh reading | The other members no longer see it | **Cluster member down** |
| The member refuses connections, does not answer or fails on its own side | Nothing either way | **Cluster member down** |

**Quorum lost** subtracts only members confirmed down, so a member that only wizmoni lost sight of cannot make the cluster look like it lost its quorum. On NATS with JetStream the cluster also needs a meta leader; on Redis it needs a primary or replicas linked to one. Both findings are confirmed like any other (see [Confirmation](06-findings-rules.md#confirmation)): a single bad read of two members raises nothing.

After wizmoni restarts, a cluster is read only once each of its members has been read again, or after two minutes at the latest. Otherwise the cluster could be read before its members and count the ones not yet read as missing.

## Relations belong to the cluster

Draw consumes and produces relations to the cluster, not to a member: the cluster reads each stream from its leader, so its numbers are right whichever member a service happens to connect to. Relations that already point at members can be moved with **Move N relations to the cluster** on the cluster page. A moved relation keeps its id and therefore its history; a relation that would duplicate one already on the cluster stays where it is; open stream and consumer findings of the members move with it. While any relation still points at a member, the finding **Relations point at single members** says which.

## Findings in the right place

| Findings | Raised on |
|---|---|
| Streams and consumers (backlog, stalled, redelivery, saturation…) | The cluster only, from the leader-read view: one finding per stream or consumer, not three |
| The server itself: down, restarts, CPU, memory, disk and storage with their forecasts, slow consumers, version, TLS | Each member, for itself |
| Member down, member unreadable, cluster unreadable, quorum lost, no leader, a replicated stream without a leader, split brain, replicas behind, unmonitored peers, mixed versions, unbalanced leaders, skewed load, relations on members | The cluster |
| Backups | The cluster for NATS (its streams are backed up once); each member for Redis and ClickHouse |

## On the map

A cluster is one framed box with its members inside it as small pills, each showing its own status, so a group reads as a group. Relations are drawn to the box, also those that still point at a member, since a replicated stream is one stream; the finding above tells you to move those. A NATS server that reports cluster routes but belongs to no cluster here gets the finding **Clustered server watched alone**.

## Explorer and logs on a cluster

The [Server Query Explorer](22-explorer.md) asks a cluster's questions through its members: questions about the data (streams, consumers, messages) once, through any member that answers; questions about a server (connections, routes, memory) on one chosen member or on all of them, merged with a column naming the member. The [Logs Explorer](23-logs.md) merges the members' logs and can narrow them to one member.

<!-- foot -->
← Previous: [Watching ClickHouse](20-clickhouse.md) · [Documentation](README.md) · Next: [Server Query Explorer](22-explorer.md) →
<!-- /foot -->
