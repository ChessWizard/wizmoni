<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/37-tests.md)
<!-- /nav -->

# Tests

**Tests** turns what wizmoni knows about your resources into checks you build without code: smoke and API regression checks, contract checks against an OpenAPI document, load, spike, soak and stress profiles, protocol checks against NATS, Redis, PostgreSQL and ClickHouse, and chaos experiments. Read-only tests run against the existing system; tests that write or put load on it run by default in a sandbox, a copy started in Docker on your own machine; every run is followed live.

## The tabs

| Tab | What it shows |
|---|---|
| Overview | Runs of the last 14 days by result, what is running now, recent runs, scheduled scenarios and a link to the deploy regression watch |
| Scenarios | A resource scan that proposes scenarios, and the saved scenarios with their type, risk, target, schedule and last result |
| Runs | Every run, newest first, with its result, steps and duration |
| Load tests | k6 summaries and the load runs of scenarios, each with wizmoni's analysis of the same minutes |
| Chaos | Experiments that take a part of the system away, judged against a baseline |

The tab you are on is kept in the address (`?tab=scenarios`). Load tests and chaos experiments used to be under **Planning**; their old addresses, including those of single tests and runs, open the same pages here. The **Deploy regression watch** card leads to **Delivery → Pipelines**, where error rate and latency are compared before and after every deploy (see [Delivery](34-delivery.md)).

## Scenarios

A scenario is a list of steps, the checks on each answer and the limits it runs under. Build it from a proposal or from a blank form, adjust it without code, save it, then run it now or on a schedule.

### Proposals from a resource scan

Pick a resource under **Scan a resource** and press **Scan**. wizmoni reads what it already has — the resource's health check, the endpoints and checks on the same address, the latency and error rate it measured, and an OpenAPI document if the API serves one at a usual path such as `/openapi.json` or `/v3/api-docs` — and proposes:

| Proposal | When | Steps |
|---|---|---|
| Smoke | The resource has a health check or known endpoints | The health check and up to five key endpoints, each with its expected status and, when measured, a latency limit |
| API regression | Some of those are GET requests | The same GET requests, compared with a baseline |
| Contract | The API serves an OpenAPI document | Up to 20 GET operations whose parameters have examples, each checked against the document |
| Load, spike, soak and stress | There is at least one step | The first step, under a profile whose thresholds come from the measured latency and error rate |
| Protocol | The resource is NATS, Redis, PostgreSQL or ClickHouse | Connect, a round trip and read-only checks |

**Add scenario** saves a proposal as it is and opens it; **New scenario** starts a blank one of any type. A proposal starts with the default guardrails and, when it is risky, with the sandbox as its target.

### Types

