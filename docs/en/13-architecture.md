<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/13-architecture.md)
<!-- /nav -->

# How the code is organised

wizmoni is one Next.js application with background jobs in the same process. The code is layered so that what can be tested without I/O is.

## Layers

```
src/
  core/       pure logic: NATS derivation, rules, capacity, flows, formats, schemas — no I/O
  services/   I/O: database, collectors, NATS, Google Cloud, Docker, Claude, notifications, scheduler
  features/   screens and server actions, one folder per feature
  app/        routes: pages and API handlers, thin
  shared/     design system, UI primitives, i18n, client helpers
```

`core ← services ← features ← app`, with `shared` beside them. `tests/architecture.test.ts` enforces it: core imports no other layer and no Node, React, Next, Prisma or SDK module; shared never imports services or features; services never import features or routes; a client component never imports server code.

## Important modules

| Module | Role |
|---|---|
| `core/resources/kinds.ts` | The resource kinds, the role each plays (hub, service, endpoint), their settings and secrets, and which relations may join them |
| `core/nats/monitor.ts` | Lenient schemas of the monitoring endpoints |
| `core/nats/derive.ts` | Counters → rates, consumers, connections, projections |
| `core/workers/derive.ts`, `capacity.ts` | Worker instances, joint metrics, capacity estimates |
| `core/apis/derive.ts`, `cloud-run.ts` | API traffic, error shares, concurrency and health; reading a minute of Cloud Run traffic |
| `core/metrics/distribution.ts` | Percentiles from a Cloud Monitoring distribution |
| `core/rules/*` | Rule definitions and their evaluation |
| `core/system/*` | The technology-free system model (adapters per kind → nodes and edges), flow balance, paths, blast radius, single points of failure, load scenarios, and what Claude reads of them |
| `core/redis/*` | INFO parsing, counters → rates, Memorystore's admin and Monitoring readings |
| `core/providers/registry.ts` | Infrastructure providers, the environments they suit and their connection kinds |
| `core/claude/playbook.ts` | Playbook templates: placeholders for the values that change, and filling them in |
| `core/notifications/types.ts` | Notification kinds and their groups, channel filtering, the Slack message |
| `core/flows/*` | Flow schemas, conditions, cron schedules, the autoscale decision |
| `core/agent/protocol.ts` | The paired-machine protocol: pairing codes, the request a machine accepts, the Claude Code command line both sides build |
| `core/claude/*` | Prompts, scopes and their settings, what each model accepts |
| `services/collectors/collect.ts` | One collection: read → derive → frame → state → rules → findings |
| `services/scheduler/runtime.ts` | The background jobs, started from `src/instrumentation.ts` |
| `services/live/*` | The in-memory live cache and the views the screens poll |
| `services/metrics/*` | The metric store: its schema and engine (`schema.ts`), the metric name dictionary (`keys.ts`), writes and tier-aware series (`store.ts`), rollups, retention and status (`maintenance.ts`) |
| `services/insights/findings.ts` | Opening, escalating and resolving findings |
| `services/flows/runner.ts`, `services/backups/runner.ts` | Running flows and backups |
| `services/claude/*` | Context building, the three engines, chats, analyses, playbooks (`playbooks.ts`, which also announces findings), the history of analyses and the periodic review |
| `services/system/model.ts` | The project's system model from the live cache and stored state |
| `services/credentials/*` | Connections: Google Cloud keys, Docker engines and Kubernetes clusters, their tests, and resolving them for a platform |
| `services/db/cursor.ts` | Keyset pagination shared by the inbox, findings, analyses and playbooks |
| `services/agent/*` | Pairing, the machine register and the job queue to paired machines |
| `services/platforms/workers.ts` | One interface over Cloud Run, Kubernetes and Docker for workers and APIs: read, scale, resize |
| `services/apis/traffic.ts` | An API's request figures from its platform, read at most once a minute |
| `services/net/http.ts` | HTTP with a private CA, mutual TLS and authentication, for monitoring, endpoints and APIs |

## Background jobs

`register()` in `src/instrumentation.ts` starts one scheduler per server process unless `WIZMONI_JOBS=off`:

| Job | Every | Does |
|---|---|---|
| Collectors | 1 s tick | Collects each enabled resource when its interval is due, at most 8 at once |
| Flows | 5 s | Runs interval flows that are due |
| Backups | 30 s | Runs policies that are due |
| Rollups | 1 min | Rolls raw frames up into minute rollups and minutes into hourly rollups, from each tier's watermark |
| Periodic review | 1 min check | Starts the assistant's review of one project when its interval has passed |
| Retention | 1 h | Drops metric partitions or chunks past their tier's retention, makes the next partitions, deletes old notifications, sweeps finished agent jobs and unused pairing codes |

Finding-triggered flows and automatic analyses run as hooks when a finding opens or escalates. Schedule-triggered flows are checked with the interval flows and fire on their cron minute.

## Paired machines

The agent (`public/wizmoni-agent.mjs`, served at `/wizmoni-agent.mjs`) talks to four routes: `POST /api/agent/pair` turns a code into a token, `POST /api/agent/hello` is the heartbeat with what the machine reports, `GET /api/agent/jobs` is a long poll that waits up to 25 seconds for work, and `POST /api/agent/jobs/:id` carries output lines with sequence numbers and the result. The queue is the `AgentJob` table, so it works across server processes. `tests/agent-protocol.test.ts` fails if the agent's copy of the protocol drifts from `core/agent/protocol.ts`.

## Live screens

Collections write the latest state and up to an hour of points into an in-memory cache; the screens poll small JSON views every 2.5 seconds and animate between values. History charts read the metric tier that fits their range, and the finer tiers for what is not rolled up yet; see [Where the data lives](16-data.md).

## Text and design

Every visible string is a key in `src/shared/i18n/messages/{en,tr}.json`; the two files have the same keys and placeholders, and numbers in sentences follow the reader's locale. The design system is `src/shared/design-system/wizmoni.css`, with dark and light themes.

<!-- foot -->
← Previous: [Settings, people and security](12-settings-security.md) · [Documentation](README.md) · Next: [Working on wizmoni](14-development.md) →
<!-- /foot -->
