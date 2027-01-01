<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/14-development.md)
<!-- /nav -->

# Working on wizmoni

The commands, the rules the code keeps, and how to add a rule, a flow action or a whole new kind of resource.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Development server on port 3200 |
| `npm run typecheck` | TypeScript, strict |
| `npm run lint` | ESLint with the Next.js and React rules |
| `npm test` | Vitest: unit, architecture, i18n and documentation tests |
| `npm run check` | All of the above and a production build |
| `npm run db:dev` | Create a migration after changing `prisma/schema.prisma` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Browse the database |
| `npm run api:dev` | API server on port 3201, rebuilt when the code changes |
| `npm run api:openapi` | Rewrite `docs/openapi.json` after changing a route or the contract |
| `npm run sdk:pull -- <version or folder>` | Bring the SDK that comes with wizmoni up to date, from npm or from a built checkout of `wizmoni-sdk` |
| `npm run docs:nav` | Rewrite the documentation navigation and indexes |
| `npm run security:data` | Rewrite the lists security scans compare with, from their public sources: known vulnerabilities, JavaScript libraries, the networks of CDNs and the texts of standards. A name after `--` renews only that list: `vulnerabilities`, `libraries`, `fronts` or `standards`. [Third-party notices](../../THIRD-PARTY-NOTICES.md) names the sources |
| `npm run demo:nats` | Demo traffic against the development NATS |
| `npm run demo:acme -- ../wizmoni-sdk` | Open the sample shop Acme: a project, the bot Lumi with its web chat, and the keys for the shop that comes with the SDK. `--language tr` does it in Turkish ([A real shop to look at](49-sdk.md#a-real-shop-to-look-at)) |
| `npm run docs:tour -- --project <slug>` | Record the GIFs of the documentation (`docs/assets/<clip>-en.gif`, `-tr.gif`), one per big feature, from the running console with the Chrome on this machine, signed in as `WIZMONI_TOUR_EMAIL` / `WIZMONI_TOUR_PASSWORD`. Each clip is recorded in the light theme and in the dark one (`<clip>-en-dark.gif`); pages show the light one, and the dark one to readers whose GitHub is dark. `--clips security,bots`, `--languages tr` and `--themes dark` record only those. The clips and the names of the sample systems they need are in `scripts/tour-clips.mjs`, those of the SDK in `scripts/tour-sdk.mjs`. These film the project of `demo:acme` and its running shop, whose address you give with `--shop http://localhost:4330`, in the language the shop speaks; without the shop they are left out. All of them click for real, so film a project with sample data only, never real systems |

## Rules of the code

- Respect the layers in [How the code is organised](13-architecture.md); the architecture test fails otherwise.
- Every visible string is a catalogue key in both languages, a whole sentence with named placeholders. Never join fragments in code. Runtime keys (rule texts, reasons, notification titles) are covered by `tests/i18n.test.ts`.
- Never store message bodies or stream contents. Never log secrets; server action arguments are not logged (`logging.serverFunctions` is off).
- Times shown on screen go through `useFormat()`, which hydrates with the server's clock and time zone and then switches to the browser's.
- A failure shown to people goes through `describeError()`, which surfaces the reason `fetch` hides.

## Adding a rule

1. Define it in the rules file of its kind (`nats-rules.ts`, `redis-rules.ts`, `clickhouse-rules.ts`, `worker-rules.ts`…), or in `cluster-rules.ts`, `cert-rules.ts` or `backup-rules.ts` for rules that are not about one kind: key, `appliesTo` (a kind, `cluster`, or `any` for something every kind can have), `scope` (`channel` for stream and consumer rules, which a cluster runs once on its leaders' numbers), category, defaults, number of fixes and `evaluate`. A rule that predicts reaching a limit uses `forecastTo` from `forecast.ts`.
2. Add it to the exported list.
3. Add `rule.<key>.title`, `.message`, `.about` and `.fix.1…n` to both catalogues; the message may use the hit's params and `{resource}`.
4. When an Explorer question shows its subject, map the rule to it in `src/core/insights/links.ts`, so the finding opens it.
5. Add a test in `tests/rules.test.ts` or `tests/insights-rules.test.ts`.

## Adding a resource kind

A kind declares its traits, and the map, relations, live views, rules, the Explorer, backups and Claude's context follow from them. The compiler lists every place a new kind must be handled: each switch over kinds ends in `assertNever`. ClickHouse is the worked example of a store added end to end.

1. `src/core/resources/kinds.ts`: add it to `RESOURCE_KINDS` with its `KIND_TRAITS` — role, whether it can be grouped in a cluster (then also `CLUSTERABLE_KINDS`), the relations it starts and accepts, channels, readable messages and its interval — a config schema and a secret schema (with `SECRET_FIELDS`). A server kind spreads `serverHostFields` to get **Runs on**, and with it logs, platform questions, snapshots and definition backups.
2. A pure derivation in `src/core/<kind>/derive.ts` and its metrics in `src/core/metrics/flatten.ts`.
3. A collector in `src/services/<kind>/` and its branch in `collectByKind` (`src/services/collectors/collect.ts`).
4. Its node in `src/core/system/adapters.ts`, its headline and sparklines in `src/services/live/views.ts`, its summary in `src/services/claude/context.ts`, rules in `src/core/rules/`.
5. What it can be asked: questions in `src/core/explorer/catalog.ts` answered in `src/services/explorer/`; its TLS addresses in `src/core/certs/targets.ts`; its own logs, if the host does not have them, in `src/services/logs/read.ts`; its backup strategies in `strategiesFor` (`src/core/backups/types.ts`) and `src/services/backups/strategies.ts`.
6. If it can form clusters, how members merge in `src/core/clusters/derive.ts`.
7. Form fields in `features/resources/components/resource-form.tsx`, a screen, an icon in `KIND_ICON`, and the `kind.*` texts.
8. How it is recognised on a server: its images, names, settings and ports in `src/core/resources/recognize.ts`, and in `public/onprem-access.mjs` when the access agent has to open a door of its own for it.
9. What the security scan checks on it: its checks in `src/core/security/checks.ts` ([below](#adding-a-security-check)), and its log for the attack watch, when it has one.

The endpoint and API kinds are smaller examples; the API kind also shows a kind that shares a role with another (`canSwitchKind`, `src/core/resources/convert.ts`).

## Adding a security check

1. Add a line to `SECURITY_CHECKS` in `src/core/security/checks.ts`: the key, the area, the kinds it runs on (or `project`), the depth, the OWASP risk, the worst severity and the number of short fixes.
2. Decide it in a pure function beside its relatives (`stores.ts`, `sites.ts`, `runtime.ts`, `cloud.ts`, `repositories.ts`), and read what it needs in `src/services/security/gather.ts` for a resource or `project-gather.ts` for the whole project, which list the keys they answer. What cannot be read ends as *Could not be read*, never as passed.
3. Add its texts: `scan.check.<key>` says the good state, `rule.<key>.title`, `.message`, `.about` and `.fix.1…n` the problem.
4. Write the steps that close it in `src/core/security/guides/`, with lines for every place it can occur, and name its standards in `references.ts`.
5. Test what it decides. `tests/security-guides.test.ts` fails while a check has no steps, and reads every line of the guides as shell, YAML, SQL or proxy configuration.

## Adding a permission

Everything a person can open or do is a permission in `src/core/auth/features.ts`: a dotted key under its area with the level that brings it, such as `resources.explorer.sql`. A key below another one closes with it. Add the key, its texts (`claims.feature.*` for the name, `claims.featureHint.*` for the explanation behind the question mark), and ask for it where it counts: `requireFeature` in the server action or page, `apiFeature` in the route, and `useAllowed()` in the component only to hide the button. `tests/access-features.test.ts` and `tests/security.test.ts` find missing texts and unguarded actions.

## Adding a flow action

Extend `actionSchema` in `src/core/flows/types.ts`, plan it in `planAction` (`src/services/flows/runner.ts`), add the editor fields in `features/flows/components/flow-editor.tsx` and the `flow.action.*`, `flow.actionHint.*` and `flow.reason.*` texts.

## Changing the agent

The agent is plain JavaScript with no dependencies, served from `public/`. Change `core/agent/protocol.ts` and the agent together, raise `AGENT_VERSION` in the agent and `CURRENT_AGENT_VERSION` in the protocol so machines are told to `update`, and raise `AGENT_PROTOCOL_VERSION` only for a change an older agent would get wrong. To try it without a real Claude account, pin a stub with `use claude <path>` and run the agent with `HOME` pointing at a scratch folder.

## Development caveats

- Background jobs keep the code they started with; restart `npm run dev` after changing collectors, rules, flows or backups.
- `experimental.mcpServer` is off: Next.js copies browser logs into `.next/dev/logs`, and the dev watcher turns each write into a page reload.
- `WIZMONI_DIST=.next-build npm run build` builds into another folder while the development server runs.
- The metric store's PostgreSQL test runs when `WIZMONI_TEST_DATABASE_URL` names a database it may wipe, for example a `wizmoni_test` database in the development PostgreSQL: `WIZMONI_TEST_DATABASE_URL=postgresql://…/wizmoni_test npx vitest run tests/metric-store.pg.test.ts`. Add `WIZMONI_TEST_METRICS_ENGINE=timescaledb` to run it on a server with TimescaleDB.
- The same variable runs the other database tests. One of them keeps a bot's conversations in a second schema of that PostgreSQL, and in ClickHouse too when you add `WIZMONI_TEST_CLICKHOUSE_URL=http://user:password@localhost:8123`: `npx vitest run tests/bot-stores.pg.test.ts`. It creates its own schema and database and removes them again.
- The `wizmoni_metrics` schema is created by the metric store, not by Prisma, so its runtime partitions never show up as migration drift.

<!-- foot -->
← Previous: [How the code is organised](13-architecture.md) · [Documentation](README.md) · Next: [Running on a server](15-docker.md) →
<!-- /foot -->
