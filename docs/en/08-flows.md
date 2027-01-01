<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/08-flows.md)
<!-- /nav -->

# Flows and autoscaling

A flow is a trigger, an optional condition and an action. New flows start **disabled** and in **dry run**.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/automation-en-dark.gif"><img alt="Three flows with their latest runs, a new flow being built and the backup page" src="../assets/automation-en.gif"></picture>

## Triggers

| Trigger | Runs |
|---|---|
| Interval | Every N seconds (15 s to 24 h) while the flow is enabled |
| Schedule | At the minutes a five-field cron expression names, read on the wall clock of a time zone (`0 9 * * 1-5` in `Europe/Istanbul` is 09:00 on weekdays there). The editor lists the next runs. |
| Finding | When a finding opens or escalates for chosen rules (or any rule) at or above a severity |
| External call | When something calls the flow's secret URL |
| Deploy regression | When the [regression watch](34-delivery.md#regression-watch) confirms a regression after a deploy to one of the chosen servers, or to any server when none is chosen |
| Deploy | When a new deploy lands on one of the chosen servers, or on any server when none is chosen: a pipeline deploy, a deploy sent through the API or noted by hand, or a version change the platform reports. It starts within seconds; a deploy that is noted more than three hours later starts nothing. A notification message and the inputs of *Start a pipeline* can use `{{deploy.version}}`, `{{deploy.revision}}`, `{{deploy.image}}` and `{{deploy.resource}}`. |
| Attack | When an [attack](31-security.md#attacks) starts on one of the chosen resources, or on any watched resource, and again when it gets worse. Choose the kinds, the lowest severity and how far it must have got. |
| Security scan | When a [scan](31-security.md#scans) ends with a new or worse problem of the chosen severity. Choose the plans, or leave them empty for every scan. |

A schedule needs nothing outside wizmoni, so it works the same in a cloud and on premises. If wizmoni was down at a scheduled minute, the run happens when it is back, as long as that is within three hours; older missed runs are skipped rather than fired in a burst.

An external call is a `POST` to `/api/flows/<id>/trigger` with the header `x-wizmoni-token: <token>`. The flows page shows the exact commands for `curl`, Cloud Scheduler (`gcloud scheduler jobs create http`), a crontab line and a Kubernetes CronJob (`kubectl create cronjob`). **Rotate token** invalidates the old URL. Comparison is constant-time.

## Condition

Optional, and one of two kinds:

- **Metric:** a metric of a resource, an operator (`>`, `>=`, `<`, `<=`, `==`, `!=`), a value and a duration. The condition holds only when every collection inside the duration satisfies it; with no data it never holds.
- **SLO error budget:** an SLO and the share of its error budget that must be left, in percent. 100 is an untouched budget, 0 an exhausted one, and a negative value allows an overspent budget. With no measurement it never holds. This is the gate for deploys and other risky changes: the flow does nothing while the SLO burns.

## Actions

| Action | Does |
|---|---|
| Set a service's instances | Scales a worker or an API to a fixed count. Where the platform scales by itself (Cloud Run, Container Apps), it is the least number that is kept; on App Service the number belongs to the plan and so to every app on it |
| Autoscale a worker | Sizes a worker from one of its consumes relations |
| Resize a service | Sets the CPU and memory of a worker's or an API's instances, on Cloud Run, ECS, Container Apps, App Service or Kubernetes, and the memory of a Lambda function. The platform replaces the instances with new ones. A flow that finds the size already right does nothing. |
| Send a notification | Adds a notification with a severity and message |
| Call a webhook | POSTs `{source, flow, project, at}` as JSON to a URL |
| Run a backup | Runs a backup policy |
| Start a pipeline | Starts a workflow of a connected repository on a branch or tag, with the inputs filled in the same form as **Run a pipeline** under Delivery. With *On a schedule*, this is a scheduled deploy. |
| Roll back a deploy | Re-runs the previous successful deploy of a server's link, as **Roll back** does under Delivery. With *On deploy regression*, choose *The deploy that caused the regression* to roll back whichever server regressed. |
| Adjust an SLO limit | Sets the limit of a threshold SLO from a metric's recent average, as described below |
| Block the attackers | Blocks the source addresses of the attack on your proxies and firewalls, in the [places](31-security.md#blocking-addresses) you set up, and lifts the block when the time is up. Needs the *Attack* trigger. |
| Start a security scan | Starts one of your scan plans, a standard scan of the project, or one of the attacked resource only |

CPU is given in cores (`1`, `2`) or millicores (`500m`), memory with a unit (`512Mi`, `2Gi`). Cloud Run accepts only certain pairs (2 CPU needs at least 1 GiB); the platform's refusal is recorded on the run. Fargate, the consumption plan of Container Apps and App Service have fixed sizes: wizmoni takes the smallest one that is big enough and records in the audit log which one that was.

The form offers only services whose platform lets the number or the size be set; the table in [Google Cloud, AWS and Azure](48-clouds.md#what-each-service-can-do) says which do.

A pipeline or rollback flow needs GitHub connected under Delivery, and its runs show on the Pipelines tab like any other. GitHub's approvals and environment rules still apply, so a workflow that waits for a reviewer waits for one when a flow starts it too.

## Reacting to attacks and scans

**Security → Attacks → Automation** has ready-made examples, and you can build your own from the two triggers above. They work with every action: call a webhook, start a pipeline, scale a service, send a message.

- **Block the attackers** leaves addresses alone that sent fewer attack requests than the limit you set (20 by default), and blocks at most ten per run. Trusted and private addresses are never blocked, and all automatic blocks together stop at the hourly limit in the security settings.
- **Where to block** is **In every place that is always chosen** or **Only in these places**, which you tick. Without a place there is nothing to block in, so the flow records that and does nothing: add one under **Security → Settings** first.
- Leave the hours empty to use the length from the security settings; 0 keeps a block until somebody lifts it.
- In messages, webhook addresses and pipeline inputs, the *Attack* trigger fills `{{attack.type}}`, `{{attack.resource}}`, `{{attack.severity}}`, `{{attack.stage}}`, `{{attack.requests}}`, `{{attack.addresses}}`, `{{attack.sources}}` and `{{attack.link}}`.
- A finished scan cannot start another scan; that would never end.

## Rolling back a deploy that regressed

A flow with the trigger *On deploy regression* and the action *Roll back a deploy* set to *The deploy that caused the regression* undoes a bad deploy without waiting for a person:

1. The regression watch confirms a regression on a server: after the warm-up, the comparison and the second measurement, so a slow warm-up or a traffic change does not start it.
2. The flow runs for that deploy. wizmoni finds the server's link from the deploy's pipeline run, by its repository and workflow. If the server has no link, or several that could have made the deploy, the flow records why and does nothing.
3. If the server has received a newer deploy since then, the flow does nothing, so it never rolls back a fix that is already out.
4. Otherwise it re-runs the previous successful deploy of a different commit, within GitHub's 30 days, and records the run.

*The deploy that caused the regression* can be chosen only with the *On deploy regression* trigger. Limit the trigger to chosen servers, or leave the list empty for all. Like every flow, it starts in dry run, where its runs read *Roll api-prod back to a1b2c3d by re-running deploy run #41.* and nothing happens. The cooldown applies as well, so a flow that rolled back once does not roll back again within it.

## Adjusting an SLO limit to the load

A threshold SLO judges each minute against a fixed limit, such as *backlog below 60*. When the right limit depends on how fast the system is working, *Adjust an SLO limit* moves it with the load:

`limit = min(maximum, max(minimum, average × factor))`, rounded to a whole number.

The average is that of a metric, such as a consumer's `ack_rate`, over a window (900 s by default). The limit is changed only when the new value differs from the current one by at least the minimum change (20% by default), so it does not move on every small swing. When the metric has no data in the window, the flow sets the **fallback limit** once and sends a warning; with no fallback, the limit stays as it is.

Changing the limit this way keeps the SLO's history. Minutes already measured keep the verdict they got, and only minutes from then on use the new limit. Editing the indicator on the SLO page, by contrast, starts the measurement over. Each run records the old limit, the new one, the average and the time in the flow's runs, so it shows which limit a given minute was judged against.

If the flow stops or is turned off, the limit stays at the last value it wrote; turn the flow off and set the limit by hand to go back to a fixed one.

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

## Example: a backlog limit that follows the worker's speed

The SLO *Webhook delivery delay* counts a minute as bad when the backlog of `EVENTS/sender-group` is above 60. At night that consumer acks 0.006–0.03 messages a second, so 60 waiting messages there mean minutes of delay; by day, at 0.3–0.6 a second, they mean a minute or two.

1. **The flow.** Trigger *On a schedule*, `*/15 * * * *`. Action *Adjust an SLO limit*: the SLO *Webhook delivery delay*, rate from the NATS resource, metric `consumer.EVENTS/sender-group.ack_rate` (that consumer's own rate, not the worker's total), window 900 s, factor 60, minimum 10, maximum 120, minimum change 20%, fallback limit 60.
2. **What it does.** At night the limit sits at the floor of 10. By day it moves between about 18 and 38. In a burst it stops at 120, so a backlog of 222 is still a bad minute. When the consumer stalls, its rate falls, the limit narrows, and the SLO notices sooner.
3. **Going live.** Leave it in dry run for a few days and read its runs (*average 0.3 over 15 min gives a limit of 18, 70% from 60*), then **Go live**.

## Example: promote a release only while the SLO holds

1. **The trigger.** *Deploy* for the staging server.
2. **The gate.** Condition *SLO error budget*: the staging availability SLO with at least 50% of its budget left.
3. **The action.** *Start a pipeline*: `deploy-prod.yml` on `main`, with the input `version` set to `{{deploy.version}}`. Each staging deploy then starts the production deploy of the same version, but not while staging is burning its budget.

<!-- foot -->
← Previous: [Capacity and system analysis](07-capacity.md) · [Documentation](README.md) · Next: [Backups](09-backups.md) →
<!-- /foot -->
