<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/13-architecture.md)
<!-- /nav -->

# How the code is organised

wizmoni is a Next.js application with background jobs in the same process, and beside it an API server: a plain Node.js program over the same core and services. The code is layered so that what can be tested without I/O is.

## Layers

```
src/
  core/       pure logic: NATS derivation, rules, capacity, flows, formats, schemas — no I/O
  services/   I/O: database, collectors, NATS, Google Cloud, AWS, Azure, Docker, Claude, notifications, scheduler
  features/   screens and server actions, one folder per feature
  app/        routes: pages and API handlers, thin
  api/        the API server for the SDK: routes, keys, limits and streams on Node's http, without Next.js
  shared/     design system, UI primitives, i18n, client helpers
```

`core ← services ← features ← app`, with `shared` beside them and `api` next to `app`. `tests/architecture.test.ts` enforces it: core imports no other layer and no Node, React, Next, Prisma or SDK module; shared never imports services or features; services never import features or routes; a client component never imports server code.

## Important modules

| Module | Role |
|---|---|
| `core/resources/kinds.ts` | The resource kinds and their traits (role, clusterable, the relations each starts and accepts, channels, messages, interval), their settings and secrets; a cluster takes the traits of its members |
| `core/nats/monitor.ts` | Lenient schemas of the monitoring endpoints |
| `core/nats/derive.ts` | Counters → rates, consumers, connections, projections |
| `core/workers/derive.ts`, `capacity.ts` | Worker instances, joint metrics, capacity estimates |
| `core/apis/derive.ts`, `cloud-run.ts`, `cloud-traffic.ts` | API traffic, error shares, concurrency and health; reading a minute of traffic from Cloud Run and from AWS and Azure |
| `core/metrics/distribution.ts` | Percentiles from a Cloud Monitoring distribution |
| `core/rules/*` | Rule definitions and their evaluation |
| `core/rules/forecast.ts` | Least-squares trends over the history and the time until a limit, for the forecast rules |
| `core/hosts/*` | Where a server runs (a machine, container or managed service of a cloud, Kubernetes, Docker), what that host can give (logs, revisions, rollouts, snapshots, definitions, cert-manager) and masking of environment values |
| `core/aws/*`, `core/azure/*`, `core/gcp/*` | What each service of a cloud answers, read into the same shapes: instances with their state and usage, managed databases and caches, machines; log lines, sizes and addresses |
| `core/cloud/rights.ts` | The rights a connection needs, area by area, and the policy or role that grants them; the only place where they are written down |
| `core/discovery/model.ts` | What looking for resources may find in each kind of connection, and which resource a find becomes |
| `core/cloudsec/*` | Cloud security without I/O: the rules (`gcp.ts`, `aws.ts`, `azure.ts`), firewall doors, recent changes and the repairs with their undoing |
| `core/clusters/derive.ts` | Merging members into a cluster: leader-first stream and consumer reads with failover, merged connections, client load apart from route and gateway chatter, quorum |
| `core/clickhouse/derive.ts` | ClickHouse readings → rates without wizmoni's own queries, parts, merges, replication |
| `core/postgres/*` | PostgreSQL readings → rates without wizmoni's own transactions, connections, wraparound, replication; the read-only statement check, log parsing and restore commands |
| `core/explorer/catalog.ts` | Every Explorer question: its parameters, role, audit, scope (shared or per member) and when a resource offers it; message bodies decoded as JSON, text or hex |
| `core/logs/query.ts` | The log query, levels read from lines, Cloud Logging filters, Docker stream demultiplexing, links to the Logs Explorer |
| `core/certs/*`, `core/revisions/split.ts` | Which addresses of a resource speak TLS; checking a traffic split |
| `core/topology/layout.ts` | The map's geometry: facing sides, curved routes, fanned parallel links, grid snapping and saved positions |
| `core/insights/links.ts` | What a finding opens: its logs window, its Explorer question and the page that fixes it |
| `core/backups/*` | Backup strategies per kind and host, targets and retention; safe quoting and the ClickHouse backup and restore statements |
| `core/system/*` | The technology-free system model (adapters per kind → nodes and edges), flow balance, paths, blast radius, single points of failure, load scenarios, and what Claude reads of them |
| `core/redis/*` | INFO parsing, counters → rates, Memorystore's admin and Monitoring readings |
| `core/providers/registry.ts` | Infrastructure providers, the environments they suit and their connection kinds |
| `core/claude/playbook.ts` | Playbook templates: placeholders for the values that change, and filling them in |
| `core/notifications/types.ts` | Notification kinds and their groups, channel filtering, the Slack message |
| `core/flows/*` | Flow schemas, conditions, cron schedules, the autoscale decision |
| `core/botflow/*` | WhatsApp flows of bots: the step kinds and their schema (`model.ts`), the engine that plays one person's run without I/O (`engine.ts`), the messages and templates it writes (`message.ts`, `templates.ts`), the checks against WhatsApp's limits (`check.ts`), the trial (`sim.ts`), the map (`layout.ts`) and the plan Claude returns (`plan.ts`) |
| `core/bots/storage.ts`, `core/bots/stores/*` | Where a bot keeps its conversations: how long, the tables and statements for a PostgreSQL or ClickHouse of your own, and the ClickHouse that comes with wizmoni |
| `core/bots/amounts.ts`, `services/bots/amounts.ts` | Counting conversations and messages: exactly while there are few, estimated by PostgreSQL when there are very many |
| `core/dashboards/*` | Dashboards without I/O: the widgets and their settings (`model.ts`), moving and resizing on the grid (`layout.ts`), tables with search, filters and pages (`table.ts`), and what Claude may change on a board (`plan.ts`, `plan-changes.ts`) |
| `core/documents/*`, `core/drawing/*`, `core/files/*` | Documents before they have a format (blocks from Markdown, workbooks, slides); charts and diagrams as shapes, SVG and pixels; the kinds of files, how each is shown and what it can be downloaded as |
| `core/security/*` | Security without I/O: the checks (`checks.ts`), your own checks (`own-checks.ts`, `nuclei.ts`), the steps that close a problem (`guides/`), the results of other tools (`imports/`), the reports (`report/`), attacks read from logs (`attacks.ts`), who is never blocked (`block-refusal.ts`), and the public lists it compares with (`data/`) |
| `core/proxies/blocking/*` | The lines that refuse addresses in nginx, HAProxy, Apache, Traefik and Caddy, and where they go in Kubernetes |
| `core/agent/protocol.ts` | The paired-machine protocol: pairing codes, the request a machine accepts, the Claude Code command line both sides build |
| `core/claude/*` | Prompts, scopes and their settings, what each model accepts |
| `core/auth/claims.ts`, `roles.ts` | The areas and their four levels, what each role starts with, one person's exceptions, and who may change whom |
| `core/projects/traits.ts` | The project types (cloud, on-premises, hybrid) and what each one opens; screens ask for a trait, not for a type |
| `core/onprem/*` | On-premises customers without I/O: versions and their order (`version.ts`), the release manifest and its checks (`release.ts`), licences and their dates (`licence.ts`, `dates.ts`), which version an installation may install next (`upgrade.ts`), what each kind of access allows (`access.ts`), the report of a server (`report.ts`), the script's name, folder and commands on a server (`tool.ts`), what needs attention (`attention.ts`) and the e-mails to customers (`mail.ts`) |
| `core/remote/*` | Remote access without I/O: the permissions, the state an agent reports, the private addresses of its services and which resources they become (`model.ts`, `drafts.ts`) |
| `core/sdk/*` | The SDK in the console without I/O: which versions there are (`versions.ts`), the sections, groups and parts one describes (`manifest.ts`), the messages to its simulator and the page it runs in (`protocol.ts`), the code for every technology (`integrate/`), comparing versions (`compare.ts`) and what Claude may change (`design.ts`) |
| `core/machines/derive.ts` | A machine's readings: processor, memory, disks and containers |
| `core/environments/*` | The kinds of values and what is checked in each, reading and writing `.env` files, which names each target accepts, and the difference between an environment and a target |
| `core/appearance/looks.ts` | The console's themes and where each puts the menu |
| `services/collectors/collect.ts` | One collection: read → derive → frame → state → rules → findings |
| `services/scheduler/runtime.ts` | The background jobs, started from `src/instrumentation.ts` |
| `services/live/*` | The in-memory live cache and the views the screens poll |
| `services/metrics/*` | The metric store: its schema and engine (`schema.ts`), the metric name dictionary (`keys.ts`), writes and tier-aware series (`store.ts`), rollups, retention and status (`maintenance.ts`) |
| `services/insights/findings.ts` | Opening, escalating and resolving findings |
| `services/flows/runner.ts`, `services/backups/runner.ts` | Running flows and backups |
| `services/claude/*` | Context building, the three engines, chats, analyses, playbooks (`playbooks.ts`, which also announces findings), the history of analyses and the periodic review |
| `services/claude/sandbox.ts`, `exports.ts` | Running code at Anthropic and bringing the files over; any of Claude's texts as a document |
| `services/documents/*` | Writes PDF, Word, PowerPoint, Excel, web pages and PNG by itself, with its own fonts and no other program |
| `services/files/*` | Files people attach and files Claude makes: what they are, the text in them, and who may open them |
| `services/security/*` | Scans and what they read (`scans.ts`, `gather.ts`, `project-gather.ts`, `site-reads.ts`, `port-reads.ts`), the attack watch (`watch.ts`), imports and reports, and blocking: the places (`block-places.ts`) with one driver per kind (`places/`) |
| `services/bots/stores/*` | Copying a bot's conversations to your own database and reading them back from there |
| `services/system/model.ts` | The project's system model from the live cache and stored state |
| `services/credentials/*` | Connections: Google Cloud, AWS and Azure, Docker engines and Kubernetes clusters, their tests, and resolving them for a platform |
| `services/aws/*`, `services/azure/*`, `services/gcp/*` | The clients of the three clouds, without their SDKs: tokens and signatures, paging, and one file per service |
| `services/cloud/*` | The accounts and subscriptions a project reaches, what runs in them for the savings scan, snapshots, and who changed what |
| `services/discovery/*` | Looks through a connection for what runs there |
| `services/cloudsec/*` | Reads the security of a cloud account part by part, so that one refused right hides one part only; carries out repairs (`repairs/`) and keeps what is needed to undo them |
| `services/db/cursor.ts` | Keyset pagination shared by the inbox, findings, analyses and playbooks |
| `services/agent/*` | Pairing, the machine register and the job queue to paired machines |
| `services/platforms/workers.ts` | One interface over Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes and Docker for workers and APIs: read, scale, resize |
| `services/apis/traffic.ts` | An API's request figures from its platform, read at most once a minute |
| `services/net/http.ts` | HTTP with a private CA, mutual TLS and authentication, for monitoring, endpoints and APIs |
| `services/hosts/*` | Reaching a resource and its cluster members with their secrets and platform connection; the tabs a resource offers |
| `services/explorer/*` | Answering Explorer questions per technology (NATS, Redis, ClickHouse, PostgreSQL, platforms), checking the role and writing the audit entry |
| `services/logs/read.ts` | Reading logs from Cloud Logging, CloudWatch, Log Analytics, Kubernetes, Docker, ClickHouse and PostgreSQL, merged across cluster members |
| `services/revisions/*`, `services/certs/*` | Cloud Run revisions and splits, Kubernetes rollouts, the versions of ECS, Lambda, Container Apps and App Service; certificate checks and cert-manager renewals |
| `services/clickhouse/*` | The ClickHouse HTTP client and its collection |
| `services/postgres/*` | The PostgreSQL client (TLS modes, read-only transactions), its collection and `pg_dump` backups |
| `services/backups/strategies.ts` | Each backup strategy's plan (dry run) and run |
| `services/claude/log-tools.ts` | The assistant's `search_logs` tool |
| `services/insights/rule-data.ts` | Backup policies and relations given to the rules, cached per project |
| `services/notifications/changes.ts` | Notifications for changes made from wizmoni (traffic, rollouts, certificates) |
| `features/bots/whatsapp/*` | Incoming WhatsApp messages: the webhook, one person's messages in order, playing flows and waking the ones that wait (`flow-timers.ts`, every 5 seconds) |
| `services/environments/*` | Values and their versions, the secret stores (built in, Google Secret Manager, AWS Secrets Manager and Parameter Store, Azure Key Vault, Vault), one file per kind of target, approvals, showing a value, the keys servers fetch with, and the hourly comparison |
| `services/onprem/*` | Products, signing keys, releases, installations, licences and upgrades; the check-in of servers (`checkin.ts`), image logins (`registry.ts`), packages for closed networks (`package.ts`), the approval page and the reminders (`watch.ts`) |
| `services/remote/*` | Remote access: the encrypted channel (`wire.ts`), the streams inside it (`tunnel.ts`), opening, confirming and ending (`links.ts`), who is asking (`context.ts`), services, logs, commands and the console |
| `services/sdk/*` | Keys for two hours to try a real bot (`trial.ts`), passing a call on to the API server (`relay.ts`), saved setups and what Claude designs |
| `features/sdk/*` | The SDK in the console: the overview (`home.tsx`), a page for each section (`section.tsx`) and the studio of a part, all drawn from the manifest of the version, so a new section needs no new page. What a section is used with, such as a bot, is registered in `pickers.tsx` and in `services/sdk/subjects.ts`. The browser fetches a version from the CDN of npm (`lib/load.ts`) and steers its simulator over one port (`lib/session.ts`) |
| `services/net/dial.ts` | The one place where a connection to an `….agent.internal` address goes through the agent; the clients of every kind use it |
| `public/onprem-server.sh`, `public/onprem-release.sh` | The script on a customer's server and the script for the CI that signs releases: POSIX shell with `openssl`, no installation. They are handed out under any name, so neither may rely on its own, and neither names wizmoni. `tests/onprem-tool.test.ts` runs both against a stub Docker and systemd |
| `public/onprem-access.mjs` | The agent on a customer's server: one file for Node.js without dependencies. It enforces what the customer allows; the script on the server knows its hash (`AGENT_SHA256`), so a change to it needs the new hash there. `tests/onprem-access-tool.test.ts` and `tests/remote-*.test.ts` cover both sides |
| `public/wizmoni-sdk/*` | The version of the SDK that comes with wizmoni. `npm run sdk:pull` writes these files and their hashes in `core/sdk/bundled.ts`; do not edit them |
| `proxy.ts` | Outside the layers: runs before each screen request and passes the page's path on, so that a signed-out visitor returns to it after signing in (`core/auth/return-path.ts` decides which paths are safe); the API, assets, status pages and sign-in skip it |

