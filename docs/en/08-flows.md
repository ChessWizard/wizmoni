<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/08-flows.md)
<!-- /nav -->

# Flows and autoscaling

A flow is a trigger, an optional condition and an action. New flows start **disabled** and in **dry run**.

## Triggers

| Trigger | Runs |
|---|---|
| Interval | Every N seconds (15 s to 24 h) while the flow is enabled |
| Schedule | At the minutes a five-field cron expression names, read on the wall clock of a time zone (`0 9 * * 1-5` in `Europe/Istanbul` is 09:00 on weekdays there). The editor lists the next runs. |
| Finding | When a finding opens or escalates for chosen rules (or any rule) at or above a severity |
| External call | When something calls the flow's secret URL |

A schedule needs nothing outside wizmoni, so it works the same in a cloud and on premises. If wizmoni was down at a scheduled minute, the run happens when it is back, as long as that is within three hours; older missed runs are skipped rather than fired in a burst.

An external call is a `POST` to `/api/flows/<id>/trigger` with the header `x-wizmoni-token: <token>`. The flows page shows the exact commands for `curl`, Cloud Scheduler (`gcloud scheduler jobs create http`), a crontab line and a Kubernetes CronJob (`kubectl create cronjob`). **Rotate token** invalidates the old URL. Comparison is constant-time.

## Condition

Optional: a metric of a resource, an operator (`>`, `>=`, `<`, `<=`, `==`, `!=`), a value and a duration. The condition holds only when every collection inside the duration satisfies it; with no data it never holds.

## Actions

| Action | Does |
|---|---|
| Set a service's instances | Scales a worker or an API to a fixed count |
| Autoscale a worker | Sizes a worker from one of its consumes relations |
| Resize a service | Sets the CPU and memory of a worker's or an API's container (Cloud Run service or worker pool, Kubernetes). Cloud Run rolls out a new revision; Kubernetes rolls the pods. A flow that finds the size already right does nothing. |
| Send a notification | Adds a notification with a severity and message |
| Call a webhook | POSTs `{source, flow, project, at}` as JSON to a URL |
| Run a backup | Runs a backup policy |

CPU is given in cores (`1`, `2`) or millicores (`500m`), memory with a unit (`512Mi`, `2Gi`). Cloud Run accepts only certain pairs (2 CPU needs at least 1 GiB); the platform's refusal is recorded on the run.

## How autoscaling decides

For the chosen relation, with arrival rate *a*, backlog *b*, per-instance rate *r*, target utilisation *u* and drain time *d*:

required = ⌈(a + b ÷ d) ÷ (r × u)⌉, kept between the minimum and maximum.

- Up: at most **largest step** instances per run toward the requirement.
- Down: only after the backlog has been empty for the **quiet period**, also one step at a time, so a lull between bursts does not shed instances about to be needed.
- No per-instance rate yet: steps up while the backlog grows, otherwise holds.

Every run records its outcome — acted, dry run, skipped or failed — and a reason in words, for example *Arrival 160/s with a backlog of 4,800 needs 10 instances: scale from 3 to 5.* A **cooldown** (300 s by default) blocks the action after it acted.

## Dry run and going live

In dry run a flow decides and notifies what it would have done, and changes nothing. Watch a few runs, then **Go live**. **Run now** runs a flow once regardless of its trigger. Disabling stops interval and finding triggers; external calls to a disabled flow are refused.

## Where it runs

Flows run inside wizmoni, so they work the same on Google Cloud, on premises or on a laptop; the platform only matters for the scaling and resizing call. What drives a flow is a separate choice:

- **wizmoni's own scheduler** — interval and schedule triggers. Nothing to set up, and it keeps running wherever wizmoni runs. This is the default answer on premises.
- **An outside scheduler** — Cloud Scheduler, a crontab, a Kubernetes CronJob or CI calling the external trigger. Use it when wizmoni's background jobs are off on that instance, or when the schedule belongs with other jobs you already keep there. Cloud Scheduler must be able to reach wizmoni's address: a public HTTPS address, or a private one through Cloud Run's internal ingress, a load balancer or a VPC.

## Example: scale and size a worker from the backlog and the clock

The flows that keep a NATS consumer's workers right-sized, from the measured backlog and from a time of day:

1. **Autoscale during the day.** Trigger *On an interval*, every 60 s. Action *Autoscale a worker*: the order worker, its relation to the `orders` consumer, minimum 2 and maximum 20 instances, drain the backlog within 120 s, target utilisation 70%, largest step 4, scale down after a quiet period of 600 s. Leave it in dry run for a day and read the reasons it records.
2. **Bigger instances for the nightly batch.** Trigger *On a schedule*, `0 1 * * *` in your time zone. Action *Resize a service*: `2` CPU and `2Gi`. A second flow at `0 6 * * *` sets `1` CPU and `512Mi` again.
3. **Hold back when NATS is the bottleneck.** On the autoscale flow, the condition `server.cpu` of the NATS resource `<` 80 for 300 s keeps more consumers from piling onto a saturated server.
4. **From an outside scheduler instead.** Make the nightly flow's trigger *External call* and paste the `gcloud scheduler jobs create http … --schedule="0 1 * * *"` command the flows page shows, or the crontab line on premises.

<!-- foot -->
← Previous: [Capacity and system analysis](07-capacity.md) · [Documentation](README.md) · Next: [Backups](09-backups.md) →
<!-- /foot -->
