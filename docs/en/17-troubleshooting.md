<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/17-troubleshooting.md)
<!-- /nav -->

# Troubleshooting

## A NATS resource is down

**NATS server is not answering** opens only for failures on the server's side, confirmed over three readings: `ECONNREFUSED` (nothing listens: start the server with `-m <port>`), a timeout (the server or a firewall drops it) or a failing `/healthz`. A wrong host (`ENOTFOUND`) or a TLS error opens **wizmoni cannot read NATS** instead. Check from the wizmoni host with `curl http://<host>:8222/varz`.

## "wizmoni cannot read …"

These monitoring findings mean wizmoni lost sight of something, not that it stopped. Each names the cause and carries the error wizmoni got; none of them opens an incident.

| Finding | What failed | What to check |
|---|---|---|
| wizmoni cannot read NATS, Redis, ClickHouse or PostgreSQL | The read failed on wizmoni's side: the name does not resolve, the network or TLS fails, or the login is refused | Open the address from where wizmoni runs; check the user, password and TLS settings on the resource |
| wizmoni cannot read the API's (or the worker's) platform | The platform read (Cloud Run Admin API, Kubernetes, Docker) failed: `ENOTFOUND`, `ETIMEDOUT`, a missing permission such as `run.services.get` | The credential and its permissions; the service itself may be serving fine, its health check and traffic say so |
| Health check failing | The health check fails while the API serves traffic, fails on wizmoni's side, or gets an answer it does not expect | The health address, path, headers and expected status on the API |
| Health check is slow | The health check answers near its timeout or times out now and then while the API answers in between | The API's own latency; a health endpoint that waits on slow dependencies; the health check timeout |
| wizmoni cannot check the endpoint | The check failed before reaching the address (name, network) | DNS and the network from where wizmoni runs |
| wizmoni cannot read a cluster member | A member has no fresh reading, but its peers still see it or nothing shows it stopped | The member's address, credentials and TLS; it still counts towards the quorum |
| wizmoni cannot read the cluster | No member could be read | The member list and credentials |

When the cause says that many resources failed at the same time, the problem is most likely wizmoni's own network or DNS: the findings are informational, and the resources themselves usually work.

## Instances show as unknown

A pull consumer's clients cannot be counted from subjects. Set the worker's **NATS connection name** (for example `order-worker-*`) to match the `name` its NATS clients connect with, or connect its platform.

## The per-instance rate says "lower bound"

The worker was not busy during the last collection, so its pace is what arrived, not what it can do. Wait for a busy period, set the rate on the worker from a load test, or read the required count as an upper bound.

## nginx answers 404 under a path

wizmoni runs under a path such as `/wizmoni`, and nginx's own *404 Not Found* appears after you create or choose an environment. Versions before 0.1.0-beta.20 left the path out of the address there. What you created is saved: update, and until then open **Environments** from the menu again or put the path back into the address (`https://example.com/wizmoni/p/...`).

If a page of wizmoni ends in nginx's 404 after the update too, nginx does not pass everything under the path on, or passes it on without the path. Compare its `location` blocks with the ones in [Under a path, behind nginx](15-docker.md#under-a-path-behind-nginx): `proxy_pass http://127.0.0.1:3200;` ends at the port, without a `/`.

## Findings open and resolve repeatedly

A value sits on a threshold. Raise or lower the rule's parameters for the project under **Insights → Rules**, lengthen the rule's confirmation (**Readings** and **Minutes** under **Confirm before opening**), or lengthen the resource's interval. A finding that keeps coming back is reopened, not duplicated: **came back N×** counts the returns. To stop hearing about a known condition without deleting anything, **Archive** it until it gets worse or for a set time.

## Slack delivery failed

The channel shows the reason. `fetch failed: ENOTFOUND` or `ECONNREFUSED` means the host cannot reach Slack; `Slack answered 404` means the webhook was removed. Only `https` URLs are accepted.

## The Claude Code engine is not available

Settings shows the reason. `spawn ENOEXEC` usually means the `claude` on `PATH` is the npm package's placeholder without its native binary: reinstall Claude Code, or set `CLAUDE_BIN` to a working `claude`. The CLI must be signed in for the user wizmoni runs as; `claude auth status` tells, and Settings says *signed out* when it is not.

## A paired machine shows offline

The agent is not running or cannot reach wizmoni. `node ~/.wizmoni-agent/wizmoni-agent.mjs status` says what it sees. A 401 means the machine was removed: pair it again. A 409 means wizmoni speaks a newer protocol: `update`, then restart it.

## "Your machine did not pick up the request"

The machine looked online but took no job within 45 seconds: the agent stopped, or a second copy holds the lock. Restart it with `run`; `service` prints a definition that keeps it running.

## Claude Code on my machine is signed out

The machine card and `status` say *signed out*. Run `claude auth login` on that machine. If `status` shows a different `claude` than the one you sign in with, pin it with `use claude <path>`.

## An SFTP target fails

`Host key verification failed` — the server shows a key other than the ones stored: compare its fingerprint (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server) and read the keys again only if it really changed. `Permission denied (publickey)` — the public half of the key is not in the user's `authorized_keys`, or the stored key has a passphrase. A verification failure names the file and the sizes found.

## An endpoint is down but answers in a browser

