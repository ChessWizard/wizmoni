<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/29-planning.md)
<!-- /nav -->

# Planning

**Operate → Planning** answers the questions that come before an outage: when will a limit be reached at today's growth, what does a target such as 50 million messages a day need, and what stops when a part of the system goes away. Every answer starts from figures wizmoni measured; nothing is a rule of thumb. How much one instance really carries, and whether the system survives the loss of a part, are measured under [Tests](37-tests.md) with load tests and chaos experiments.

## The three tabs

| Tab | Question | Built from |
|---|---|---|
| Forecast | When does each metric reach its limit? | 28 days of hourly history per metric |
| What-if | What does more load need, and when does it arrive? | The system model, a growth factor, a target rate or a daily volume |
| Dependencies | What stops if this goes down? | The topology, the failure behaviour you declare per relation and the last chaos run |

The tab you are on is kept in the address (`?tab=forecast`), so a link opens the same view. The old **Insights → Capacity** address opens **Planning → What-if**. Load tests and chaos experiments moved to **Tests**; `?tab=loadtests`, `?tab=chaos` and the addresses of single tests and runs open them there.

## Forecast

Every hour wizmoni reads the last 28 days of hourly history for each metric below and fits a trend plus a repeating pattern: a weekly pattern from 14 days of history, a daily one from 2 days, none before that. A metric needs at least 12 hourly points, about half a day, before it is forecast; until then the page lists it as still collecting.

| Kind | Metrics forecast (limit) |
|---|---|
| NATS server | JetStream storage (the server's JetStream limit), stored bytes, publish rate |
| Cluster | JetStream storage (the cluster's limit), incoming load |
| Redis | memory (`maxmemory`), client connections (100%), commands per second |
| PostgreSQL | connections (100%), transaction ID wraparound (100%), storage of a managed database or its machine (100%), database size, transactions per second |
| ClickHouse | memory (100%), stored bytes, inserted rows per second |
| API | request rate (modelled capacity), concurrency (100%), CPU and memory (100%) |
| Worker | arrival rate (modelled capacity), backlog, CPU and memory (100%) |
| Machine | disk, memory and processor (100%) |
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

With **Open findings for limits forecast to be reached** on (the default), the hourly check opens a **Limit forecast to be reached** finding for every metric in the warning window — a warning, critical inside the critical window — saying where the metric stands, in how many days it reaches its limit and how fast it grows. The finding resolves by itself when the forecast moves out of the window, for example after you raise the limit or once a one-off backfill stops weighing on the trend. A low-confidence forecast never alerts ahead of time; when such a metric is already past its limit, or when the limit is a worker's capacity worked out from a *lower bound* per-instance rate (one that was never saturated, so the real capacity is higher), the finding is only informational: it opens no incident, sends no page and never colours the status page. Both windows are 1 to 90 days and the critical one cannot be longer than the warning one; turning the alerts off resolves the open forecast findings. Changing these settings needs the admin role and is audited.

### Claude's forecast assessment

The forecast is a formula: it extends the history it is given. Once you turn it on, every 12 hours by default (see [Scheduled Claude analyses](11-assistant.md#scheduled-claude-analyses)), Claude reviews it with what a formula does not see — the incidents and deploys of the last 30 days and the project's history digest — and writes **Claude's forecast assessment** at the end of the tab. For each metric it names, Claude gives the date it expects, whether it agrees with the computed date, expects it sooner or later or thinks it unlikely, and how sure it is. That note sits in the metric's row under the computed dates, which stay as they are, and in its chart's details with Claude's reasoning. The assessment adds the assumptions Claude made, the actions it suggests and what to watch, with when it was produced and the window of data it read. **Run now** (developers and above) runs it at once, and every run is kept on **Insights → Analyses**. Below the table, **Sources** says when the figures were *Measured*, when the *Computed estimate* was made and when the *Claude assessment* was produced.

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

### Claude's what-if assessment

Once you turn it on, every 24 hours by default, Claude reviews the whole system at ×1.5, ×2, ×3 and ×5 and the growth of each entry point, with the incidents and deploys of the last 30 days and the history digest, and writes **Claude's what-if assessment** at the end of the tab: which limit it expects to be reached first and when, whether the computed dates look right to it, the assumptions it made and the order of changes. A scenario for the whole system at one of those factors shows Claude's note for that step under the results, and an entry point's growth timeline shows Claude's note about that entry point. The scenario you run is always computed on the spot from the latest measurements; Claude's assessment says when it was produced and from which window of data, so an older reading is not taken for today's. **Run now** (developers and above) runs it at once, and every run is kept on **Insights → Analyses**.

## Load tests

Load tests are now under **Tests → Load tests**: importing a k6 summary, posting one from CI with an ingest token and reading the analysis are described in [Tests → Load tests](37-tests.md#load-tests).

## Chaos experiments

Chaos experiments are now under **Tests → Chaos**, with the same safety model, form and verdicts: see [Tests → Chaos experiments](37-tests.md#chaos-experiments). While a chaos run is active, every Planning tab still shows a banner with **Stop now**.

## Dependencies

For each resource the tab answers *if this goes down, what happens?* It lists the resources that stop or suffer, directly or further along a path, with the traffic involved. For each direct dependent you declare how it behaves while the resource is gone, with a note:

| Behaviour | Meaning |
|---|---|
| Fails | it stops working |
| Degrades | it keeps working with less, such as serving from a cache |
| Queues and catches up | work waits and is done afterwards |
| Unaffected | it does not notice |
| Unknown | not declared yet |

*Fails* and *Unknown* count as **hard** dependencies. Resources are sorted by risk: hard dependencies count double and a single point of failure adds more. Each row shows the last chaos run on that resource, whose verdict is the proof; runs that could not inject their fault do not count. **Plan an experiment** opens **Tests → Chaos** with the resource as target. The tiles count declared behaviours, hard dependencies, single points of failure and resources proved by a passing chaos run. Declaring behaviour needs the admin role and is audited.

## Roles and audit

| Action | Role |
|---|---|
| Read every tab | Viewer |
| Run Claude's forecast or what-if assessment now | Developer |
| Forecast alert settings; declare dependency behaviour | Admin |

The audit log records forecast settings and declared dependency behaviour. Load tests and chaos experiments are audited as described under [Tests](37-tests.md#roles-and-audit).

## Example

A Redis's memory grows about 11% a week. The forecast says *Soon*: 90% of `maxmemory` now, the limit in about 7 days, the earliest in 6, with high confidence, and a warning finding opens. Meanwhile the target is 50 million webhooks a day: the what-if, scoped to the edge API with a measured peak factor of 1.5, turns that into 868 requests a second at the busiest hour, ×2.9 today's. It says the webhook workers need 9 instances against a cap of 6, and the timeline puts that volume 14 weeks away at today's growth. How the workers' capacity was measured with a load test, and their resilience proved with a chaos run, is told in the [Tests example](37-tests.md#example).

<!-- foot -->
← Previous: [Traces](28-traces.md) · [Documentation](README.md) · Next: [Costs](30-costs.md) →
<!-- /foot -->