| Type | What it checks | Risk |
|---|---|---|
| Smoke | Health and key endpoints answer with the expected status, in time | Read-only |
| API regression | Answers still match a recorded baseline: status, chosen headers, JSON shape and chosen values | Read-only |
| Contract | Answers match the OpenAPI document the API serves | Read-only |
| Protocol | NATS, Redis, PostgreSQL or ClickHouse answer: connect, round trip, read-only queries, server version | Read-only |
| Load | A steady rate after a ramp: latency and errors at the expected traffic | Load |
| Spike | A sudden burst on top of the normal rate, then back down | Load |
| Soak | A moderate rate held for long, to catch leaks and slow drift | Load |
| Stress | A rate that climbs step by step, to find where the service starts to fail | Load |
| Chaos | The system survives the loss of a part (see [Chaos experiments](#chaos-experiments)) | Disruptive |

A step that changes data — an HTTP method other than GET, HEAD or OPTIONS, or a protocol **Write** — makes any scenario **Writes**.

### Steps

An **HTTP step** has a method, an address, headers, a body and checks. An address starts with `http://`, `https://` or `{{base}}`, the scenario's **Base address**. Three placeholders are filled in when the step runs:

| Placeholder | Becomes |
|---|---|
| `{{base}}` | The base address on the existing system; the sandbox copy of the service in a sandbox |
| `{{run}}` | A value unique to the run, for test data that must not collide |
| `{{secret.NAME}}` | The scenario's secret `NAME` on the existing system; the value of `NAME` in `sandbox.env` in a sandbox |

**Send the resource's credentials** adds the headers, token or client certificate set on the resource, and only when the step calls the resource's own address: the same scheme, host and port. A step that points anywhere else gets none of them, so a scenario cannot carry a resource's credentials to another host. An OpenAPI document is fetched on the same terms.

A **protocol step** runs one check against the scenario's resource. On the existing system every check only reads, except **Write**:

| Check | NATS | Redis | PostgreSQL | ClickHouse |
|---|---|---|---|---|
| Connect | Connects and reads the server information | `PING` | `SELECT 1` | `SELECT 1` |
| Round trip | A ping to the server | `PING` | `SELECT 1` | `SELECT 1` |
| Publish and receive | Publishes to a test subject (`_wizmoni.test.{{run}}` by default) and waits for it; refused when a stream would keep the message | — | — | — |
| Read-only query | — | A read command such as `GET`, `EXISTS`, `TTL` or `DBSIZE` | One `SELECT`, `WITH`, `SHOW` or `EXPLAIN` statement, at most 100 rows | One `SELECT`, `WITH`, `SHOW` or `EXPLAIN` statement |
| Server version | From the server information | `INFO server` | `SHOW server_version` | `SELECT version()` |
| Write | Publishes to the test subject | Sets a test key (`_wizmoni:test:{{run}}` by default) that expires after 60 seconds | Runs your statement | Only in a sandbox |

In a sandbox the same checks run against the copy: a Redis query may be any command, and PostgreSQL and ClickHouse queries run with `psql` and `clickhouse-client` inside the container.

### Checks

Each step has checks on its answer; a step without any expects a status from 200 to 399.

| Check | On | Example |
|---|---|---|
| Status | HTTP | equals `200`, a range `200-299`, a list `200, 204` or a class `2xx` |
| Latency | HTTP and protocol | below `800` ms |
| Body | HTTP and protocol | contains `"status":"ok"`, or matches a regular expression |
| JSON value | HTTP | `$.items[0].state` equals `open`; `$.total` exists |
| Header | HTTP | `content-type` contains `json` |
| Count | Protocol | the rows or items a query returned, above `0` |

A check compares with equals, not equals, contains, does not contain, matches, below or above, or asks whether a value exists. A failed check shows what it found, except for bodies and query answers: those are checked and never stored, so *not stored* stands in their place. **Stop at the first failed step** skips the rest after a failure; otherwise every step runs. **Timeout per step** (10 seconds by default) bounds each request.

### Comparing with a baseline

**Compare with the baseline** on a step records the first answer that passes its checks: the status, the headers you list (`content-type` by default), the JSON shape — the type of every field, not its value — and the values at the paths you list. Later runs are compared with that baseline:

| Difference | Shown as | Fails the step |
|---|---|---|
| Another status | Status | Yes |
| A listed header changed (`content-type` by media type) | Header | Yes |
| A field disappeared | Missing | Yes |
| A field changed type | Type changed | Yes, except between null and a value in a field named like an id, a time or a token |
| A new field | Added | No |
| A listed value changed | Value changed | Yes |

Volatile parts do not fail a run: the shape compares types, not values; headers such as `date`, `etag`, `set-cookie` or `x-request-id` are never compared; values are compared only at the paths you choose. **Paths to ignore** leave more out: `*` matches one level (`$.*.updatedAt`), `**` any depth (`$.**.traceId`) and `[]` every array item (`$.items[].id`).

A path you add later is filled in from the next passing answer. When a change is intended, **Accept as baseline** on a run makes its answers the baseline; **Clear baseline** lets the next run record a new one. A stopped run never changes the baseline.

### Checking against an OpenAPI document

**Check against the OpenAPI document** names the document's address and an operation by its method and its path as the document writes it (`/orders/{id}`). The answer's status must be declared for that operation — exactly, as a range such as `2XX`, or as `default` — and a JSON answer must fit the declared schema: types, required fields, allowed values and constants, string lengths and patterns, number bounds, `additionalProperties: false`, `allOf`, `anyOf` and `oneOf`, with `$ref` followed. OpenAPI 3 and Swagger 2 are both read, and the document is fetched once per run. In a sandbox the agent sends back the shape of each answer rather than the answer itself, so there only types and required fields are checked.

### Load profiles

Load, spike, soak and stress put one HTTP step, the **Step under load**, under a profile. Every step runs once first; the load follows unless the run stopped at a failed step.

| Type | Profile | A proposal starts at |
|---|---|---|
| Load | A ramp from zero to **Requests a second**, then that rate for the duration | 10 a second, a 10-second ramp, 60 seconds |
| Spike | The normal rate, a burst at **Spike rate**, then the normal rate again | 10 a second with a 20-second burst of 100, 2 minutes in all |
| Soak | A ramp, then a moderate rate for long | 10 a second for 30 minutes after a 30-second ramp |
| Stress | **Increase per step** every **Step length**, up to **Highest rate** | 20 more every 30 seconds, up to 200 |

**Requests in flight at most** (20 by default) bounds concurrency: while that many wait for an answer, the next request is not sent and the log counts it. A request fails when it errors, times out or answers a status the step does not expect. The run passes when the 95th percentile and the error rate stay under the thresholds you set (errors under 1% by default; an empty field sets no limit). A stress run also says where the service **starts failing**: the highest rate in the first five seconds in which errors or the 95th percentile crossed a threshold.

A load run on the existing system is also recorded under **Load tests** as a *wizmoni scenario* test, and wizmoni analyses the resource's own metrics for those minutes as it does for a k6 summary (see [What the analysis says](#what-the-analysis-says)); **Open the load test record** on the run leads there. Sandbox runs are not recorded there: a sandbox has none of the real service's metrics.

### Secrets

Values that must not be seen, such as a test account's token, go under **Secrets** and into steps as `{{secret.NAME}}`. They are encrypted, never shown again (leaving the field empty keeps the stored value) and never sent to a sandbox: there, `{{secret.NAME}}` is read from `sandbox.env` on your machine.

## Where a test runs

### Risk levels

| Risk | Scenarios | On the existing system | In a sandbox |
|---|---|---|---|
| Read-only | Smoke, API regression, contract and protocol without a writing step | Runs at once, by hand or on a schedule | Runs |
| Writes | Any scenario with a writing step | Admin role, the name typed, guardrails; never on a schedule | Runs; the default target |
| Load | Load, spike, soak and stress | Admin role, the name typed, guardrails within hard caps; never on a schedule | Runs; the default target |
| Disruptive | Chaos experiments | Their own safety model (see [Chaos experiments](#chaos-experiments)) | — |

**Run against** in the editor sets the scenario's usual target; the run dialog can pick the other one for a single run.

### On the existing system

wizmoni sends the requests and runs the protocol checks itself, from where it runs, to the addresses configured on your resources. **Run** starts a read-only scenario at once. A risky one opens a dialog that says what it does and the guardrails it runs with, needs the admin role, and asks you to type the resource's name (the scenario's name when it has no resource). The guardrails cannot go past the hard caps of the existing system:

| Guardrail | Default | Hard cap on the existing system |
|---|---|---|
| Highest rate | 50 requests a second | 200 |
| Longest duration | 10 minutes | 15 minutes |
| Stop above this error rate | 5% | 20% |
| Stop above this 95th percentile | 3,000 ms | 30,000 ms |

The load profile is cut to the highest rate and the longest duration. Every second, once the last 10 seconds hold at least 20 requests, wizmoni compares their error rate and 95th percentile with the guardrails and stops the run at the first breach: *Stopped: too many errors* or *Stopped: too slow*. **Stop** ends any run at once. If wizmoni restarts during a run on the existing system, the run ends as *Interrupted*; nothing resumes sending load by itself.

### In a sandbox on your machine

A sandbox is a copy of the service under test and the datastores it uses, started in Docker on your own computer by your paired agent (see [Pairing your machine](11-assistant.md#pairing-your-machine)). What breaks there breaks on your machine, not in production. The person who starts a run — for a schedule, the person who turned it on — needs a paired machine that is online.

**Build from the resource** drafts the sandbox spec from what wizmoni knows, without any secret:

- **The service under test** — the image of the running revision (Cloud Run or Kubernetes), else of the container wizmoni sees, else of the last recorded deploy, with its arguments, container ports and memory limit; on Cloud Run, `PORT` is set. Environment variables come by name only: each one is a placeholder whose value you keep on your machine.
- **Dependencies** — every NATS, Redis, PostgreSQL or ClickHouse the resource has a relation to, from its official image (`nats`, `redis`, `postgres`, `clickhouse/clickhouse-server`) at the version wizmoni measured, or at `latest` with a note when the version is not known. NATS gets JetStream when the real one has it.
- For a NATS, Redis, PostgreSQL or ClickHouse resource, the copy is that datastore itself.

Notes under the spec say what wizmoni had to assume. Every field can be changed: the image, container ports, memory (128 MB to 16 GB), the port and HTTP path that say a service is ready, arguments and variables. A sandbox holds up to 6 services, and inside it services reach each other by name, so a variable such as `REDIS_URL` can be `redis://orders-cache:6379`. A value you type is stored with the scenario; for anything secret, tick **Value on my machine** and put a `NAME=value` line in `~/.wizmoni-agent/sandbox.env`, which never leaves your machine. Missing values are left unset and the run log names them. The spec's fingerprint (**Spec**) shows in the editor and in the agent's terminal, so you can see that your machine runs what you saw.

**Check my machine** says whether a sandbox can run now, and what is missing when it cannot:

| Message | What to do |
|---|---|
| No paired machine | Pair one under **Settings → My machines** |
| The agent is offline | Start it: `node ~/.wizmoni-agent/wizmoni-agent.mjs run --sandbox` |
| The agent is too old | Sandbox runs need agent 1.2.0 or later: `node ~/.wizmoni-agent/wizmoni-agent.mjs update` |
| Sandbox runs are off | Allow them on that machine: `node ~/.wizmoni-agent/wizmoni-agent.mjs sandbox on`; a running agent picks it up within 30 seconds |
| Docker does not answer | Start Docker and make sure your user can run `docker` |
| No sandbox, or one that is not valid | Build or fix it in the editor |

A sandbox run then goes like this:

1. wizmoni sends your agent the spec, the steps and the load profile. The agent checks them again, refuses anything outside the limits, and prints the fingerprint and the images in its terminal.
2. It creates a network of its own (`wizmoni-sbx-…`) and starts the dependencies, then the service under test, pulling only the images the spec names that are not on the machine yet. Every container carries the `wizmoni.sandbox` label, its memory limit, a limit of 1,024 processes and no new privileges, and publishes its ports on `127.0.0.1` only.
3. It waits up to three minutes for each service to be ready, runs the steps and the load against `127.0.0.1`, and streams each result to wizmoni as it happens.
4. When the run ends — finished, failed, stopped from wizmoni or past its time — the agent removes the containers with their volumes, the network and the files it wrote. `sandbox clean` removes anything a crashed run left behind, and the agent does the same when it starts.

A machine runs one sandbox at a time, next to its Claude requests. In a sandbox a profile may reach 2,000 requests a second and an hour, and a run lasts at most 105 minutes.

## Following a run

A run page fills in while the run lasts: every step with its state, time, status and checks — open one for its checks, its differences from the baseline and its contract issues — the log, the services of a sandbox with their published ports, and for a load run the requests, failures and latency second by second with the guardrails drawn in. **Stop** ends the run; **Run again** starts the scenario anew; **Accept as baseline** makes the run's answers the baseline.

| Result | When |
|---|---|
| Passed | Every step passed and, for a load run, the thresholds held |
| Failed | A step failed, or the load crossed a threshold |
| Aborted | It was stopped, by hand or by a guardrail |
| Inconclusive | Nothing could be judged: the sandbox never became ready, the agent did not finish, wizmoni restarted, or no request was answered |

## Schedules

**Schedule** takes a five-field cron expression (minute, hour, day of the month, month, weekday) and a time zone, and **Run on this schedule** turns it on. Read-only scenarios can run on a schedule against the existing system; any scenario can run on a schedule in a sandbox, on the machine of the person who turned the schedule on. A risky scenario on the existing system is never scheduled. A scheduled run shows *Scheduled* as how it started; when no machine of that person can run a sandbox at that time, the run is skipped and the next one starts on time.

Channels that take the **Tests** notifications hear about schedules: *Scheduled test failed* when a scheduled run fails after a passing one (or on its first run), naming the first failed step, and not again until a scheduled run passes; *Scheduled test did not run* when a run cannot start (no machine for the sandbox, no base address) or ends before it can judge anything, once per reason. A run skipped because the previous one is still going is not announced: that run's own result is. See [Notifications](10-notifications.md).

## Load tests

A k6 run says what its clients saw; wizmoni adds what the service did in the same minutes, so a load test becomes a measured capacity per instance. A load run of a scenario on the existing system lands here too (see [Load profiles](#load-profiles)).

### Importing a summary

**Import k6 summary** (developer role) takes a file or pasted JSON of up to 2 MB in any of the three forms k6 writes: the file of `k6 run --summary-export=summary.json`, the `data` object `handleSummary()` receives, or the machine-readable summary of newer k6 versions. Name the test and link the **resource under test**, the API or worker the load reached. wizmoni places the test window from the summary: the end time it carries, or the import time, minus the test's duration. When you import later than the test ran, give the start and end yourself. Enter the instance count only when wizmoni does not measure it (an API or worker without a platform).

### From CI

Create an ingest token with the **Load tests (k6)** scope under **Project settings → Ingest**, keep it in a CI secret, and post the summary after the test. The **Load tests** tab shows the command with your console's address and your resource:

```bash
k6 run --summary-export=summary.json load.js
curl -sS -X POST "https://wizmoni.example.com/api/ingest/loadtests?resource=orders-api&name=nightly-load" \
  -H "Authorization: Bearer $WIZMONI_INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @summary.json
```

| Query parameter | Meaning |
|---|---|
| `resource` | the resource's name or id; omit it to keep the test unlinked |
| `name` | the test's name; `k6 <date and time>` when omitted |
| `instances` | instance count, when wizmoni does not measure it |
| `startedAt`, `endedAt` | the window, as ISO time or epoch seconds or milliseconds, when the test did not just end |

The answer is `201` with the test's address in the console, its window, the request rate, whether the service saturated and why, the capacity per instance and whether it is measured or a lower bound. `401` means the token is missing, revoked, expired or without the scope; `404` an unknown resource; `400` a body that is not a k6 summary, a resource that is not an API or a worker, or an unusable window; `413` a body over 2 MB. A test may last up to 24 hours and cannot end in the future.

### What the analysis says

For the test window wizmoni reads the linked resource's own metrics: the served rate, the instances, latency and errors and, for a worker, the backlog. The service **saturated** when any of these signals fired:

| Signal | Fires when |
|---|---|
| Thresholds crossed | a k6 threshold failed |
| Client-side failures | k6 saw more failed requests than the resource's error limit (1% by default) |
| Latency climbed | the p95 k6 saw exceeds the resource's latency limit, or the server's latency in the last third of the test is at least twice the first third |
| Server errors | the server's error share went over the error limit |
| Backlog grew | a worker's backlog grew by more than 2% of what it processed (at least 50 messages) |

The peak rate is the highest rate the server sustained for three readings in a row, divided by the instances running at that peak. When the service saturated, that is the **measured capacity** per instance. When it did not, the service could take more, and the figure is only a **lower bound**: run a heavier test. Without server metrics for the window, the client's request rate is used instead.

**Apply to capacity** (admin role) writes the figure, rounded, into the resource's **capacity per instance** setting, which API forms now have as well as worker forms. From then on the what-if, the capacity rules and the forecast limits use the measured number instead of an estimate. **Analyse again** re-reads the server metrics, for example after late collections; deleting a test leaves an applied capacity as it is.

## Chaos experiments

A chaos experiment states a hypothesis — *if one worker goes away, the backlog stays under 10,000 and drains within 5 minutes* — applies a fault, watches the metrics and gives a verdict. Run them in staging first. **Plan an experiment** in **Planning → Dependencies** opens this tab with the resource as the target.

### Safety model

- **Off by default.** An admin turns experiments on per project by typing the project's slug; the tab then says since when. They cannot be turned off while a run is active.
- **One run at a time** per project; starting one asks you to type the target's name.
- **Recorded before applied.** The run is written before the platform is touched. If the platform refuses the change, the run ends at once as *The fault could not be injected* and nothing was tested.
- **Automatic rollback with retries.** When the fault ends — its time is up, a guardrail trips, someone presses **Stop now**, or the target was removed — wizmoni restores the previous instance count, retrying after 15 s, 30 s, 1 min and up to every 10 min until it succeeds.
- **An alarm when it cannot.** After three failed attempts a critical **Chaos rollback failed** finding opens and notifies like any other critical finding. Restore the count on the platform yourself and press **I restored it by hand** on the run: retries stop and the finding resolves.
- **Guardrails** are read every 10 seconds; the first breach ends the fault immediately and rolls it back.
- **Quiet alerts**, when chosen, hold new findings of the affected resources until the recovery window ends; what is still open then is announced. The rollback alarm is never held.

### Writing an experiment

| Field | Meaning |
|---|---|
| Target | the resource the fault hits |
| Hypothesis | what you expect, in your own words |
| Fault | **Scale down**: an API or worker whose number of instances is fixed runs N instances, fewer than now — on Cloud Run with manual scaling, ECS without automatic scaling, App Service, Kubernetes or Docker Compose; or **Manual fault**: steps you apply yourself, with how to undo them |
| Fault duration | 1 to 60 minutes |
| Recovery window | 1 to 120 minutes after the fault (15 by default) in which the metrics should come back |
| Expectations | conditions that must hold during the fault, such as `api.error_pct ≤ 1`; a broken one fails the run without stopping it |
| Guardrails | conditions that stop the fault at once, such as `worker.backlog ≤ 50000` |
| Quiet alerts | hold new alerts of the affected resources during the run |

Conditions name any metric key of any resource in the project with `≤` or `≥` and a number; the form offers the keys the resource reports.

### A run, and its verdict

A run is *running* while the fault is on, *recovering* during the recovery window and *completed* once judged. wizmoni compares three phases: a **baseline** of the 15 minutes before the start, the **fault**, and the **recovery** window. It watches the target's key metrics, those of every resource in its blast radius (see [Capacity and system analysis](07-capacity.md)) and every metric named in a condition, up to 60 series. A series is **affected** when it leaves its baseline band during the fault — the largest of three standard deviations, 10% of the baseline and 2% of the series' largest reading — and **recovered** at the first of two readings back inside that band. The run page draws every watched series with markers for the start, the end of the fault and the recovery.

| Verdict | When |
|---|---|
| Passed | every expectation held and every affected series recovered within the window |
| Failed | an expectation broke, or something did not recover in time |
| Aborted | a guardrail tripped, the run was stopped, the target was removed, or the fault could not be injected |
| Inconclusive | not enough data to judge an expectation or the recovery |

A run in recovery is judged as soon as everything has recovered, or at the end of the window; **Finish and judge now** judges it with what is there. While a run is active, the other tabs of Tests and every Planning tab show a banner with **Stop now**.

## What is kept

- **Scenarios** — steps, checks, limits, the sandbox spec and the schedule; secrets encrypted with `AUTH_SECRET`; the baseline, which holds statuses, the listed headers, JSON shapes and the listed values, never a whole answer.
- **Runs** — the plan, each step's state, time, status, checks, differences and contract issues, the last 400 log lines, one load point per second for up to two hours, and the summary. Bodies and query answers are checked and never stored. Completed runs are deleted after 90 days; load test records stay until you delete them.
- **On your machine** — `sandbox.env` stays there, and a sandbox's containers, network and files are removed after each run. Only results come back.

## Roles and audit

| Action | Role |
|---|---|
| Read every tab, scenario and run | Viewer |
| Scan a resource; create, change, schedule and delete scenarios; run a read-only scenario, or any scenario in a sandbox; stop a run; accept or clear a baseline; import or re-analyse a load test; stop a chaos run or judge it now | Developer |
| Run a scenario that writes or puts load on the existing system; apply or delete a load test; turn chaos on or off; write, delete and start experiments; confirm a manual restore | Admin |

The audit log records scenarios created, changed, deleted and scheduled, every run started by hand with its target, runs stopped by hand, baselines accepted and cleared; and load tests imported (with the token that sent them), applied and deleted, chaos switched on and off, experiments created, updated and deleted, and each chaos run's start, failed start, end, rollback, manual restore and verdict.

## Example

`orders-api` runs on Cloud Run behind `https://orders.example.com`, with a health check on `/healthz`, an OpenAPI document at `/openapi.json` and a relation to the Redis `orders-cache`. Scanning it proposes a smoke scenario (the health check and `GET /orders?limit=1`), an API regression of the same two requests, a contract scenario with 12 GET operations and the four load profiles. The regression scenario runs every hour on the existing system and records its baseline on the first run. A week later a deploy renames `total` to `amount` in the orders list: the next run fails with *Missing* `$.items[].total` and *Added* `$.items[].amount`, and the contract scenario reports that `$.items[0].total` is required but missing. Since the change was meant, the developer updates the document and accepts the new answers as the baseline.

Before a sales campaign, the stress proposal runs in a sandbox on a developer's laptop. The agent starts `redis:7.2` and the image of the running revision on a network of their own, waits for `/healthz`, adds 20 requests a second every 30 seconds and reports that errors cross 1% at 140 requests a second, then removes both containers. Run on the existing system instead, the same profile would have needed the admin role and the service's name typed, and would have stopped at 200 requests a second, after 15 minutes, or at the first breach of its guardrails.

The load tests and chaos experiments of the workers behind it tell the rest. A k6 run from CI against two worker instances saturates at 230 messages a second (the backlog grew): a measured 115 per instance, applied to the worker. A chaos run scales the workers from 3 to 1 for 5 minutes with the guardrail `worker.backlog ≤ 50000`: the backlog peaks at 8,000 and drains 4 minutes after the rollback, so the hypothesis passes and **Planning → Dependencies** shows the workers as proved.

<!-- foot -->
← Previous: [CI/CD providers: GitLab CI, Cloud Build and Argo CD](36-ci-cd-providers.md) · [Documentation](README.md) · Next: [Bots](38-bots.md) →
<!-- /foot -->