## Background jobs

`register()` in `src/instrumentation.ts` starts one scheduler per server process unless `WIZMONI_JOBS=off`:

| Job | Every | Does |
|---|---|---|
| Collectors | 1 s tick | Collects each enabled resource when its interval is due, at most 8 at once |
| Flows | 5 s | Runs interval flows that are due |
| Backups | 30 s | Runs policies that are due |
| Rollups | 1 min | Rolls raw frames up into minute rollups and minutes into hourly rollups, from each tier's watermark |
| Periodic review | 1 min check | Starts the assistant's review of one project when its interval has passed |
| Security scans | 30 s check | Starts the scan plans whose time has come |
| Attack watch | 30 s check | Reads the access logs of each project when its interval has passed |
| Blocking | 1 min | Lifts blocks whose time is up, and looks after each place about every five minutes |
| Security inventory | 1 h | Refreshes keys, certificates and accepted risks; the open ports once a day |
| Costs | 10 min check, 1 h | Reads the bills whose time has come (Google Cloud and Azure every 6 hours, AWS once a day), compares them with the budgets, and looks for savings once a day |
| Conversation storage | 15 s, 10 min check | Copies conversations to the databases of bots, and deletes what is past its time |
| On-premises customers | 1 min | Closes upgrades whose window or time has passed, notices servers that stopped reporting and agents that are away, and sends the licence reminders that are due |
| Environment targets | 10 min check | Compares each target that was last compared about an hour ago with what wizmoni sent to it |
| Retention | 1 h | Drops metric partitions or chunks past their tier's retention, makes the next partitions, deletes old notifications, security scans, attacks and ended blocks, sweeps finished agent jobs and unused pairing codes |

