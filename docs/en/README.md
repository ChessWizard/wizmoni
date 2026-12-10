<!-- nav -->
[wizmoni](../../README.md) · [Türkçe](../tr/README.md)
<!-- /nav -->

# <img src="../assets/icon.png" alt="" width="30" align="top"> Documentation

One guide, one file per section. Start with the overview; every page links to the next.

<!-- tour -->
![A short tour of wizmoni: the overview, the map, resources, findings, system analysis, capacity, the assistant and the dark theme](../assets/wizmoni-en.gif)
<!-- /tour -->

| Section | What it covers |
|---|---|
| 1. [Overview](01-overview.md) | wizmoni is a self-hosted console for monitoring and operating the resources a system runs on: it collects their metrics, explains what it sees, acts on the measurements through rules and flows, and lets you ask Claude about the system, and act on the answer, whenever you want. |
| 2. [Install and run](02-install.md) | Run wizmoni locally for development in a few minutes, or as one container on a server. |
| 3. [Projects and resources](03-projects-resources.md) | A project groups everything about one system; a resource is one thing in it that wizmoni watches. |
| 4. [Watching NATS](04-nats.md) | A NATS resource is read through four monitoring endpoints and turned into rates, queues and projections. |
| 5. [Workers, APIs, endpoints and relations](05-workers-relations.md) | A worker is a service that consumes from or publishes into NATS and calls other things; an API is a service that answers requests and may write to or read from NATS as well; an endpoint is an address something depends on. Relations tie them together, which is where the joint metrics and the map come from. |
| 6. [Findings and rules](06-findings-rules.md) | Rules run after every collection. What they find becomes a finding with evidence and a fix. |
| 7. [Capacity and system analysis](07-capacity.md) | wizmoni reads the project as one graph: every resource with what it carries and the most it can carry, every relation with the flow along it. Two tabs under **Insights** work on that graph: **System analysis** says how the parts behave together today, **Capacity** projects them under more load. Neither invents a number: every figure is measured, and every projection is a measured figure times a factor. |
| 8. [Flows and autoscaling](08-flows.md) | A flow is a trigger, an optional condition and an action. New flows start **disabled** and in **dry run**. |
| 9. [Backups](09-backups.md) | A backup policy says what to back up, where, how often and how long to keep it. Every kind of resource has a strategy that fits it, a new policy starts switched off with a dry run to check it first, every backup is checked where it lands, can be encrypted before it leaves the server, and opens without wizmoni. |
| 10. [Notifications and Slack](10-notifications.md) | Everything wizmoni tells you lands in the project's inbox, and can also go to Slack channels, with what to do written into the message. |
| 11. [The Claude assistant](11-assistant.md) | Each project has its own conversations with Claude, and Claude can analyse findings and review the whole project by itself. Every question is sent with fresh measurements, so answers are about the system as it is now. |
| 12. [Settings, people and security](12-settings-security.md) | Who can do what, what the console-wide settings hold, and how secrets, sessions and paired machines are protected. |
| 13. [How the code is organised](13-architecture.md) | wizmoni is one Next.js application with background jobs in the same process. The code is layered so that what can be tested without I/O is. |
| 14. [Working on wizmoni](14-development.md) | The commands, the rules the code keeps, and how to add a rule, a flow action or a whole new kind of resource. |
| 15. [Running on a server](15-docker.md) | The published image carries the console, its background jobs, the `nats` CLI, the Docker CLI with Compose, `sftp` and `ssh-keyscan` for SFTP backup targets, the PostgreSQL 17 client (`pg_dump`, `pg_dumpall`) for PostgreSQL backups and, unless you point it at your own database, PostgreSQL 17. One tag holds `linux/amd64` and `linux/arm64`, so the same command works on a Debian server, a Mac and a Windows machine. |
| 16. [Where the data lives](16-data.md) | wizmoni keeps its own records in PostgreSQL and reads everything else live from where it already is. The records are in two parts: the relational tables Prisma manages, and the metric history in a schema of its own, `wizmoni_metrics`. |
| 17. [Troubleshooting](17-troubleshooting.md) | The finding shows the reason: `ECONNREFUSED` (nothing listens: start the server with `-m <port>`), `ENOTFOUND` (wrong host), a timeout (a firewall drops it). Check from the wizmoni host with `curl http://<host>:8222/varz`. |
| 18. [Cloud and on-premises](18-environments.md) | Giving wizmoni an address is enough for anything it can reach over the network; what differs between a cloud and a data centre is how it reaches the address and how it proves who it is. This page goes through each kind of resource in both places. |
| 19. [Building and publishing images](19-images.md) | One command builds the image for `linux/amd64` and `linux/arm64` and pushes it to Docker Hub under every tag the version calls for, from macOS, Linux or Windows alike. A GitHub Actions workflow does the same on its own: it checks every pull request, publishes `edge` from `main` and publishes releases from version tags. |
| 20. [Watching ClickHouse](20-clickhouse.md) | A ClickHouse resource is read over its HTTP interface from the system tables. Every collection turns two readings into rates and leaves wizmoni's own queries out, so the numbers are your workload's. |
| 21. [Clusters](21-clusters.md) | A cluster groups resources of one kind — three NATS servers, a Redis primary with its replicas, ClickHouse replicas — into one resource. Relations attach to the cluster, so a replicated stream is counted once, the servers' own chatter stays apart from real load, and findings land where they belong. |
| 22. [Server Query Explorer](22-explorer.md) | The Server Query Explorer asks a resource questions and shows the answers as tables, JSON or messages. It is entered from the resource (its **Query Explorer** tab), and what it offers depends on the resource's kind and on where it runs: a NATS server answers NATS questions, a Cloud Run service answers Cloud Run questions, a ClickHouse server on Docker answers both ClickHouse and Docker questions. |
| 23. [Logs Explorer](23-logs.md) | The Logs Explorer reads a resource's logs from where it runs and shows them newest first, with one query language for every platform. It is entered from the resource (its **Logs** tab), from a finding in Insights (**Logs at that time**) and from links the assistant writes. |
| 24. [Revisions, traffic and certificates](24-revisions-certificates.md) | What a service has deployed, where its traffic goes and when its certificates expire, read from where it runs — and the changes to them made from the same place, each checked before it is made. |
| 25. [Watching PostgreSQL](25-postgres.md) | A PostgreSQL resource is read with its statistics views (`pg_stat_database`, `pg_stat_activity`, `pg_stat_replication`, `pg_replication_slots`, `pg_stat_wal`, `pg_stat_checkpointer` or `pg_stat_bgwriter`). Every collection turns two readings into rates and leaves out the transactions wizmoni itself runs to read them, so the numbers are your workload's. |
