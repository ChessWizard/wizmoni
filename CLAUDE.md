# wizmoni — development instructions

## What this is

A self-hosted console for monitoring and operating the resources a system runs on (today NATS servers, workers, APIs, Redis, ClickHouse, endpoints and clusters of servers, as kinds with declared traits), acting on their metrics, and asking Claude about the system whenever wanted. It collects, derives rates and queues, raises findings, plans capacity, runs flows (autoscaling among them), backs up every kind that holds data, answers Explorer questions and reads logs where each resource runs, notifies the inbox and Slack, and talks to Claude with live context. Nothing may assume NATS is present: code reads a kind's traits, not its name.

Read `docs/en/01-overview.md` first, then `docs/en/13-architecture.md` for the code layout and `docs/en/14-development.md` for the commands and conventions. The user-facing documentation is the specification; keep it true when behaviour changes.

## Hard rules

1. **Layers.** `core ← services ← features ← app`, with `shared` beside them and `api` (the API server of the SDK, plain Node.js without Next.js or React) next to `app`. `core` is pure: no I/O and no Node, React, Next, Prisma or SDK imports. `shared` never imports `services` or `features`. A `'use client'` file never imports server code (type-only imports are fine). `tests/architecture.test.ts` enforces this.
2. **No invented numbers.** Every rate, projection and requirement comes from measured counters times explicit factors. When something is not known — a pull consumer's instances, a per-instance rate from an idle worker — say so (`null`, *lower bound*) instead of guessing.
3. **The database holds only what wizmoni owns.** Never copy message bodies, stream contents, subject lists, keys, query results, log lines or cloud state into PostgreSQL; read them live. Reading contents is audited with what was asked, never what came back.
4. **Secrets.** Store them encrypted with `encryptSecret` / `encryptJson`, never send them back to the browser (the one exception: a secret of an environment that allows it, shown to a person who may configure secrets after they type their password, `services/environments/reveal.ts`), never put them on a command line (`services/shell/exec.ts` takes them through the environment and masks them in shown commands) and never log them. Server action arguments are not logged (`logging.serverFunctions: false`).
5. **No outbound request except the ones configured:** the resources themselves (NATS, Redis, ClickHouse, endpoints, their TLS addresses), the Google Cloud, AWS and Azure APIs of the project's credentials, the Kubernetes API servers and Docker engines of its connections, backup targets, Slack and flow webhooks, the WhatsApp provider of a bot's numbers (Meta or Gateway) and the addresses in the request steps of its WhatsApp flows, and Anthropic for the API engine. The only one a browser makes to somebody else: whoever opens the SDK section reads the published files of `@wizmoni/sdk` from the CDN of npm (`SDK_ADDRESSES` in `src/core/sdk/versions.ts`). No telemetry.
6. **Outward actions are explicit.** Scaling, deleting and anything that changes a system outside wizmoni goes through a confirmation that names what changes, and is written to the audit log. New flows start disabled and in dry run.
7. **Every visible string is a catalogue key** in `src/shared/i18n/messages/{en,tr}.json` with the same keys and placeholders in both. Whole sentences with named placeholders; never fragments joined in code. Keys chosen at runtime (rule texts, reasons, notification titles) must exist too: `tests/i18n.test.ts` checks them.
8. **Times on screen go through `useFormat()`**, which hydrates with the server's clock and time zone; never call `Date.now()` or `toLocaleString()` while rendering a client component.
9. **Errors shown to people go through `describeError()`**, which adds the cause `fetch` hides.

## Commands

```bash
npm run dev          # http://localhost:3200
npm run check        # typecheck, lint, tests and a production build
npm run api:dev      # the API server on http://localhost:3201
npm run api:openapi  # after changing src/core/api (routes or contract)
npm run docs:nav     # after adding or renaming a documentation section
npm run demo:nats    # demo traffic against docker-compose.dev.yml's NATS
```

Background jobs keep the code they started with: restart `npm run dev` after changing collectors, rules, flows or backups.

## When you change behaviour

- Update the affected pages in both `docs/en` and `docs/tr`, then run `npm run docs:nav`.
- Add or update tests next to the change; the suite must stay green.
- `src/core/api/contract.ts` is a public promise to the SDK: add optional fields freely, never rename or remove one within `/v1`.
- `public/wizmoni-sdk/*` and `src/core/sdk/bundled.ts` are written by `npm run sdk:pull`; what the SDK section shows comes from the manifest of each SDK version, so a new setting or call is described in the SDK, not here.
- A schema change needs a migration (`npm run db:dev -- --name <what>`).
- Commit, push or open pull requests only when asked.
