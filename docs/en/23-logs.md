<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/23-logs.md)
<!-- /nav -->

# Logs Explorer

The Logs Explorer reads a resource's logs from where it runs and shows them newest first, with one query language for every platform. It is entered from the resource (its **Logs** tab), from a finding in Insights (**Logs at that time**) and from links the assistant writes.

## Where the lines come from

| Where it runs | Source |
|---|---|
| Compute Engine, Cloud Run (services, worker pools and jobs), Cloud SQL, Memorystore | Cloud Logging, with a link to the same query in the Google Cloud console |
| Amazon ECS, AWS Lambda | The CloudWatch log group the containers or the function write to |
| Amazon EC2 | CloudWatch, when the CloudWatch agent names its streams after the instance's ID; otherwise what the machine wrote to its console |
| Amazon RDS and Aurora, ElastiCache | The database's own log files; the engine log and slow log a cache delivers to CloudWatch |
| Azure Container Apps (apps and jobs) | The Log Analytics workspace of their environment |
| Azure App Service | The Log Analytics workspace of its diagnostic setting; without one, the last lines of its container |
| Azure virtual machine, PostgreSQL | The Log Analytics workspace named by the machine's data collection rule or the server's diagnostic setting |
| Kubernetes | The logs of every pod of the workload (one container when set), plus the previous run of a container that restarted |
| Docker | The container's standard output and error, or the containers of a compose service |
| ClickHouse without a known host | The server's own `system.text_log` |
| PostgreSQL with `logging_collector` on | The server's own log files (`jsonlog` or `stderr`), read through SQL; with the collector off, the host's logs above ([Watching PostgreSQL](25-postgres.md#logs)) |
| A cluster | Each member's logs, merged; the source names the member |

Reading Cloud Logging needs the project credential's `roles/logging.viewer`; Kubernetes and Docker use the resource's platform connection. For AWS and Azure, **Rights it needs → Read logs** on the connection lists what it takes ([Google Cloud, AWS and Azure](48-clouds.md#the-rights-a-connection-needs)).

When a cloud keeps no logs of a resource, the page says what to switch on:

- **ECS** — the container needs the `awslogs` log driver.
- **Container Apps** — the environment needs Log Analytics as its log destination, or a diagnostic setting that sends the logs to a workspace.
- **PostgreSQL on Azure** — the server needs a diagnostic setting for `PostgreSQLLogs`.
- **Azure virtual machine** — it needs the Azure Monitor agent with a data collection rule.
- **ElastiCache** — the cache needs log delivery to CloudWatch.

## The query

| Field | Meaning |
|---|---|
| Window | The last 15 minutes up to 7 days, or a from–to range |
| Level | The lowest level shown: all, info, warnings, errors |
| Text | Lines containing it, ignoring case. CloudWatch compares letter by letter, so wizmoni asks it for the words as you typed them, in small letters, in capitals and with a capital first letter |
| Source | One container, pod or cluster member |
| Lines | Up to 1,000, newest first; the page says when more matched |

Levels come from the platform when it has them (Cloud Logging severity, ClickHouse levels) and otherwise from the line itself: NATS `[WRN]`, Redis `#`, ClickHouse `<Error>`, JSON `"level"` fields and leading words such as `ERROR`. A query is a link (`…/logs?from=…&to=…&level=warn&q=timeout`), so the same lines open again from anywhere.

## Who can read

Reading logs needs the **operate** role, and every read is written to the audit log with its window, level, text and source — also when the assistant reads them for you. Lines are shown and dropped; wizmoni does not store logs.

<!-- foot -->
← Previous: [Server Query Explorer](22-explorer.md) · [Documentation](README.md) · Next: [Revisions, traffic and certificates](24-revisions-certificates.md) →
<!-- /foot -->
