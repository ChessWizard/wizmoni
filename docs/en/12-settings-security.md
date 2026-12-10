<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/12-settings-security.md)
<!-- /nav -->

# Settings, people and security

Who can do what, what the console-wide settings hold, and how secrets, sessions and paired machines are protected.

## Roles

| Role | Can |
|---|---|
| Viewer | Read every screen |
| Operator | Also acknowledge findings, run flows and backups, scale workers, ask Claude, read logs and contents in the Explorer (messages, keys, SQL, query texts), change traffic splits and rollouts, renew certificates |
| Admin | Also change projects, resources and clusters, relations (moving them to a cluster too), the saved map layout, rules, flows, backups, channels, credentials, settings — and people |
| Owner | Like admin; cannot be removed or demoted |

Admins add people under **Settings → People** with a role and an initial password, give roles up to their own (never owner), disable accounts (which ends their sessions) and set new passwords. Everyone can change their own password under **My account**. Passwords are at least 10 characters and stored with scrypt.

## Console settings

**Settings** is split into tabs; each person sees the ones their role allows.

- **General** — the target utilisation capacity estimates aim at (70%), how long notifications are kept, and the **branding**: the console's name, description, logo and favicon, dropped or chosen from your computer (PNG, JPEG, WebP, SVG or ICO, up to 1 MB) and kept in wizmoni's data folder (`/data` in the container) rather than linked from elsewhere, shown in the side bar, on the sign-in page and in the browser tab.
- **People** (admins) — the accounts with their roles, and **invitations**: an admin enters an address, a name and a role and gets a link that works once, for seven days, to set up that account with its own password. A newer invitation to the same address replaces the older; any can be withdrawn. Accounts can also be created with an initial password, disabled (which ends their sessions) or given a new password.
- **Claude assistant** — the engine, model and effort of each scope (chat, on-demand analysis, automatic analysis, periodic review), when the background scopes run, server-side fallback, and the API key. See [The Claude assistant](11-assistant.md).
- **My machines** — each person's own paired computers, which run Claude Code for them.
- **Data** — how long every collection, the minute rollups and the hourly rollups are kept, and what the metric store holds. See [Where the data lives](16-data.md).
- **My account** — name and password, and the **theme** (light, dark or the system's) and **language**. Theme and language belong to the browser: they are kept in that browser only and change nothing for anyone else.

## Secrets

`AUTH_SECRET` signs session cookies and encrypts every stored secret with AES-256-GCM: NATS tokens, passwords, NKey seeds and `.creds` files, TLS private keys, Kubernetes tokens, endpoint credentials, SFTP private keys and backup passphrases, Google Cloud key files, Slack webhook URLs and the Anthropic API key. Secrets are never sent back to the browser; forms show that one is stored and keep it when left empty. Back up `AUTH_SECRET` with the database: without it stored secrets cannot be read.

## Paired machines

A pairing code is eight characters, single-use and valid for ten minutes; it buys the machine a token that wizmoni stores only as an HMAC. A machine can only fetch and answer its own jobs, runs nothing but `claude`, builds that command line itself, and refuses a request that is not a well-formed question (see [The Claude assistant](11-assistant.md)). **Remove** on the machine card revokes the token at once. A conversation on a machine continues only for that machine's owner.

## Sessions

Sessions last 14 days in an HTTP-only cookie. Serve wizmoni over HTTPS behind a reverse proxy and set `WIZMONI_SECURE_COOKIES=true`.

## What wizmoni connects to

Only what you configure: your NATS, Redis, ClickHouse and PostgreSQL servers, your endpoints and every TLS address for its certificate, the Google Cloud APIs of your credentials (Cloud Run, Cloud Monitoring, Cloud Logging, Compute Engine, Memorystore, Cloud Storage, OAuth token endpoint, or the metadata server), Kubernetes API servers, Docker engines, SFTP servers, your Slack webhooks and flow webhooks, and Anthropic when the API engine is used. Paired machines connect to wizmoni, never the other way. No telemetry.

## Audit

Changes and actions — sign-ins, projects, resources, cluster members, relations and moving them to a cluster, the map layout, rules, flows, flow actions, backup targets, policies (switched on or off too) and runs, channels, credentials, settings, people, scaling, traffic splits, rollouts and certificate renewals — are written to the audit log with who did them. So are reads of contents: Explorer questions that show messages, keys or SQL results, and every log read, also when the assistant reads logs for someone.

<!-- foot -->
← Previous: [The Claude assistant](11-assistant.md) · [Documentation](README.md) · Next: [How the code is organised](13-architecture.md) →
<!-- /foot -->
