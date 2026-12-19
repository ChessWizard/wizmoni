<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/12-settings-security.md)
<!-- /nav -->

# Settings, people and security

Who can do what, what the console-wide settings hold, and how secrets, sessions and paired machines are protected.

## Roles

| Role | Can |
|---|---|
| Viewer | Read every screen |
| Operator | Also acknowledge findings, run flows and backups, scale workers, ask Claude, read logs and contents in the Explorer (messages, keys, SQL, query texts), change traffic splits and rollouts, renew certificates, run synthetic checks and log counters on demand, add deploy notes, import and re-analyse load tests, stop chaos runs or judge them at once, sync cost exports, scan for savings and dismiss or restore suggestions, scan for open ports and old keys, accept or reopen security risks, create dashboards and change their own, and share saved views with the project |
| Admin | Also change projects, resources and clusters, relations (moving them to a cluster too), the saved map layout, rules, flows, backups, channels, credentials, SLOs, synthetic checks, log counters, ingest tokens and trace settings, forecast alerts, load test results applied to capacity, chaos experiments (turning them on, writing, starting, confirming a manual restore), declared dependency behaviour, billing exports, entered prices and cost assignments, budgets and cost settings, security settings, ingest token rotation and service account key replacement, project roles and restricted projects, the public status page, anyone's dashboards and shared views, pinning shared views for everyone, settings (single sign-on and audit log export too) — and people |
| Owner | Like admin; cannot be removed or demoted |

Admins add people under **Settings → People** with a role and an initial password, give roles up to their own (never owner), disable accounts (which ends their sessions) and set new passwords. Everyone can change their own password under **My account**. Passwords are at least 10 characters and stored with scrypt.

**Project roles.** A person can have a different role in one project than in the console: higher, lower or no access at all. A project can also be restricted to its members. Owners always keep full access. Both are set under the project's **Security → Access**; see [Security](31-security.md#project-access).

## Console settings

**Settings** is split into tabs; each person sees the ones their role allows.

