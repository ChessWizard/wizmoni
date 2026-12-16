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
| Deploy regression | When the [regression watch](34-delivery.md#regression-watch) confirms a regression after a deploy to one of the chosen servers, or to any server when none is chosen |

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
| Start a pipeline | Starts a workflow of a connected repository on a branch or tag, with the inputs filled in the same form as **Run a pipeline** under Delivery. With *On a schedule*, this is a scheduled deploy. |
| Roll back a deploy | Re-runs the previous successful deploy of a server's link, as **Roll back** does under Delivery. With *On deploy regression*, choose *The deploy that caused the regression* to roll back whichever server regressed. |

CPU is given in cores (`1`, `2`) or millicores (`500m`), memory with a unit (`512Mi`, `2Gi`). Cloud Run accepts only certain pairs (2 CPU needs at least 1 GiB); the platform's refusal is recorded on the run.

A pipeline or rollback flow needs GitHub connected under Delivery, and its runs show on the Pipelines tab like any other. GitHub's approvals and environment rules still apply, so a workflow that waits for a reviewer waits for one when a flow starts it too.

## Rolling back a deploy that regressed

A flow with the trigger *On deploy regression* and the action *Roll back a deploy* set to *The deploy that caused the regression* undoes a bad deploy without waiting for a person:

1. The regression watch confirms a regression on a server: after the warm-up, the comparison and the second measurement, so a slow warm-up or a traffic change does not start it.
2. The flow runs for that deploy. wizmoni finds the server's link from the deploy's pipeline run, by its repository and workflow. If the server has no link, or several that could have made the deploy, the flow records why and does nothing.
3. If the server has received a newer deploy since then, the flow does nothing, so it never rolls back a fix that is already out.
4. Otherwise it re-runs the previous successful deploy of a different commit, within GitHub's 30 days, and records the run.

*The deploy that caused the regression* can be chosen only with the *On deploy regression* trigger. Limit the trigger to chosen servers, or leave the list empty for all. Like every flow, it starts in dry run, where its runs read *Roll api-prod back to a1b2c3d by re-running deploy run #41.* and nothing happens. The cooldown applies as well, so a flow that rolled back once does not roll back again within it.

## How autoscaling decides

For the chosen relation, with arrival rate *a*, backlog *b*, per-instance rate *r*, target utilisation *u* and drain time *d*:

required = ⌈(a + b ÷ d) ÷ (r × u)⌉, kept between the minimum and maximum.

- Up: at most **largest step** instances per run toward the requirement.
- Down: only after the backlog has been empty for the **quiet period**, also one step at a time, so a lull between bursts does not shed instances about to be needed.
- No per-instance rate yet: steps up while the backlog grows, otherwise holds.

Every run records its outcome — acted, dry run, skipped or failed — and a reason in words, for example *Arrival 160/s with a backlog of 4,800 needs 10 instances: scale from 3 to 5.* A **cooldown** (300 s by default) blocks the action after it acted.

## Dry run and going live

In dry run a flow decides and notifies what it would have done, and changes nothing. Watch a few runs, then **Go live**. **Run now** runs a flow once regardless of its trigger. Disabling stops every trigger; external calls to a disabled flow are refused.

The run history shows the newest runs first, 30 at a time; **Show more** brings older ones, and the flow picker above it narrows the list to one flow.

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

## Example: deploy at night and roll back on regression

1. **The scheduled deploy.** Trigger *On a schedule*, `0 22 * * 1-4` in `Europe/Istanbul`. Action *Start a pipeline*: repository `acme/shop`, workflow `deploy.yml`, branch `release`, and the input `environment` set to `production` in the form.
2. **The safety net.** A second flow with the trigger *On deploy regression* for *api-prod*, and the action *Roll back a deploy* with *The deploy that caused the regression*. A cooldown of 3,600 s keeps it to one rollback an hour.
3. **Going live.** Leave both in dry run for a week. Each night the first records *Start deploy.yml of acme/shop on release.*, and the second records what it would have rolled back, if anything regressed. Then **Go live** on both.

<!-- foot -->
← Previous: [Capacity and system analysis](07-capacity.md) · [Documentation](README.md) · Next: [Backups](09-backups.md) →
<!-- /foot -->
