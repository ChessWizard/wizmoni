<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/12-settings-security.md)
<!-- /nav -->

# Settings, people and security

Who can do what, what the console-wide settings hold, and how secrets, sessions and paired machines are protected.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/access-en-dark.gif"><img alt="The permission tree of a role, then two of the seven themes" src="../assets/access-en.gif"></picture>

## Roles and permissions

wizmoni splits the console into **areas** and gives every person a **level** in each area. Below the levels, every area is a tree of single **permissions** that can be opened and closed one by one.

| Level | Means |
|---|---|
| No access | The area's screens, search results and assistant answers are hidden |
| View | Reads the area |
| Operate | Also acts on what exists: acknowledges, runs, replies, writes and publishes |
| Configure | Also changes how the area is set up |

The areas are resources (overview, map, traces, revisions, certificates, jobs and the explorers), dashboards (with saved views, reports and shared links), insights, reliability (SLOs, synthetic checks, the status page), incidents (with on-call, runbooks and postmortems), notifications, the assistant, help centers, delivery, planning, costs, flows, backups, environments, secrets, on-prem installations, tests, security and access, project settings, and — console-wide — bots, the SDK section and products.

A **role** is a starting set of levels:

| Role | Starts with |
|---|---|
| Viewer | View in every project area except environments and secrets, the SDK section and the products |
| Editor | Configure dashboards and help centers, operate the assistant, view insights, reliability and incidents; nothing else |
| Support | Operate help centers, incidents and bot conversations, view reliability, notifications, dashboards, insights and on-prem installations; nothing else |
| Developer | Builds and runs the system: configure resources, flows and tests; operate every other area (deploys, pipelines, environments and secrets, dashboards, incidents, backups, on-prem installations, the SDK section, products); view help centers, costs, security and project settings; no bots |
| Admin | Configure everything, people and console settings too; an owner can narrow a single admin |
| Owner | Every permission; cannot be removed, demoted or narrowed |

Owners and admins change the levels of the viewer, editor, support and developer roles under **Settings → Roles and permissions**; everyone with that role follows, and **Back to defaults** restores the shipped set. The owner always has every permission; an admin starts with every permission.

Developer replaces the former Operator role: people, invitations, project roles and SSO role mappings that said operator became developer on upgrade, and `OPERATOR` is still accepted in an SSO role map. A customized operator role is not carried over; Developer starts from its own defaults.

The assistant follows the same levels: it only reads the areas the person can see, and its tools are offered accordingly. Console administration — people, roles, single sign-on, mail, giving bots access to projects — stays with admins and owners.

### Single permissions

An area opens into its single permissions, more than 200 in all. The level decides which of them come with it; the switch beside each one opens or closes it on its own. This is how you keep **Resources** visible and close only its queries:

| Area | Some of its permissions |
|---|---|
| Resources | Topology map · Traces · **Queries** → Performance queries, Stored data queries, Own SQL · Logs · Messages in streams · Certificates → Check and renew, Upload and delete · Revisions → Deploy and move traffic · Executions → Run and cancel · Scale · Add and edit → Delete |
| Delivery | Pipelines → Job logs, Start runs, Roll back · Pull requests → Review and comment, Merge · Deploy flows → Start and cancel, Approve steps |
| Security and access | Scans → Scan now, Scan plans · Attacks → Work on attacks, Block addresses · Cloud accounts → Repair cloud accounts · Keys → Replace keys · Members → Manage members |
| Bots | Conversations → Reply, Delete · Conversation storage → Databases for conversations · Flows → Edit, Publish, Secrets · Try the bot → Real test · Knowledge · Sources · Channels · API keys · Export and import |
| SDK | Save setups · Real bot in the simulator · Build with Claude |

- Closing a permission closes everything below it. The line then says why: *Closed because Queries is closed*.
- The question mark beside a permission says what it allows.
- **Find a permission** searches the tree, **Only differences** shows what is not as the role has it, and each area says how many of its permissions are open.
- A closed permission is closed everywhere: the page or button disappears, the address answers with no access, search and the assistant leave it out, and the server refuses the action.

