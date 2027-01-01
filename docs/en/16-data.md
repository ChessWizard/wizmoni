<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/16-data.md)
<!-- /nav -->

# Where the data lives

wizmoni keeps its own records in PostgreSQL and reads everything else live from where it already is. The records are in two parts: the relational tables Prisma manages, and the metric history in a schema of its own, `wizmoni_metrics`.

## Why PostgreSQL

Most of the console's data is relational: projects, resources, relations, findings, flows, policies and people. The one time-series part, metric history, is kept in tiers that stay small and fast for years: time-partitioned tables, rollups and a dictionary of metric names. PostgreSQL holds both. It is one dependency, transactional, and available everywhere: managed in every cloud, packaged on premises, and embedded in the image. When the server has TimescaleDB, wizmoni uses it on its own and compresses its history.

## What is stored

| Data | Where |
|---|---|
| People, sessions, console settings, audit | `User`, `Session`, `Setting`, `AuditEvent` |
| Projects (with the map positions people saved), credentials (encrypted), resources (secrets encrypted, with the cluster each belongs to), relations | `Project` (`topologyLayout`), `Credential`, `Resource` (`clusterId`), `Relation` |
| Latest state per resource, the fallback for a freshly started console | `ResourceState` |
| Metric history | `wizmoni_metrics`: `frames_raw`, `frames_1m`, `frames_1h`, `metric_keys`, `meta` |
| Rule overrides and findings | `RuleOverride`, `Finding`, `Analysis` |
| Notifications, channels (encrypted), deliveries | `Notification`, `NotificationChannel`, `NotificationDelivery` |
| Incidents and their timelines, runbooks, silences, maintenance windows, on-call schedules, escalation policies; each project's incident settings | `Incident`, `IncidentEvent`, `Runbook`, `Silence`, `MaintenanceWindow`, `OnCallSchedule`, `EscalationPolicy`; `Project` (`incidentSettings`) |
| SLOs and their per-minute samples, synthetic checks (secrets encrypted) with their last result and notable runs, log counters, deploy markers, ingest tokens (as HMACs); each project's trace settings | `Slo`, `SloSample`, `SyntheticCheck`, `CheckRun`, `LogMetric`, `DeployMarker`, `IngestToken`; `Project` (`traceSettings`) |
| Spans of the traces that are kept | `wizmoni_metrics.spans`, one partition per day (see [Traces](28-traces.md)) |
| Test scenarios (secrets encrypted) with their baseline and schedule, test runs with their steps, logs and verdict, load tests with their k6 summary and analysis, chaos experiments and their runs (plan, rollback state, result); each project's planning settings and each relation's declared failure behaviour | `TestScenario`, `TestRun`, `LoadTest`, `ChaosExperiment`, `ChaosRun`; `Project` (`planningSettings`), `Relation` (`resilience`) (see [Tests](37-tests.md) and [Planning](29-planning.md)) |
| Billing sources (a Google Cloud export, AWS, Azure) and their daily lines, entered prices, billed items given to resources, budgets, savings suggestions with their decisions; each project's cost settings (unit cost metric, unusual-day alert, idle days, last scan) | `CostSource`, `CostLine`, `CostRate`, `CostAssignment`, `CostBudget`, `CostSaving`; `Project` (`costSettings`) (see [Costs](30-costs.md)) |
| Security items with who accepted them and until when, each project's security settings and last scan, project members and whether a project is restricted, when each stored secret last changed, the single sign-on settings and each person's linked identity, and audit export destinations with their positions | `SecurityItem`; `Project` (`securitySettings`, `restricted`); `ProjectMember`; `Resource` and `Credential` (`secretChangedAt`); `Setting` (`sso`); `User` (`externalId`); `AuditExport` (see [Security](31-security.md)) |
| Dashboards with their widgets and default range, saved views with their owner, path, filters and flags, and each project's public status page with its components, look, custom domain and automatic-incident setting (incidents keep their page title, impact, chosen components and whether they are hidden from the page) | `Dashboard`, `SavedView`, `StatusPage` (see [Dashboards, saved views and search](32-dashboards-views-search.md) and [Status page and mobile on-call](33-status-page-oncall.md)) |
| Flows and their runs | `Flow`, `FlowRun` |
| Backup targets, policies and runs | `BackupTarget`, `BackupPolicy`, `BackupRun` |
| Assistant conversations | `ChatSession`, `ChatMessage` |
| Files people give Claude and files Claude makes, up to 90 MB each, with secrets in text files masked, and the text a document was made from. They go with their conversation or analysis; a file added but never sent goes after 24 hours | `ClaudeFile` (see [Files](11-assistant.md#files-charts-and-drawings)) |
| Security scan plans, scans and imported results with every finding and the report files a plan writes, attacks with counts, addresses and paths but not the log lines, and blocked addresses; kept for 180 days unless you choose another time, imported results for at least 400 days | `SecurityScanProfile`, `SecurityScanRun`, `SecurityScanResult`, `SecurityScanReport`, `SecurityAttack`, `SecurityBlock` (see [Security](31-security.md)) |
| Your own security checks (secrets encrypted), and the places where addresses are blocked, with what was last seen there | `SecurityOwnCheck`, `SecurityBlockPlace` (see [Your own checks](31-security.md#your-own-checks) and [Blocking addresses](31-security.md#blocking-addresses)) |
| What wizmoni repaired in a cloud account, by whom, and the settings that were there before, so that it can be undone; risks somebody accepted there. The weaknesses themselves are read from the cloud each time | `CloudRepair` (see [Cloud security](31-security.md#cloud-security)) |
| Bots with their access, knowledge and channels (secrets encrypted), conversations and messages, daily usage, and meetings with their transcript, notes and action plan. Each bot decides how long messages and transcripts are kept, and can keep them in a database of your own or in the ClickHouse that comes with wizmoni, whose password is stored encrypted | `Bot`, `BotGrant`, `BotKnowledge`, `BotChannel`, `BotSession`, `BotConversation`, `BotMessage`, `BotUsage`, `BotMeeting`, `BotUtterance`, `BotActionItem`, `BotStore`, `BotStoreTask` (see [Storage](38-bots.md#storage)) |
| WhatsApp flows as draft and published version, each person's run with the saved answers, the steps they reached, and the keys of request steps (encrypted) | `BotFlow`, `BotFlowRun`, `BotFlowVisit`, `BotFlowSecret` (see [WhatsApp flows](42-whatsapp-flows.md)) |
| Conversations with the bot advisor and the steps it prepared; real tests of flows with their numbers | `BotAdvice`, `BotAdviceMessage`, `BotAdviceStep`, `BotTest`, `BotTestTarget`, `BotTestNumber` (see [Bots](38-bots.md)) |
| Each project's help centers with their settings, design, domains, languages, sections and pages, every page as a draft and as its published copy, and its versions in other languages | `HelpCenter`, `HelpDomain`, `HelpSection`, `HelpPage`, `HelpPageTranslation` (see [Help center](39-help-center.md)) |
| Bots' external sources (pages, sites and remote MCP servers; tokens encrypted) and which sources each answer used | `BotSource`, `BotSourceUse` (see [Bots](38-bots.md)) |
| Passages of help pages and external sources with their embeddings, for search by words and by meaning | `KnowledgeChunk` (see [Semantic search](40-semantic-search.md)) |
| Each project's environments with their values and every version of them (secrets encrypted, or only their place in a connected store), secret stores, targets with what was sent to each, deliveries, approval requests, and the keys servers fetch values with (as HMACs) | `AppEnvironment`, `EnvEntry`, `EnvVersion`, `SecretStore`, `EnvTarget`, `EnvBinding`, `EnvDelivery`, `EnvRequest`, `EnvToken` (see [Environments and secrets](41-environments-secrets.md)) |
| Products with their licence plans, the name and folder of the script on servers, public keys (a private licence key encrypted, or only its place in a connected store), releases with their signed manifest and file package; each customer's installation with its servers and their last report, licences, upgrades with each server's steps, the e-mails sent to the customer (subject and recipients, not the text), and a server's remote access: both keys (wizmoni's encrypted), what is allowed and the names of its services | `Product`, `ProductKey`, `ProductRelease`, `ReleaseBundle`, `Installation`, `InstallationServer`, `Licence`, `Upgrade`, `UpgradeServer`, `CustomerMail`, `RemoteLink` (see [On-premises customers](43-onprem.md) and [Remote access](44-remote-access.md)) |
| What each editable role may do and what the assistant may read for it; each person's exceptions are kept on the person, on their project role and, for everyone in a project, on the project | `RoleTemplate`, `User`, `ProjectMember`, `Project` (see [Roles and permissions](12-settings-security.md#roles-and-permissions)) |

Synthetic checks, log counters and traced services keep their series in the same metric store as resources, under the ids `check:<id>`, `logm:<id>` and `trace:<project>:<service>`, so they have the same tiers and retention; deleting the check, the counter or the project deletes them. A check's results keep what its assertions saw, up to 200 characters each.

## What is not stored

Message bodies, stream contents, subject lists, Redis keys and values, ClickHouse and PostgreSQL query results, log lines, the state and the security settings of cloud accounts, revisions, certificates and container lists are read when a screen, the Explorer, the Logs Explorer or the assistant needs them and never copied. Reading contents leaves an audit entry with what was asked, not what came back. Log counters keep counts, never the lines they counted.

## Metric history in three tiers

Every collection flattens what was measured into a frame of metric keys and numbers: `server.in_msgs_rate`, `stream.ORDERS.pub_rate`, `consumer.ORDERS/fulfiller.backlog` and so on.

| Tier | Table | One row is | Kept by default | Answers |
|---|---|---|---|---|
| Every collection | `frames_raw` | one collection | forever | the 15-minute, 1-hour and 6-hour charts, and what the rules look back over after a restart |
| Minute rollups | `frames_1m` | one minute: the average, minimum and maximum of each metric, and how many collections it holds | forever | the 24-hour chart |
| Hourly rollups | `frames_1h` | one hour, built from the minute rollups the same way | forever | the 7-day, 30-day, 90-day and 1-year charts, long-term trends and the Planning forecasts |

- **Rollups.** A job rolls a minute up once it is two minutes old, and an hour once its minutes are complete. A watermark per tier records how far it got, so a console that was stopped catches up when it starts again, the oldest first, in bounded steps. Running a rollup again changes nothing.
- **Exact averages.** A chart asks for the tier that fits its range. The part that is not rolled up yet comes from the finer tiers. Each row is weighted by the collections behind it, so averages stay exact where the tiers meet. The resolution under a chart says what each point is.
- **Gaps stay gaps.** Time when nothing was collected is not drawn as a line.
- **Metric names** are stored once, in `metric_keys`. Frames refer to them by number, which roughly halves the size of every row. The views `frames_raw_named`, `frames_1m_named` and `frames_1h_named` turn the numbers back into names for anyone reading the tables with SQL.

The Claude assistant reads the same tiers: a digest of every resource's main metrics goes with each question and analysis, and in API conversations Claude can read any stored metric over any window (see [The Claude assistant](11-assistant.md)). It reads them in place; nothing is copied for it.

## Partitions and retention

On plain PostgreSQL each tier is partitioned by time. Raw frames are in one partition per day, minute rollups in one per week (from Monday) and hourly rollups in one per month, all in UTC. Partitions are made a few periods ahead, so a write never waits for one.

Retention drops whole partitions once every row in them is past the tier's retention. Nothing is deleted row by row, so the tables do not bloat, and a tier keeps up to one extra period. A tier is never cut back further than the next tier has rolled up from it: if rollups fall behind, raw frames wait for them.

By default **nothing is ever deleted**: every tier is kept forever, so the history wizmoni collects, every collection included, stays as long as the database does. Retention for each tier can be set under **Settings → Data** as a number of days, or back to forever. Coarser tiers must be kept at least as long as finer ones, since they are what remains of what a finer tier drops: trimming every collection to 14 days still keeps those days as minute and hourly averages with their lowest and highest values, and the charts and the assistant read them. The only other way history goes is deleting a resource, which deletes its history with it. The same panel shows each tier's rows, size, oldest and newest data, how far the rollups have got, and when the rollup and retention jobs last ran and whether they failed.

## With TimescaleDB

If the TimescaleDB extension is installed, or can be enabled, when the store is first created, the three tiers become hypertables with chunks one day, seven days and thirty days wide. Raw chunks are compressed after 2 days, minute chunks after 7 days and hourly chunks after 30 days. Retention drops whole chunks the same way. Charts, rollups and deletes work on compressed chunks unchanged.

- `WIZMONI_METRICS_ENGINE=postgres` keeps plain PostgreSQL even when TimescaleDB is there. `timescaledb` asks for it, and the panel says why when it cannot be enabled.
- The engine is chosen once, when the store is created. A later setting that differs is reported, not applied.
- Managed PostgreSQL such as Google Cloud SQL and Amazon RDS does not offer TimescaleDB. There, the plain partitioned tiers are used.

## Volume

Measured with one NATS server (73 metric keys) and seven workers (12 keys each), collected every 10 seconds, with every value different from the last:

| Tier | Per row | Per day, all eight | A year, all eight |
|---|---|---|---|
| Every collection | ~513 B | ~35 MB | ~12.8 GB |
| Minute rollups | ~1.1 KB | ~13 MB | ~4.7 GB |
| Hourly rollups | ~1.2 KB | ~0.23 MB | ~85 MB |

Rows grow with the number of streams and consumers a server has. Kept forever, as by default, that is about 17.6 GB a year on plain PostgreSQL. TimescaleDB compression made the same data 4.5 times smaller for raw frames and 3 times smaller for rollups: about 2.9 GB, 1.6 GB and 28 MB a year, some 4.5 GB in all. Trimming every collection to 14 days and minute rollups to 30 days instead keeps about 0.9 GB on PostgreSQL (0.24 GB on TimescaleDB) plus the hourly rollups. The same measurement drew charts in 4–60 ms for 15 minutes to 90 days, and 225 ms for a year of hourly rollups. A write took 0.4 ms.

## Upgrading from the single frame table

Before tiers, history was one Prisma table, `MetricFrame`. The migration `metric_store` moves it into `wizmoni_metrics` as `legacy_frames`. At startup the store copies its rows into the raw tier a batch at a time, turning names into numbers, and then drops it. The rollups are then built from those frames like any others. An earlier single retention value becomes the raw tier's.

## Backing up wizmoni itself

Back up the database together with `AUTH_SECRET`: `pg_dump` for an external database, or the `/data` volume for the built-in one. A `pg_dump` of the whole database includes `wizmoni_metrics`. Add `--exclude-schema=wizmoni_metrics` for a small backup without history.

## When history must go elsewhere

- **Prometheus** — the official NATS exporter (`prometheus-nats-exporter`) can feed Grafana dashboards next to wizmoni.
- **ClickHouse** — for analytics across many systems. Frames would be written in batches, not row by row.

<!-- foot -->
← Previous: [Running on a server](15-docker.md) · [Documentation](README.md) · Next: [Troubleshooting](17-troubleshooting.md) →
<!-- /foot -->