Compare the expected status (redirects are 3xx), the body text, a private CA the browser trusts but the wizmoni server does not, and a proxy the browser uses. **Test connection** on the form shows the exact reason.

## Kubernetes calls fail

`403` names the missing permission; compare with the role in [Cloud and on-premises](18-environments.md). Empty usage means `metrics-server` is not installed. Outside the cluster a token made with `kubectl create token` expires: make a new one or use a service account token secret.

## The API key test fails

Check the key and that the model in Settings exists for it. The test reads the model's metadata only and spends no tokens.

## A stream backup fails

`nats is not on PATH` — install the CLI or set `NATS_BIN`. A missing client URL or wrong credentials on the NATS resource also fail it; the run's log shows the command with secrets masked.

## A PostgreSQL resource shows few sessions or no statements

Without `pg_monitor` (or a superuser) the server hides other users' queries and some statistics: `GRANT pg_monitor TO wizmoni;`, and **Test connection** confirms it. The costliest statements need `pg_stat_statements` in `shared_preload_libraries` (a restart) and `CREATE EXTENSION pg_stat_statements;` in the database wizmoni connects to. A `no pg_hba.conf entry` error means the server does not let wizmoni's address in; `SSL off` or `does not support SSL` means the SSL mode asks for TLS the server does not offer.

## A PostgreSQL dump fails

`pg_dump is not installed` — install the PostgreSQL client on the wizmoni server or set `PG_DUMP_BIN`. `server version mismatch` — the client is older than the server: set `PG_DUMP_BIN` and `PG_DUMPALL_BIN` to a client of the server's major version or newer; the dry run shows both versions. `permission denied for table …` — the user needs `SELECT` on every table it dumps, or a role such as `pg_read_all_data`. `could not obtain lock on relation` — another session held an exclusive lock on a table for over a minute; run it again when that ends.

## Google Cloud calls fail

**Project settings → Credentials → Test** shows whether a token can be issued. A 403 names the missing permission: Cloud Run needs `run.services.get` and `run.services.update` (or the worker pool equivalents), metrics need `monitoring.timeSeries.list`, snapshots need Compute Engine disk and snapshot permissions, Cloud Storage targets need object create and delete on the bucket. User credentials also need a quota project.

## AWS calls fail

wizmoni shows AWS's own code and message. **Rights it needs** on the connection writes the policy for everything it can do ([Google Cloud, AWS and Azure](48-clouds.md#the-rights-a-connection-needs)).

| What you see | What it means | What to do |
|---|---|---|
| `AccessDenied`, `AccessDeniedException`, `UnauthorizedOperation` | The policy lacks an action; the message names it | Add the action to the policy |
| `AccessDenied` for `sts:AssumeRole` | The role does not trust the user of the connection, or the external ID differs | Correct the role's trust policy |
| `InvalidClientTokenId`, `UnrecognizedClientException`, `AuthFailure`, `SignatureDoesNotMatch` | The access key is wrong, switched off or deleted | Enter a valid key |
| `RequestExpired`, `RequestTimeTooSkewed` | The clock of wizmoni's machine is wrong | Set the clock, for example with NTP |
| `No AWS credential was found here` | The machine has no role, or a container on EC2 cannot reach the metadata service | Attach a role. For a container on EC2, set the hop limit of the instance metadata service to 2 |
| The resource is not found, but it exists | It lives in another region or cluster | Correct the region and the cluster on the resource |

## Azure calls fail

| What you see | What it means | What to do |
|---|---|---|
| `AuthorizationFailed` | The role lacks an action; the message names it | Give the application or identity the role that **Rights it needs** writes. Azure can take up to 10 minutes to apply it |
| `AADSTS7000215` | The client secret is wrong | Enter the secret's *value*, not its ID |
| `AADSTS7000222` | The client secret has expired | Make a new one in Microsoft Entra ID, or use a certificate |
| `AADSTS700016`, `AADSTS90002` | The application or the directory was not found | Correct the application ID and the directory (tenant) ID |
| `SubscriptionNotFound`, or an empty list | The application has no role in the subscription | Assign it a role there |
| `No Azure credential was found here` | The machine has no managed identity | Switch one on, or use an application |

## Stored secrets cannot be read

`AUTH_SECRET` changed. Restore the old value, or enter the secrets again.

## Metric history shows an error

**Settings → Metric history** names the failing job and the database's reason. `permission denied for schema` means the database user may not create the `wizmoni_metrics` schema or its partitions; give it `CREATE` on the database. A rollup that keeps failing holds raw frames back from retention until it succeeds, so the raw tier grows; fix the cause and the rollups catch up on their own.

## A long chart is empty or starts late

Hourly rollups begin with the first complete hour and minute rollups a few minutes after the first collections. Until then the newest part of a chart comes from finer tiers, and history from before the console was collecting does not exist. A tier's retention also bounds what it can show.

## Development: the page keeps reloading

Keep `experimental.mcpServer: false` in `next.config.ts`; see [Working on wizmoni](14-development.md).

## Development: a change to rules or flows has no effect

Background jobs keep the code they started with. Restart `npm run dev`.

<!-- foot -->
← Previous: [Where the data lives](16-data.md) · [Documentation](README.md) · Next: [Cloud and on-premises](18-environments.md) →
<!-- /foot -->
