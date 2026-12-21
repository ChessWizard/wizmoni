<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/07-capacity.md)
<!-- /nav -->

# Capacity and system analysis

wizmoni reads the project as one graph: every resource with what it carries and the most it can carry, every relation with the flow along it. Two screens work on that graph: **Insights → System analysis** says how the parts behave together today, **Planning → What-if** projects them under more load. [Planning](29-planning.md) also forecasts when limits are reached, and [Tests](37-tests.md) measure capacity with load tests and prove resilience with chaos experiments. Neither invents a number: every figure is measured, and every projection is a measured figure times a factor.

## The model behind both

Each kind of resource is read into the same vocabulary by an adapter, so the analyses do not depend on the technology:

| Kind | Work per second | Capacity | Dimensions it reports |
|---|---|---|---|
| Worker | arrival on its consumers | per-instance rate × instances, now and at the instance cap | one per consumer |
| API | requests | instances × concurrency ÷ mean latency, now and at the cap | concurrent requests |
| NATS | messages in | — | each stream's stored bytes, JetStream storage, CPU |
| Redis | commands | commands ÷ main-thread CPU share | memory, main-thread CPU, client connections |
| Endpoint | — | — | latency only; it is someone else's service |

A new kind of resource needs only its adapter (`src/core/system/adapters.ts`); the analyses and screens follow.

## System analysis

Pick a question at the top of **Insights → System analysis**:

- **Flow balance** — for every stream on every hub: who writes into it, who reads it, and whether each reader keeps up. A consumer is *falling behind* when its backlog grows faster than noise or it receives more than it can process now, *little headroom* above the target utilisation or close to its instance cap, *keeping up* otherwise. The panel also gives the most the flow can carry before its slowest consumer, at its largest size, falls behind.
- **End-to-end path** — every route work takes from one service: into hubs, through their consumers, and on to what they call or use. Each step shows its rate and how many times today's flow it can take at its largest size; the step with the least room is the bottleneck. The latency adds measured service latencies and the time a message waits in each backlog.
- **Blast radius** — what stops if one resource goes down. Producers to a failed hub cannot publish, its consumers starve, and the starvation travels on to whatever those consumers fed. Callers of a failed service or store are named but not followed: they may retry or degrade.
- **Single points of failure** — resources without redundancy (one NATS replica, a Redis without a replica, a service capped at one instance), ranked by how many resources depend on them.

**Findings and advice** lists what the computation found, in plain sentences. **Interpret with Claude** sends the computed result, in names and rounded numbers, with the project context; Claude writes the assessment and the prioritised actions. Pick the model and effort for that call next to the button; the analysis is kept under **Insights → Analyses**. If the call fails, the panel says why in plain words and **Try again** repeats it in place.

**Claude's system assessment**, at the end of the page, is Claude's own reading of the whole analysis, made on a schedule once you turn it on (every 24 hours by default, see [Scheduled Claude analyses](11-assistant.md#scheduled-claude-analyses)) rather than when someone presses a button. Claude reviews the flows, the paths from each entry point and the single points of failure against the collected history and the incidents and deploys of the last 30 days, and says for each what it expects: a risk, a date when it sees a limit coming, how sure it is and the assumptions behind it. Its note on a flow appears in that flow's row. The panel shows when the assessment was produced, by which model, from which window of data, when the next one is due and how many of the day's scheduled calls are used; **Run now** (developers and above) runs one at once. Every figure on the page is marked *Measured*, *Computed estimate* or *Claude assessment*, with its time, so a number from the formula is never mistaken for Claude's reading or the other way round.

## Load scenarios

**Planning → What-if** runs a scenario (the old **Insights → Capacity** address leads there):

- **What grows** — the whole system, or one service and everything it feeds. Scoped to a service, only the flows that service starts are scaled; the rest stays as measured.
- **How much** — a factor (×1.5 to ×10, or any number), or, for one service, a target rate or a daily volume such as `50M`. Both are turned into a factor of today's rate; a daily volume goes through the busiest hour, using the peak factor measured over the last week, and a growth timeline dates when that volume and the first limit arrive ([Planning](29-planning.md#what-if)).
- **Target utilisation** — the share of a limit you are willing to use, leaving the rest for spikes.

For every dimension the table shows the figure now, under the scenario, the limit and the action: run N instances, raise the instance cap to N, grow to a size, or raise a setting. **Breaks first** names the resource and the factor at which a measured limit is reached first.

| Outcome | Meaning |
|---|---|
| Enough | stays under the target utilisation |
| Above target | under the limit, over the target |
| Raise | the limit is reached; it can be raised |
| Over the cap | more instances than the cap allows |
| Verify | more instances look needed, but the per-instance rate was measured on a queue that never backed up, so the need is an upper bound |
| Not measured | a figure the projection needs is missing |

## Reading it correctly

- Rates come from the latest collections. Run a scenario on a busy hour, not a quiet one.
- A per-instance rate marked *lower bound* comes from a worker that was never saturated. Measure it with a load test and apply the result ([Tests → Load tests](37-tests.md#load-tests)), or let a queue back up once, before buying capacity on its account.
- A stream with an age limit stores byte rate × age; one without stores what it holds now. Redis memory is assumed to grow with traffic; a cache with a fixed key space grows less.

## Example

An API writes two streams; a worker reads each. Flow balance shows the orders consumer *falling behind* by 5 messages a second while the events consumer keeps up. The path from the API names the orders worker as the bottleneck at ×1.7 of today's flow. A ×2 scenario for the API then says: the orders worker needs 18 instances against a cap of 10 (*over the cap*), the orders stream stays under its byte limit, and JetStream storage has room. Interpret with Claude turns that into the order of changes and what to watch.

<!-- foot -->
← Previous: [Findings and rules](06-findings-rules.md) · [Documentation](README.md) · Next: [Flows and autoscaling](08-flows.md) →
<!-- /foot -->