Finding-triggered flows and automatic analyses run as hooks when a finding opens or escalates. Schedule-triggered flows are checked with the interval flows and fire on their cron minute.

## Paired machines

The agent (`public/wizmoni-agent.mjs`, served at `/wizmoni-agent.mjs`) talks to four routes: `POST /api/agent/pair` turns a code into a token, `POST /api/agent/hello` is the heartbeat with what the machine reports, `GET /api/agent/jobs` is a long poll that waits up to 25 seconds for work, and `POST /api/agent/jobs/:id` carries output lines with sequence numbers and the result. The queue is the `AgentJob` table, so it works across server processes. `tests/agent-protocol.test.ts` fails if the agent's copy of the protocol drifts from `core/agent/protocol.ts`.

## Servers of on-premises customers

Everything a customer's server or your CI may call is under `/api/onprem/`, so a separate domain can pass on that path alone. No route there needs a session:

| Route | Called by | Does |
|---|---|---|
| `POST enroll` | A server, with a one-time code | Connects the server and returns its token and the public keys |
| `POST check` | A server, with its token | Takes its report and answers with the licence, the version it may install and an approved upgrade |
| `GET licence`, `POST registry` | A server | The current licence; a login for the image registry |
| `GET releases/:version/:file` | A server | The manifest, its signature and the file package of a release it may install |
| `POST runs`, `POST runs/:id` | A server | Opens an upgrade when it is its turn; reports each step and the result |
| `POST releases` | CI, with the publishing token | Adds a signed release as a draft |
| `GET tool/server/:name`, `GET tool/release/:name`, `GET tool/onprem-access.mjs` | Anyone | The two shell scripts under the name asked for, and the agent. They hold nothing secret |
| `GET`, `POST approvals/:token` | The customer's contact | The page that approves or declines a maintenance window |
| `POST access/enroll`, `POST access/close` | The script on the server, with the server's token | Exchanges the public keys of a remote access; ends it |
| `POST access/hello`, `pull`, `push`, `leave` | The agent | Starts the encrypted channel, waits for requests, sends answers, says goodbye |

