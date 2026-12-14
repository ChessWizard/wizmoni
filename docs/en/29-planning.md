<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/29-planning.md)
<!-- /nav -->

# Planning

**Operate → Planning** answers the questions that come before an outage: when will a limit be reached at today's growth, what does a target such as 50 million messages a day need, how much can one instance really carry, and does the system behave as we believe when a part of it goes away. Every answer starts from figures wizmoni measured; nothing is a rule of thumb.

## The five tabs

| Tab | Question | Built from |
|---|---|---|
| Forecast | When does each metric reach its limit? | 28 days of hourly history per metric |
| What-if | What does more load need, and when does it arrive? | The system model, a growth factor, a target rate or a daily volume |
| Load tests | How much does one instance carry? | k6 summaries plus wizmoni's own metrics for the test window |
| Chaos | Does the system survive the loss of a part? | Experiments that scale a service down, or a fault you apply by hand, judged against a baseline |
| Dependencies | What stops if this goes down? | The topology, the failure behaviour you declare per relation and the last chaos run |

The tab you are on is kept in the address (`?tab=forecast`), so a link opens the same view. The old **Insights → Capacity** address opens **Planning → What-if**.

## Forecast

Every hour wizmoni reads the last 28 days of hourly history for each metric below and fits a trend plus a repeating pattern: a weekly pattern from 14 days of history, a daily one from 2 days, none before that. A metric needs at least 12 hourly points, about half a day, before it is forecast; until then the page lists it as still collecting.