- **General** — the target utilisation capacity estimates aim at (70%), how long notifications are kept, and the **branding**: the console's name, description, logo and favicon, dropped or chosen from your computer (PNG, JPEG, WebP, SVG or ICO, up to 1 MB) and kept in wizmoni's data folder (`/data` in the container) rather than linked from elsewhere, shown in the side bar, on the sign-in page and in the browser tab.
- **People** (admins) — the accounts with their roles, and **invitations**: an admin enters an address, a name and a role and gets a link that works once, for seven days, to set up that account with its own password. A newer invitation to the same address replaces the older; any can be withdrawn. Accounts can also be created with an initial password, disabled (which ends their sessions) or given a new password.
- **Security** (admins) — **single sign-on** with Google Workspace or any OpenID Connect provider (who can sign in, roles from groups, and whether passwords stay allowed), and **audit log export** to Cloud Storage, BigQuery, a webhook, Splunk or a syslog server. See [Security](31-security.md).
- **Claude assistant** — the engine, model and effort of each scope (chat, on-demand analysis, automatic analysis, periodic review), when the background scopes run, server-side fallback, and the API key. See [The Claude assistant](11-assistant.md).
- **Email** (admins) — how wizmoni sends email for pages to on-call people and email channels: through an SMTP server or through Brevo. For SMTP, the connection is TLS from the first byte (usually port 465), STARTTLS (usually 587) or plain for a relay on a trusted network; the server's certificate is checked unless you turn that off for a self-signed one. For **Brevo**, paste a v3 API key (`xkeysib-…`, from **SMTP & API → API keys** in Brevo; an SMTP key does not work here) and a sender address verified in Brevo; wizmoni checks the key with Brevo when you save it and sends through Brevo's transactional email API over HTTPS, so no SMTP port needs to be open. Passwords and API keys are stored encrypted; **Send me a test email** checks it all. See [Incidents](26-incidents.md).
- **My machines** — each person's own paired computers, which run Claude Code for them.
- **Data** — how long every collection, the minute rollups and the hourly rollups are kept, and what the metric store holds. See [Where the data lives](16-data.md).
- **My account** — name and password, and the **theme** (light, dark or the system's) and **language**. Theme and language belong to the browser: they are kept in that browser only and change nothing for anyone else.

## Secrets

`AUTH_SECRET` signs session cookies and encrypts every stored secret with AES-256-GCM: NATS tokens, passwords, NKey seeds and `.creds` files, TLS private keys, Kubernetes tokens, endpoint credentials, SFTP private keys and backup passphrases, Google Cloud key files, notification channel addresses and keys (Slack webhook URLs, webhook signing secrets and header values, PagerDuty and Opsgenie keys), synthetic check and test scenario secrets, the SMTP password, the Brevo API key, the Anthropic API key, the tokens and secrets of bot channels (Slack bot and app tokens, WhatsApp access tokens, app secrets and verify tokens, and the API keys and webhook secrets of meeting bot services), the GitHub, GitLab and Argo CD tokens of delivery connections, the single sign-on client secret and the audit export secrets (the signing secret, the secret header value and the Splunk HEC token). Secrets are never sent back to the browser; forms show that one is stored and keep it when left empty. Back up `AUTH_SECRET` with the database: without it stored secrets cannot be read. Ingest tokens are different: wizmoni never needs them back, so it keeps only an HMAC of each, keyed with `AUTH_SECRET`; changing `AUTH_SECRET` turns every ingest token off.

## Paired machines

A pairing code is eight characters, single-use and valid for ten minutes; it buys the machine a token that wizmoni stores only as an HMAC. A machine can only fetch and answer its own jobs, runs nothing but `claude`, builds that command line itself, and refuses a request that is not a well-formed question (see [The Claude assistant](11-assistant.md)). **Remove** on the machine card revokes the token at once. A conversation on a machine continues only for that machine's owner.

## Sessions

Sessions last 14 days in an HTTP-only cookie. Serve wizmoni over HTTPS behind a reverse proxy and set `WIZMONI_SECURE_COOKIES=true`. Signing in with single sign-on starts the same kind of session; see [Security](31-security.md#single-sign-on). After signing in, people return to the page they asked for, when it is a path inside the console; see [Status page and mobile on-call](33-status-page-oncall.md#signing-in-and-coming-back).

## What wizmoni connects to

Only what you configure: your NATS, Redis, ClickHouse and PostgreSQL servers, your endpoints and every TLS address for its certificate, the addresses your synthetic checks call, the Google Cloud APIs of your credentials (Cloud Run, Cloud Monitoring, Cloud Logging, Compute Engine, Memorystore, Cloud Storage, OAuth token endpoint, or the metadata server), Kubernetes API servers, Docker engines, SFTP servers, your Slack webhooks, Slack (slack.com, over a Socket Mode connection) for Slack bots, Meta's Graph API (graph.facebook.com) for WhatsApp bots, Recall.ai (`<region>.recall.ai` and the download links it returns for transcripts) or your Attendee server for Google Meet bots, Google Cloud Text-to-Speech (texttospeech.googleapis.com) for their spoken answers through Recall.ai, your own webhook endpoints, PagerDuty (events.pagerduty.com) and Opsgenie (api.opsgenie.com or api.eu.opsgenie.com) for channels of those types, your SMTP server or Brevo (api.brevo.com), flow webhooks, the CI/CD providers of your delivery connections (GitHub at api.github.com or your GitHub Enterprise Server, GitLab at gitlab.com or your own instance, Cloud Build at cloudbuild.googleapis.com with build logs from logging.googleapis.com, and your Argo CD server), Anthropic when the API engine is used, your single sign-on provider (for Google Workspace: accounts.google.com, oauth2.googleapis.com and www.googleapis.com), the IAM API (iam.googleapis.com) for the dates of service account keys, and the audit export destinations you add (Cloud Storage, BigQuery, webhooks, a Splunk HTTP Event Collector or a syslog server). Paired machines connect to wizmoni, never the other way; so do services and pipelines that send traces, deploy reports and k6 load test summaries with an ingest token. Chaos experiments scale through the Cloud Run, Kubernetes and Docker connections the resource already uses. No telemetry.

## Audit

Changes and actions — sign-ins, projects, resources, cluster members, relations and moving them to a cluster, the map layout, rules, flows, flow actions, backup targets, policies (switched on or off too) and runs, channels, credentials, settings, people, scaling, traffic splits, rollouts, certificate renewals, SLOs, synthetic checks, log counters, deploy notes and reports from CI, ingest tokens and trace settings, forecast alert settings, load tests (imported, applied, deleted), chaos experiments and runs (switched on or off, written, started, failed to start, ended, rolled back, restored by hand, judged), declared dependency behaviour, billing exports and their syncs, entered prices, cost assignments, budgets, cost settings, savings scans and decisions, security scans, accepted and reopened risks, security settings, key and token rotations, project roles and restrictions, single sign-on settings, sign-ins through it and refused ones, password sign-ins it blocks, and audit export destinations — are written to the audit log with who did them. So are reads of contents: Explorer questions that show messages, keys or SQL results, and every log read, also when the assistant reads logs for someone.

The audit log can also be copied, as it is written, to Cloud Storage, BigQuery, a SIEM or a syslog server, so that a copy lives outside wizmoni's database. See [Audit log export](31-security.md#audit-log-export).

<!-- foot -->
← Previous: [The Claude assistant](11-assistant.md) · [Documentation](README.md) · Next: [How the code is organised](13-architecture.md) →
<!-- /foot -->
