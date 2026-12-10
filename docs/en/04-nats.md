<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/04-nats.md)
<!-- /nav -->

# Watching NATS

A NATS resource is read through four monitoring endpoints and turned into rates, queues and projections.

## What is read

| Endpoint | Used for |
|---|---|
| `/varz` | Version, uptime, CPU, memory, connections, message and byte counters, slow consumers, JetStream limits and usage |
| `/jsz?streams=true&consumers=true&config=true` | Every stream and consumer with its configuration and state |
| `/connz?subs=1` | Connections with their names, addresses, traffic, pending bytes and subscriptions |
| `/healthz?js-enabled-only=true` | Whether the server reports itself healthy |

NATS's monitoring port has no authentication of its own: keep it on a private network, or publish it only through a reverse proxy that asks for credentials and speaks TLS; wizmoni sends basic, bearer or header authentication and trusts a private CA (see Access below). wizmoni raises a finding when the monitoring address is public.

## What is computed

- **Rates** from counter differences between two collections: messages and bytes in and out, per-stream publish rate, consumer delivery and processing rate. A server restart resets the counters; the first collection after it has no rates.
- **Consumer arrival and processing.** For a consumer that reads the whole stream, arrival is the stream's publish rate and processing is arrival minus backlog growth — both exact counters. For a filtered consumer, processing is what left the ack-pending set: deliveries, less those that grew ack-pending, less redeliveries (deliveries beyond the delivered stream sequence, and messages newly marked redelivered). The ack floor alone would read zero while one message waits for a delayed retry, because the floor only moves when the oldest unacknowledged message is settled; wizmoni marks that case as *head held* instead.
- **Backlog** is pending plus awaiting acknowledgement. **Saturation** is awaiting acknowledgement over `max_ack_pending`. **Drain time** is backlog divided by how fast it shrinks; a consumer with nothing queued shows none, a growing one shows *not draining*.
- **Delivery amplification** is deliveries per acknowledgement: above 1 means redeliveries.
- **Instances** of a push consumer are the connections subscribed to its delivery subject. A pull consumer's clients cannot be told apart by subject; name its worker's connections instead.
- **Projected storage** per stream is publish rate × average message size × `max_age`, capped by `max_bytes`; the sum is compared with JetStream's `max_storage`.

## The NATS screen

- Key figures: **published** (messages the streams stored, from each stream's sequence) and **processed** (messages the consumers acknowledged, retries excluded), backlog, CPU, memory, connections, slow consumers and security (authentication, TLS, public monitoring). Without JetStream the first two show client traffic instead.
- **Real work against connection traffic.** The server's message counters include everything on a connection: a worker's acknowledgement for each message, the pull requests an idle worker keeps sending, and the server's idle heartbeats. A stream with one consumer that acknowledges shows about twice its messages as client traffic. That traffic stays visible in two stacked tiles beside them — *client traffic* (in and out) and the traffic *between servers* (replication, RAFT and routing in a cluster) — and in the *Connection traffic* chart, but the headline numbers come from JetStream's own counters. CPU and memory, and connections and slow consumers, are paired the same way. A stream read by two consumers counts twice under *Processed*, because both process every message.
- **Pipeline**: publishers → streams → consumers → subscribers, with moving dots whose speed follows the measured rates; saturated consumers pulse and unbound ones turn red.
- **JetStream**: storage used, the limit, the projection, the store directory and API errors.
- **Streams**: messages, size, average size, rate, trend, limits and projection. **Subjects** lists the subjects in a stream; **Peek** shows the latest messages (on screen only, never stored).
- **Consumers**: queue (pending and awaiting acknowledgement), saturation, rates, growth, drain time, redeliveries and instances.
- **History**: charts over 15 minutes to 7 days for throughput, bytes, storage, backlog, CPU, memory, each stream and each consumer.
- **Connections**: the busiest connections with their round-trip time, rates, pending bytes and the consumers they serve.

## Access: authentication and TLS

Two connections, set separately on the resource:

| Connection | Used for | Authentication | TLS |
|---|---|---|---|
| Monitoring (HTTP) | Every collection | None, basic, bearer or a named header, for a proxy in front of port 8222 | Private CA, client certificate (mutual TLS), server name, skip verification |
| Client (NATS protocol) | Subjects, peeking, stream backups | None, token, user and password, NKey seed, `.creds` file (JWT and seed) | Private CA, client certificate (mutual TLS), skip verification |

Nothing else uses the client connection. For stream backups the `nats` CLI gets the same settings through its environment (`NATS_TOKEN`, `NATS_USER`/`NATS_PASSWORD`, `NATS_NKEY`, `NATS_CREDS`, `NATS_CA`, `NATS_CERT`, `NATS_KEY`); key material is written to private temporary files for that one command and removed after it. Where the server is only reachable through a SOCKS proxy, set `NATS_SOCKS_PROXY` on the wizmoni server.

Which method fits which environment — a private address in a VPC, a server on premises behind a proxy, the operator-managed accounts of a NATS cluster — is in [Cloud and on-premises](18-environments.md).

<!-- foot -->
← Previous: [Projects and resources](03-projects-resources.md) · [Documentation](README.md) · Next: [Workers, APIs, endpoints and relations](05-workers-relations.md) →
<!-- /foot -->
