<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/46-zitadel.md)
<!-- /nav -->

# Watching ZITADEL

A **ZITADEL** resource watches the identity server your users sign in with: whether it is up, who signs in and who fails, what changed and by whom, how strict its policies are, and how far its lists are behind its events. It works with ZITADEL on your own servers and with ZITADEL Cloud.

| | Your own servers | ZITADEL Cloud |
|---|---|---|
| Availability and response time | Yes, with its readiness check | Yes |
| Sign-ins, events, users, policies | With a token | With a token |
| Requests, latency, memory, database pool | From its process metrics | Not visible |
| Logs, container or pod, restarts | From Docker or Kubernetes | Not visible |
| Database | As its own PostgreSQL resource, in one [group](#zitadel-and-its-database) | Not visible |

## Settings

| Setting | Meaning |
|---|---|
| Where it runs | **Self-hosted** or **ZITADEL Cloud** |
| Address of ZITADEL | The address people sign in on. It must be the external domain set in ZITADEL |
| Token of a service account | What wizmoni reads events, users and policies with. Without it, only availability is watched |
| Internal address | When wizmoni reaches ZITADEL directly instead of through the proxy. The external domain is still sent along |
| Read process metrics | Reads `/debug/metrics`. Turn it off when the proxy blocks this address |
| Runs on | Docker, Kubernetes, ECS, Container Apps, a virtual machine (Compute Engine, EC2 or Azure) or other; it decides where the logs and the state of the container come from |

### The token

1. In the ZITADEL console, open **Users → Service Accounts** and create an account for wizmoni.
2. In the instance settings, add this account as a member with the role **IAM Owner Viewer**. This role can only read. Backups through the export API need **IAM Owner**.
3. Open the account, choose **Personal Access Tokens** and create a token with an end date.
4. Paste it into the resource. ZITADEL shows it only once, and wizmoni stores it encrypted.

**Test connection** says whether ZITADEL answers, whether the metrics can be read, and which instance and version the token belongs to. When the token may read only some parts, the page names the missing ones; their numbers stay empty.

## The screen

| Part | What it shows |
|---|---|
| Response time, sign-ins, failed sign-ins, users | The four headline numbers. Sign-ins are counted over the window written below them |
| What just happened | The latest events by topic: sign-ins, failed passwords and second factors, locked accounts, user, role, key and policy changes |
| Security settings | What could be stricter in the policies, with the reason |
| Projections | Each list that ZITADEL builds from its events: how far it is behind, how much it handles, and its failed events |
| Database pool | Connections in use against the limit, and requests that had to wait for one |
| Details | Instance, domains, certificate, administrators, requests, error rate, processor, memory and uptime |

ZITADEL writes every change as an event first and builds its lists from them. So a projection that is behind explains why a new user or role does not show up yet, although it was saved.

**Security settings** points out: no second factor required, accounts that are never locked, short passwords, open registration, a login page that tells whether a user exists, no mail server, impersonation, and many instance administrators.

## Findings

| Rule | Watches | Default |
|---|---|---|
| `zitadel.down` | ZITADEL does not answer | 3 times in a row |
| `zitadel.ready.failing` | It runs, but says that it cannot serve | — |
| `zitadel.discovery.failing` | The sign-in configuration that applications read first | — |
| `zitadel.logins.failing` | Failed sign-ins within 15 minutes | 20 and at least half of all attempts; critical from 200 |
| `zitadel.roles.changed` | Roles, keys or tokens that were changed within 30 minutes | note |
| `zitadel.policies.weak` | Policies that could be stricter | note |
| `zitadel.projections.behind` | Delay of the slowest projection | warn 1 min, critical 10 min, 3 readings |
| `zitadel.projections.failed` | Events that a projection could not process | any |
| `zitadel.errors.high` | Share of requests that end in a server error | warn 2%, critical 10%, from 50 requests |
| `zitadel.latency.high` | Response time | warn 2 s, critical 8 s |
| `zitadel.pool.exhausted` | Database connections in use | warn 80%, critical 95% |
| `zitadel.api.unreadable` | A token that is refused | — |
| `zitadel.restarts`, `zitadel.memory.high`, `zitadel.not_ready` | Its container or pod | 2 restarts; 85% and 95% of the memory limit |

Tried passwords also appear under **Security**, with the addresses they come from: many tries on one account, one address that tries many accounts, a sign-in that succeeds after many failures, second factors that are asked for again and again, and roles that somebody gave themselves ([Security](31-security.md#attacks)).

## Explorer

| Group | Questions |
|---|---|
| Events and audit | **Sign-in records**, **Failed users**, **Audit trail**, **Event store**, **History of an object**, **Events by type**, **Projections**, **Failed events** |
| Users and access | **Users**, **One user**, **Administrators**, **Keys and tokens**, **Sessions**, **Organizations**, **Projects**, **Applications** with their redirect addresses and what is risky in them, **Identity providers** |
| Server | **Instance**, **Security policies** |
| Performance | **Process metrics** |

The **event store** keeps everything that ever happened. Choose a time, a topic, an event type, an object or a user; every row leads to the whole history of its object. The **audit trail** shows only changes, with who made them.

Questions that show people, keys, events or settings need the right to run queries that show data, and each run is written to the audit log. Client secrets, provider secrets and the mail password are never shown.

## ZITADEL and its database

ZITADEL keeps everything in a PostgreSQL database. Add that server as a [PostgreSQL resource](25-postgres.md) and put both into one [product group](03-projects-resources.md#product-group-settings); **Create the group** on the ZITADEL page prepares it. The group can also hold the sign-in app and the proxy in front.

You then see the product as one card with one state, and its PostgreSQL gets four more questions that read the event store in the database itself. They work even when ZITADEL is down: **ZITADEL events**, **ZITADEL activity by type**, **Projection positions** and **Failed events**.

## Backups

| Way | Saves | Good for |
|---|---|---|
| **ZITADEL export** | Organizations, users, projects, applications and grants, through ZITADEL's own API | ZITADEL Cloud, or moving to another instance |
| **PostgreSQL dump** on its database | Everything, with the event history | Your own servers |
| **Whole product group** | ZITADEL, its database and its proxy in one set | Your own servers |

A restored database can be read only with the instance's master key (`ZITADEL_MASTERKEY`). wizmoni never sees it, so keep it where you keep your other keys ([Backups](09-backups.md)).

<!-- foot -->
← Previous: [Watching web servers and web apps](45-web.md) · [Documentation](README.md) · Next: [API and SDK](47-api-sdk.md) →
<!-- /foot -->
