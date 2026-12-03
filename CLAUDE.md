# wizmoni — development instructions

## What this is

A self-hosted console for monitoring and operating the resources a system runs on (today NATS servers, workers, APIs, Redis and endpoints, as kinds with roles), acting on their metrics, and asking Claude about the system whenever wanted. It collects, derives rates and queues, raises findings, plans capacity, runs flows (autoscaling among them), backs NATS up, notifies the inbox and Slack, and talks to Claude with live context.

Read `docs/en/01-overview.md` first, then `docs/en/13-architecture.md` for the code layout and `docs/en/14-development.md` for the commands and conventions. The user-facing documentation is the specification; keep it true when behaviour changes.

## Hard rules

1. **Layers.** `core ← services ← features ← app`, with `shared` beside them. `core` is pure: no I/O and no Node, React, Next, Prisma or SDK imports. `shared` never imports `services` or `features`. A `'use client'` file never imports server code (type-only imports are fine). `tests/architecture.test.ts` enforces this.
2. **No invented numbers.** Every rate, projection and requirement comes from measured counters times explicit factors. When something is not known — a pull consumer's instances, a per-instance rate from an idle worker — say so (`null`, *lower bound*) instead of guessing.
3. **The database holds only what wizmoni owns.** Never copy message bodies, stream contents, subject lists or cloud state into PostgreSQL; read them live.
4. **Secrets.** Store them encrypted with `encryptSecret` / `encryptJson`, never send them back to the browser, never put them on a command line (`services/shell/exec.ts` takes them through the environment and masks them in shown commands) and never log them. Server action arguments are not logged (`logging.serverFunctions: false`).
5. **No outbound request except the ones configured:** the NATS servers, the Google Cloud APIs of the project's credentials, the Docker socket, Slack and flow webhooks, and Anthropic for the API engine. No telemetry.
6. **Outward actions are explicit.** Scaling, deleting and anything that changes a system outside wizmoni goes through a confirmation that names what changes, and is written to the audit log. New flows start disabled and in dry run.
7. **Every visible string is a catalogue key** in `src/shared/i18n/messages/{en,tr}.json` with the same keys and placeholders in both. Whole sentences with named placeholders; never fragments joined in code. Keys chosen at runtime (rule texts, reasons, notification titles) must exist too: `tests/i18n.test.ts` checks them.
8. **Times on screen go through `useFormat()`**, which hydrates with the server's clock and time zone; never call `Date.now()` or `toLocaleString()` while rendering a client component.
9. **Errors shown to people go through `describeError()`**, which adds the cause `fetch` hides.

## Commands

```bash
npm run dev          # http://localhost:3200
npm run check        # typecheck, lint, tests and a production build
npm run docs:nav     # after adding or renaming a documentation section
npm run demo:nats    # demo traffic against docker-compose.dev.yml's NATS
```

Background jobs keep the code they started with: restart `npm run dev` after changing collectors, rules, flows or backups.

## When you change behaviour

- Update the affected pages in both `docs/en` and `docs/tr`, then run `npm run docs:nav`.
- Add or update tests next to the change; the suite must stay green.
- A schema change needs a migration (`npm run db:dev -- --name <what>`).
- Commit, push or open pull requests only when asked.