| Kind | Metrics forecast (limit) |
|---|---|
| NATS server | JetStream storage (the server's JetStream limit), stored bytes, publish rate |
| Cluster | JetStream storage (the cluster's limit), incoming load |
| Redis | memory (`maxmemory`), client connections (100%), commands per second |
| PostgreSQL | connections (100%), transaction ID wraparound (100%), database size, transactions per second |
| ClickHouse | memory (100%), stored bytes, inserted rows per second |
| API | request rate (modelled capacity), concurrency (100%), CPU and memory (100%) |
| Worker | arrival rate (modelled capacity), backlog, CPU and memory (100%) |
| Endpoint | latency |

Sizes use each hour's average; rates, percentages and counts use each hour's busiest reading, because capacity runs out at the peak. A limit is a fixed ceiling (100%), a limit the resource reports itself (JetStream storage, `maxmemory`) or, for APIs and workers, the capacity the system model gives them. A metric without a limit is still forecast, so its growth shows.

**Confidence** comes from a replay: wizmoni fits the first four fifths of the history, predicts the last fifth and compares. *High* needs 14 days of history and an error of at most 10%, *medium* 3 days and at most 25%; anything else is *low*.

The table shows, for each metric, the value now, its limit and where that limit comes from, the growth per week, the pattern, the confidence, the date it reaches the target utilisation (set under **Settings → General**, 70% by default), the date it reaches the limit, and the earliest date. Open a row for the chart: the solid line is the measured history, the dashed line the expected path, the shaded band the range the value stays in about 80% of the time, with lines at the limit and the target. The *earliest* date is where the upper edge of the band crosses the limit. The forecast reaches 30 days ahead; a crossing further out is extended along the trend, up to a year, and marked as an extrapolation.

| Status | Meaning |
|---|---|
| Critical | already at the limit, or forecast to reach it within the critical window (3 days by default) |
| Soon | forecast to reach it within the warning window (14 days by default) |
| OK | later than that, not at all, or the confidence is low |
| No limit | the metric has no limit; only its growth is shown |

### Forecast alerts

With **Open findings for limits forecast to be reached** on (the default), the hourly check opens a **Limit forecast to be reached** finding for every metric in the warning window — a warning, critical inside the critical window — saying where the metric stands, in how many days it reaches its limit and how fast it grows. The finding resolves by itself when the forecast moves out of the window, for example after you raise the limit or once a one-off backfill stops weighing on the trend. A low-confidence forecast never alerts. Both windows are 1 to 90 days and the critical one cannot be longer than the warning one; turning the alerts off resolves the open forecast findings. Changing these settings needs the admin role and is audited.

## What-if

The load scenarios formerly under **Insights → Capacity** live here. Pick what grows (the whole system, or one service and everything it feeds) and how much:

- **Factor** — ×1.5 to ×10, or any number.
- **Target rate** — for one service, a rate per second, turned into a factor of today's.
- **Daily volume** — for one service, a volume per day such as `50M`, `2.5 million`, `50,000,000`, `2,5 milyon`, `750 bin`, `1.5k` or `2 milyar`.

A daily volume is turned into the rate of the busiest hour: volume ÷ 86,400 × the **peak factor**. The peak factor is measured from the service's last 7 days (the busiest hour divided by the daily average) and can be typed instead; 1.5 is assumed until there is a week to measure. Its ratio to today's rate is the factor the simulation applies; the scenario then says, for every dimension, the figure under that load, the limit and the action, as described in [Capacity and system analysis](07-capacity.md).

The **growth timeline** above the results puts dates on it:

| Tile | What it says |
|---|---|
| Today, per day | the average daily volume of the last days and the peak factor |
| Weekly growth | how much the daily volume changed per week, fitted over full days (it needs 7 of them) |
| Reaches the target | when the daily volume reaches your target at that growth |
| First limit | the daily volume at which the first resource saturates, and when that comes at that growth |

Dates assume the growth of the last weeks continues in a straight line. Check them against the Forecast tab, which also sees daily and weekly patterns.

## Load tests

A k6 run says what its clients saw; wizmoni adds what the service did in the same minutes, so a load test becomes a measured capacity per instance.

### Importing a summary

**Import k6 summary** (operator role) takes a file or pasted JSON of up to 2 MB in any of the three forms k6 writes: the file of `k6 run --summary-export=summary.json`, the `data` object `handleSummary()` receives, or the machine-readable summary of newer k6 versions. Name the test and link the **resource under test**, the API or worker the load reached. wizmoni places the test window from the summary: the end time it carries, or the import time, minus the test's duration. When you import later than the test ran, give the start and end yourself. Enter the instance count only when wizmoni does not measure it (an API or worker without a platform).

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

A chaos experiment states a hypothesis — *if one worker goes away, the backlog stays under 10,000 and drains within 5 minutes* — applies a fault, watches the metrics and gives a verdict. Run them in staging first.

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
| Fault | **Scale down**: an API or worker on Cloud Run (manual scaling), Kubernetes or Docker Compose runs N instances, fewer than now; or **Manual fault**: steps you apply yourself, with how to undo them |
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

A run in recovery is judged as soon as everything has recovered, or at the end of the window; **Finish and judge now** judges it with what is there. While a run is active, every Planning tab shows a banner with **Stop now**.

## Dependencies

For each resource the tab answers *if this goes down, what happens?* It lists the resources that stop or suffer, directly or further along a path, with the traffic involved. For each direct dependent you declare how it behaves while the resource is gone, with a note:

| Behaviour | Meaning |
|---|---|
| Fails | it stops working |
| Degrades | it keeps working with less, such as serving from a cache |
| Queues and catches up | work waits and is done afterwards |
| Unaffected | it does not notice |
| Unknown | not declared yet |

*Fails* and *Unknown* count as **hard** dependencies. Resources are sorted by risk: hard dependencies count double and a single point of failure adds more. Each row shows the last chaos run on that resource, whose verdict is the proof; runs that could not inject their fault do not count. **Plan an experiment** opens the Chaos tab with the resource as target. The tiles count declared behaviours, hard dependencies, single points of failure and resources proved by a passing chaos run. Declaring behaviour needs the admin role and is audited.

## Roles and audit

| Action | Role |
|---|---|
| Read every tab | Viewer |
| Import or re-analyse a load test; stop a chaos run or judge it now | Operator |
| Forecast alert settings; apply or delete a load test; turn chaos on or off; write, delete and start experiments; confirm a manual restore; declare dependency behaviour | Admin |

The audit log records forecast settings, load tests imported (with the token that sent them), applied and deleted, chaos switched on and off, experiments created, updated and deleted, and each run's start, failed start, end, rollback, manual restore and verdict.

## Example

A Redis's memory grows about 11% a week. The forecast says *Soon*: 90% of `maxmemory` now, the limit in about 7 days, the earliest in 6, with high confidence, and a warning finding opens. Meanwhile the target is 50 million webhooks a day: the what-if, scoped to the edge API with a measured peak factor of 1.5, turns that into 868 requests a second at the busiest hour, ×2.9 today's. It says the webhook workers need 9 instances against a cap of 6, and the timeline puts that volume 14 weeks away at today's growth. A k6 run from CI against two worker instances saturates at 230 messages a second (the backlog grew): a measured 115 per instance, applied to the worker. A chaos run scales the workers from 3 to 1 for 5 minutes with the guardrail `worker.backlog ≤ 50000`: the backlog peaks at 8,000 and drains 4 minutes after the rollback, so the hypothesis passes and the dependency view shows the workers as proved.

<!-- foot -->
← Previous: [Traces](28-traces.md) · [Documentation](README.md) · Next: [Costs](30-costs.md) →
<!-- /foot -->