The same tree is used in four places:

| Where | Applies to |
|---|---|
| **Settings → Roles and permissions** | Everyone with the role |
| **Settings → People** → a person | That person, in every project |
| **Permissions** next to a person's project role | That person, in that project only |
| **Limits for everyone in this project** (**Security → Access**) | Everyone in that project except owners; it only takes away |

### One person's access

On top of the role, each person can have **their own exceptions**. **Settings → People** lists everyone, with search and filters by role, for people with exceptions and for disabled accounts. Choose a person to see and change what they can do:

| Part | What it does |
|---|---|
| **Role** | One card per role with what it starts with. A person's exceptions stay when you change the role. |
| **Permissions by area** | Every area has four steps: no access, view, operate and configure. Click a step to raise or lower this person there, or open the area to switch single permissions. The dot under a step marks what the role gives; a green edge means more than the role, an amber edge less. **Back to the role** removes the exception. |
| **Assistant access** | Which kinds of data the assistant may read for this person ([Assistant access](11-assistant.md#assistant-access)). |
| **Projects** | Which projects they open and with which role ([below](#projects-of-a-person)). |
| **What … sees** | The project pages they can open with the settings on the screen, before you save them. |
| **Access history** | Who changed what for this person, and when. |

A bar counts the unsaved changes, and nothing changes until **Save access**; a saved change applies from the person's next click. Two shortcuts fill in the form for you: **Copy access from** takes over another person's access, and **Set up with Claude** takes a plain description — "support lead, writes help articles in every language, answers WhatsApp, must not see costs" — and suggests a role, exceptions down to single permissions and project access, with a reason for each. You check the form and save it.

**Who may change whom.** The owner can change everyone else. An admin can change people whose role is below admin, can give them only such roles, and can raise nobody above the admin's own level in an area. Nobody can change their own access.

**Add** creates people in one of two ways: an invitation link they open themselves, or an account with a password you set and pass on. From a person's page you can also set a new password or disable the account; both end their open sessions. Everyone can change their own password under **My account**. Passwords are at least 10 characters and stored with scrypt.

### Projects of a person

**A new person sees no project until somebody adds them.** They can sign in, and their projects appear the moment they get a role in one. Choose the projects while you add the person, or later:

- **Role per project.** Give a role in each project the person works in. It can be higher or lower than their role in the console, and it counts only there. **Permissions** beside it fine-tunes that one project.
- **All projects, including new ones.** Turn this on for people who should open everything, now and later, with their console role. Projects restricted to their members stay closed to them.

Project admins do the same from the project itself under **Security → Access**, where they can also set limits for everyone and restrict the project to its members ([Project access](31-security.md#project-access)). Owners open every project and cannot be limited.

People, open invitations and sign-ins from before 0.1.0-beta.19 keep opening all projects, as they did; turn the switch off for those who should not.

**Assistant access** is set beside the areas: the role matrix has an **Assistant access by role** table, and a person's page under **People** has their own boxes. Owners and admins always have full assistant access. See [Assistant access](11-assistant.md#assistant-access).

## Console settings

**Settings** is split into tabs; each person sees the ones their role allows.

- **General** — the target utilisation capacity estimates aim at (70%), how long notifications are kept, and the **branding**: the console's name, description, logo and favicon, dropped or chosen from your computer (PNG, JPEG, WebP, SVG or ICO, up to 1 MB) and kept in wizmoni's data folder (`/data` in the container) rather than linked from elsewhere, shown in the side bar, on the sign-in page and in the browser tab.
- **Appearance** (owners) — the console's theme for everyone and the default color mode; see [Themes](#themes).
- **People** (admins) — the accounts, what each person can do ([One person's access](#one-persons-access)), and **invitations**: an admin enters an address, a name and a role and gets a link that works once, for seven days, to set up that account with its own password. A newer invitation to the same address replaces the older; any can be withdrawn.
- **Roles and permissions** (admins) — what each role starts with, **Compare all roles** side by side, and **Back to defaults**; see [Roles and permissions](#roles-and-permissions).
- **Security** (admins) — **single sign-on** with Google Workspace or any OpenID Connect provider (who can sign in, roles from groups, and whether passwords stay allowed), and **audit log export** to Cloud Storage, BigQuery, Amazon S3, Azure Blob Storage, a webhook, Splunk or a syslog server. See [Security](31-security.md).
- **Claude assistant** — the engine, model and effort of each scope (chat, on-demand analysis, automatic analysis, periodic review), when the background scopes run, server-side fallback, whether Claude may run code in [a sandbox](11-assistant.md#the-sandbox), and the API key. See [The Claude assistant](11-assistant.md).
- **API** (owners and admins) — the keys other programs and sites use to reach the bots, whether the API server runs, and how to start with the SDK. See [API and SDK](47-api-sdk.md).
- **Email** (admins) — how wizmoni sends email for pages to on-call people and email channels: through an SMTP server or through Brevo. For SMTP, the connection is TLS from the first byte (usually port 465), STARTTLS (usually 587) or plain for a relay on a trusted network; the server's certificate is checked unless you turn that off for a self-signed one. For **Brevo**, paste a v3 API key (`xkeysib-…`, from **SMTP & API → API keys** in Brevo; an SMTP key does not work here) and a sender address verified in Brevo; wizmoni checks the key with Brevo when you save it and sends through Brevo's transactional email API over HTTPS, so no SMTP port needs to be open. Passwords and API keys are stored encrypted; **Send me a test email** checks it all. See [Incidents](26-incidents.md).
- **My machines** — each person's own paired computers, which run Claude Code for them.
- **Data** — how long every collection, the minute rollups and the hourly rollups are kept, and what the metric store holds. See [Where the data lives](16-data.md).
- **My account** — name and password, and the **color mode** (dark, light or the system's) and **language**. Both belong to the browser: they are kept in that browser only and change nothing for anyone else.

## Themes

**Settings → Appearance** changes how the whole console looks, for everyone, without a new installation. Only an owner sees this tab. A theme changes more than colors: where the menu is, the typeface, how much fits on a page, and the shape of cards, tables and buttons. Every theme has a dark and a light version.

| Theme | What it is like |
|---|---|
| **Observatory** | The original theme: a side menu, soft panels and glowing signal colors |
| **Control room** | The most data on one screen: narrow section tiles, a strip of pages and tight spacing. Color is used only for state |
| **Classic console** | Familiar from cloud consoles: a dark bar across the top, cards with title bands and striped tables |
| **Report** | Made for reading: menus on top, a narrower page, serif titles and rules instead of boxes |
| **Terminal** | One monospaced typeface, titles set on the frame, sharp corners and phosphor green |
| **Glass** | A floating menu and translucent panes over a colored sky, with round shapes |
| **High contrast** | Larger text, thick frames, big buttons and no motion, for low vision and for screens read from afar |

Choosing a theme only tries it: you see it on every page you open, a bar at the bottom says so, and nobody else notices. **Apply for everyone** makes it the console's theme; every open console changes within a few seconds, without a reload. **Stop trying** goes back.

**Default color mode** is for people who have not chosen dark or light themselves; everyone can switch their own from the menu at the top right. Public status pages, help centers and shared dashboards keep the look they have. Each change is written to the audit log.

## Secrets

`AUTH_SECRET` signs session cookies and encrypts every stored secret with AES-256-GCM: NATS tokens, passwords, NKey seeds and `.creds` files, TLS private keys, Kubernetes tokens, endpoint credentials, SFTP private keys and backup passphrases, Google Cloud key files, AWS secret access keys, the secrets and certificates of Azure applications, notification channel addresses and keys (Slack webhook URLs, webhook signing secrets and header values, PagerDuty and Opsgenie keys), the secrets of synthetic checks, test scenarios and your own security checks, the SMTP password, the Brevo API key, the Anthropic API key, the secrets of environments, the tokens of connected secret stores and the SSH keys of `.env` file targets ([Environments and secrets](41-environments-secrets.md)), the tokens and secrets of bot channels (Slack bot and app tokens, WhatsApp access tokens, app secrets and verify tokens, and the API keys and webhook secrets of meeting bot services), the keys of WhatsApp flows ([WhatsApp flows](42-whatsapp-flows.md#requests-to-your-systems)), the private halves of licence keys kept here and the image registry passwords of products ([On-premises customers](43-onprem.md#keys)), wizmoni's key of each remote access to a customer's server ([Remote access](44-remote-access.md#how-the-server-is-protected)), the GitHub, GitLab and Argo CD tokens of delivery connections, the single sign-on client secret and the audit export secrets (the signing secret, the secret header value and the Splunk HEC token). Secrets are never sent back to the browser; forms show that one is stored and keep it when left empty. The one exception is a secret of an environment that allows it, shown to a person who may configure secrets after they type their password ([Seeing a secret](41-environments-secrets.md#seeing-a-secret)). Back up `AUTH_SECRET` with the database: without it stored secrets cannot be read. Ingest tokens, the keys with which servers fetch their environment, the tokens and codes of customers' servers, and the tokens that publish releases are different: wizmoni never needs them back, so it keeps only an HMAC of each, keyed with `AUTH_SECRET`; changing `AUTH_SECRET` turns all of them off. The links to security reports, and the [list addresses](31-security.md#on-a-server-wizmoni-does-not-reach) where servers read what to block, are computed from `AUTH_SECRET` too: after a change, set the lists up on those servers again.

## Paired machines

A pairing code is eight characters, single-use and valid for ten minutes; it buys the machine a token that wizmoni stores only as an HMAC. A machine can only fetch and answer its own jobs, runs nothing but `claude`, builds that command line itself, and refuses a request that is not a well-formed question (see [The Claude assistant](11-assistant.md)). **Remove** on the machine card revokes the token at once. A conversation on a machine continues only for that machine's owner.

## Sessions

Sessions last 14 days in an HTTP-only cookie. Serve wizmoni over HTTPS behind a reverse proxy and set `WIZMONI_SECURE_COOKIES=true`. Signing in with single sign-on starts the same kind of session; see [Security](31-security.md#single-sign-on). After signing in, people return to the page they asked for, when it is a path inside the console; see [Status page and mobile on-call](33-status-page-oncall.md#signing-in-and-coming-back).

## What wizmoni connects to

Only what you configure: your NATS, Redis, ClickHouse and PostgreSQL servers, your endpoints and every TLS address for its certificate, 46 well-known ports on the public addresses of your own resources during a deep [security scan](31-security.md#how-deep), your DNS server for the records of your domains, the addresses your synthetic checks call, the Google Cloud APIs of your credentials (Cloud Run, Cloud Scheduler, Cloud Monitoring, Cloud Logging, Compute Engine, Kubernetes Engine, Memorystore, Cloud SQL, Cloud Storage, BigQuery for the billing export, Secret Manager, IAM Credentials for the one-hour image logins of customers' servers, OAuth token endpoint, or the metadata server; for [cloud security](31-security.md#cloud-security) also Cloud Resource Manager, IAM, Recommender, Security Command Center, Organization Policy and API Keys), the AWS services of your credentials in the regions you use (`<service>.<region>.amazonaws.com`: STS, ECS, Lambda, EC2, Elastic Load Balancing, RDS, ElastiCache, EKS, S3, CloudWatch and its logs, Application Auto Scaling, EventBridge and its scheduler, Secrets Manager, Systems Manager for parameters, ECR for the image logins of customers' servers, WAF, Cost Explorer, CloudTrail, and IAM, GuardDuty and Security Hub for cloud security, or the metadata service of its own machine), the Azure services of your credentials (login.microsoftonline.com, management.azure.com, api.loganalytics.azure.com, your key vaults, storage accounts and container registries, or the metadata service of its own machine; the addresses of Azure Government or Azure in China when you choose that cloud), Kubernetes API servers, Docker engines, SFTP servers, the servers whose `.env` file an environment writes (over SSH), your Vault server, your Slack webhooks, Slack (slack.com, over a Socket Mode connection) for Slack bots, Meta's Graph API (graph.facebook.com) or the Gateway API (api.gateway.connexease.com) for WhatsApp bots, the addresses that the request steps of their flows call, Recall.ai (`<region>.recall.ai` and the download links it returns for transcripts) or your Attendee server for Google Meet bots, Google Cloud Text-to-Speech (texttospeech.googleapis.com) for their spoken answers through Recall.ai, your own webhook endpoints, PagerDuty (events.pagerduty.com) and Opsgenie (api.opsgenie.com or api.eu.opsgenie.com) for channels of those types, your SMTP server or Brevo (api.brevo.com), flow webhooks, the CI/CD providers of your delivery connections (GitHub at api.github.com or your GitHub Enterprise Server, GitLab at gitlab.com or your own instance, Cloud Build at cloudbuild.googleapis.com with build logs from logging.googleapis.com, and your Argo CD server), Anthropic when the API engine is used, your single sign-on provider (for Google Workspace: accounts.google.com, oauth2.googleapis.com and www.googleapis.com), the IAM API (iam.googleapis.com) for the dates of service account keys, and the audit export destinations you add (Cloud Storage, BigQuery, Amazon S3, Azure Blob Storage, webhooks, a Splunk HTTP Event Collector or a syslog server). Paired machines connect to wizmoni, never the other way; so do services and pipelines that send traces, deploy reports and k6 load test summaries with an ingest token, the servers of your on-premises customers and the pipelines that publish releases for them. When a customer opened [remote access](44-remote-access.md), wizmoni's requests to their server travel back over the connection that the server opened. Chaos experiments scale through the connection the resource already uses. In the [SDK section](49-sdk.md#versions) your own browser reads published versions of the SDK from the CDN of npm (data.jsdelivr.com and cdn.jsdelivr.net, unpkg.com when they do not answer); the server never does. No telemetry.

## Audit

Changes and actions — sign-ins, projects, resources, cluster members, relations and moving them to a cluster, the map layout, rules, flows, flow actions, backup targets, policies (switched on or off too) and runs, channels, credentials, settings, people, scaling, traffic splits, rollouts, certificate renewals, SLOs, synthetic checks, log counters, deploy notes and reports from CI, ingest tokens and trace settings, forecast alert settings, load tests (imported, applied, deleted), chaos experiments and runs (switched on or off, written, started, failed to start, ended, rolled back, restored by hand, judged), declared dependency behaviour, billing exports and their syncs, entered prices, cost assignments, budgets, cost settings, savings scans and decisions, security scans, your own security checks and imported results, attacks somebody takes over or closes, blocked addresses and the places that block them, repairs in a cloud account and their undoing, accepted and reopened risks, security settings, key and token rotations, project roles and restrictions, saved setups of the SDK section, its keys, its calls to real bots and what Claude designs there, single sign-on settings, sign-ins through it and refused ones, password sign-ins it blocks, and audit export destinations — are written to the audit log with who did them. So are reads of contents: Explorer questions that show messages, keys or SQL results, and every log read, also when the assistant reads logs for someone.

The audit log can also be copied, as it is written, to the storage of a cloud, BigQuery, a SIEM or a syslog server, so that a copy lives outside wizmoni's database. See [Audit log export](31-security.md#audit-log-export).

<!-- foot -->
← Previous: [The Claude assistant](11-assistant.md) · [Documentation](README.md) · Next: [How the code is organised](13-architecture.md) →
<!-- /foot -->