A token is stored as an HMAC and opens one server or one product. Servers verify licences and releases with public keys only.

The channel of a [remote access](44-remote-access.md) lives in the memory of one server process. `access/pull` is a long poll that waits up to 25 seconds; everything in it is encrypted between the agent and wizmoni, and every stream inside it has its own flow control. A client reaches a service at the customer by its private address, such as `postgres://orders-db.<key>.agent.internal:5432`; no other code has to know that an agent is in between.

## Live screens

Collections write the latest state and up to an hour of points into an in-memory cache; the screens poll small JSON views every 2.5 seconds and animate between values. History charts read the metric tier that fits their range, and the finer tiers for what is not rolled up yet; see [Where the data lives](16-data.md).

## Text and design

Every visible string is a key in `src/shared/i18n/messages/{en,tr}.json`; the two files have the same keys and placeholders, and numbers in sentences follow the reader's locale. The design system is `src/shared/design-system/wizmoni.css`, with a dark and a light color mode. The other [themes](12-settings-security.md#themes) are in `looks.css` beside it: each one sets the variables of the design system for both modes under `[data-look='…']` and adds the few shapes that make it different, so a screen written with the shared classes and variables looks right in every theme.

<!-- foot -->
← Previous: [Settings, people and security](12-settings-security.md) · [Documentation](README.md) · Next: [Working on wizmoni](14-development.md) →
<!-- /foot -->
