<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/30-costs.md)
<!-- /nav -->

# Costs

**Operate → Costs** shows what the project's resources cost per day, week and month, keeps each month inside a budget, says what 1,000 messages cost and lists what you pay for without using. It reads the bills of Google Cloud, AWS and Azure and the prices you enter for servers that have none, so a project that mixes cloud services, Docker hosts and on-premises machines gets one view. Every resource also has a **Costs** tab with its own share.

## The five tabs

| Tab | Question | Built from |
|---|---|---|
| Overview | Where does the money go, and where is the month heading? | The cloud bills and the entered prices |
| Budgets | Will this month stay within its limit, and who hears about it if not? | The same figures for each budget's scope, checked every hour |
| Unit cost | What do 1,000 messages cost, and what would 50 million a day cost? | Each day's bill divided by that day's message count from a metric |
| Savings | What do we pay for without using it? | The inventory of the cloud accounts, 14 days of CPU and memory, and the bill |
| Bills & prices | Where do the numbers come from? | The connected bills, entered prices and billed items given to resources |

## Where the numbers come from

| Source | What it gives | How |
|---|---|---|
| Cloud Billing export to BigQuery (Google Cloud) | Every billed item per day: service, SKU, region, cloud project, the resource it was billed to, cost and credits | wizmoni queries the export table every 6 hours with the project's Google Cloud connection and keeps a daily summary |
| Cost Explorer (AWS) | The bill per day and service or usage type, and on request per resource or per value of a tag | wizmoni asks once a day, because AWS bills every request with $0.01 |
| Cost Management (Azure) | The bill per day and resource | wizmoni asks every 6 hours; Azure charges nothing for it |
| Entered prices | A monthly price for something without a bill of its own: a VPS, a Docker host, a Kubernetes node pool, a licence | You enter it; wizmoni turns it into a daily amount (monthly × 12 ÷ 365) |

**On Google Cloud, what was really spent comes only from the export.** Google's other billing interfaces do not return spend: the Budget API stores budgets and their thresholds, the Cloud Billing API manages accounts and project links, and the Cloud Billing Catalog (pricing) API lists prices, not what you used. Cloud Monitoring has no billing metrics either. So a role given to the service account cannot make those APIs report cost; the export is the one place Google writes it. See Google's [Export Cloud Billing data to BigQuery](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery) and [Set up Cloud Billing data export to BigQuery](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-setup).

Google gives the cost of each resource only through the **detailed** export (`gcp_billing_export_resource_v1_…`). The standard export (`gcp_billing_export_v1_…`) works too, but it only knows services, so nothing is tied to a resource.

### Setting up the Google Cloud export

1. In the Google Cloud console open **Billing → Billing export → BigQuery export** and enable **Detailed usage cost** into a dataset, for example `billing_export`. Google fills it within a day and backfills the current and previous month.
2. Give the service account of the project's Google Cloud connection two roles:

   ```bash
   gcloud projects add-iam-policy-binding JOB_PROJECT \
     --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.jobUser"
   ```

   ```bash
   bq add-iam-policy-binding --member="serviceAccount:SA_EMAIL" \
     --role="roles/bigquery.dataViewer" BILLING_PROJECT:billing_export
   ```

   `JOB_PROJECT` is the project BigQuery bills the queries to; it can be the billing project itself.
3. Open **Costs → Bills & prices → Connect a cloud bill**, choose Google Cloud and the connection, paste the full table name and press **Test**. The test is a dry run: it costs nothing and tells how much data a full read would scan.
4. Save. The first sync reads the number of days you set (90 by default); after that every sync reads the last 7 days, and once a day the current and previous month again, because Google adds credits and corrections to past days.

Every query carries a byte ceiling (**Most data one query may scan**, 50 GB by default). BigQuery refuses a query that would scan more, so a sync never costs more than that. Queries use the export's partitions, so a 7-day sync scans about 7 days of the table.

Days are cut in `America/Los_Angeles` by default, the time zone of Google's own billing reports, so the totals match the console. Change it on the source if you prefer your own. Budgets, the unit cost and the savings amounts all use the days of the bill.

### Connecting an AWS bill

1. Open Cost Explorer once in the AWS console. AWS prepares its data within a day.
2. Give the user or role of the AWS connection the right `ce:GetCostAndUsage`. **Rights it needs → Show costs** writes the policy ([The rights a connection needs](48-clouds.md#the-rights-a-connection-needs)).
3. Open **Costs → Bills & prices → Connect a cloud bill**, choose AWS and the connection.
4. Choose under **Split the costs** how fine the bill should be:

| Split | What it gives | What it needs |
|---|---|---|
| **Per service** | The bill per service and usage type. You can give a whole service to one resource | Nothing more |
| **Per resource** | The cost of each instance, function, database and cache | *Resource-level data* switched on in the settings of Cost Explorer, and the right `ce:GetCostAndUsageWithResources`. AWS keeps it for 14 days; wizmoni keeps what it has read |
| **By a tag** | The cost of everything that carries the tag. Its value is matched with the name of your resource in AWS | The tag switched on as a cost allocation tag |

- **ECS on Fargate** is billed per task, not per service. Split by the tag `aws:ecs:serviceName` instead.
- **Spread the upfront price** divides reservations and savings plans over their days. Without it the day you paid shows the whole amount.
- Without a list of accounts, wizmoni reads everything the connection may see as one account. List up to 20 accounts to read each on its own.
- **Test** asks a few times as well, so AWS bills up to $0.03 for it.

### Connecting an Azure bill

1. Give the application or managed identity of the Azure connection the role *Cost Management Reader* or *Reader* on the subscription.
2. Open **Costs → Bills & prices → Connect a cloud bill**, choose Azure and the connection. Leave the subscriptions empty to read the connection's own, or list up to 20.
3. Press **Test**. It reads one day.

Azure bills every resource under its full ID, so the costs find their resources by themselves. Reservations can be spread over their days here too.

### Which billed items belong to which resource

| Resource runs on | Matched by |
|---|---|
| Cloud Run service or worker pool | Service *Cloud Run*, the service name, its region and cloud project |
| Compute Engine VM | Service *Compute Engine*, the instance name or one of its disks |
| Memorystore, Cloud SQL | Service *Memorystore* or *Cloud SQL*, the instance name |
| EC2, ECS, Lambda, RDS, ElastiCache | The ID or ARN of the resource when the bill is split per resource; its name when it is split by a tag |
| Azure | The full ID of the resource |

Everything else (load balancers, buckets, databases wizmoni does not watch, networking) is listed under **Billed items without a resource** on the Overview. Choose a resource next to one and its cost moves there, for every past day as well; the choice is kept and can be undone under **Items given by hand** on Bills & prices.

### Entered prices

A price applies to one of three things:

| Applies to | Result |
|---|---|
| One resource | The whole price goes to it |
| A server / connection | Shared by every resource that reaches its host through that connection (a Docker engine, a Kubernetes cluster): equally, or in proportion to their CPU or memory limits as the last collection read them |
| Project only | Counted in the project total, tied to no resource |

A price can start and end on given days, so a server bought mid-month or a plan that changed is counted only for its days. Prices are never projected into the future, except by the month-end forecast below.

## Overview

| Part | What it shows |
|---|---|
| Period | The last 7, 30 or 90 days, this month, last month, the last 6 or 12 months, or any range up to two years |
| Step | Daily, weekly (Monday to Sunday) or monthly bars; a bar for a period not finished yet is drawn lighter |
| Group by | Resource, service, SKU, resource kind, region, cloud project or connection, source |
| Amount | Net (after credits and discounts) or gross (list cost) |
| Totals | The period, the same length just before it and the change, the average per day |
| This month | So far, the month-end forecast and last month |
| Breakdown | Each group with its cost, share, the previous period, the change, the daily average and its daily curve |
| Unusual days | A day above 1.5× its previous two weeks and three deviations above them |

The month-end forecast adds, for each day left, the average of the last 7 complete days. The bill and the entered prices are projected separately: the bill from its last day with data, the prices from today, so a project with only entered prices is not under-counted while the export is a day behind.

Click a resource or a bar to look inside it (its services), then a service to see its SKUs. A SKU row also shows the usage it was billed for (hours, GiB, requests). The URL carries the whole query, so a view can be shared as a link. The billing export arrives with a delay of several hours to a day; the chart says the last day it has data for.

## Budgets

A budget is a monthly limit for one of three scopes:

| Scope | Counts |
|---|---|
| Whole project | Everything billed or priced in the project, matched to a resource or not |
| One resource | That resource's cost; for a cluster, its members' cost too |
| One cloud service | One service as the bill names it, for example *Cloud Run* or *Compute Engine* |

Each budget has an amount in one currency (lines in another currency are left out and the card says so), one to six thresholds in percent of the amount (50, 90 and 100 by default), and an option to warn when the **forecast** goes over. A budget can be paused without deleting it.

Every hour wizmoni works out each budget's month: net spend so far (after credits), the month-end forecast, what is left and how much that leaves per day. The card shows a bar with a tick at each threshold, a lighter band up to the forecast, the daily cumulative curve with the forecast as a dashed line and the budget as a red line, and the level:

| Level | When |
|---|---|
| Over budget (critical) | The spend passed a threshold of 100% or more |
| Needs attention | The spend passed a lower threshold, or the forecast is over the amount and its alert is on |
| On track | Neither |
| No data | Nothing in the budget's scope in the last 40 days |

### Alerts

Budgets and spend raise findings with the source **Cost** under Insights, and the findings go out through the alert routes like any other (see [Findings and rules](06-findings-rules.md), [Notifications and channels](10-notifications.md) and [Incidents](26-incidents.md)).

| Rule | Severity | Opens when | Resolves when |
|---|---|---|---|
| `cost.budget` — Budget threshold reached | Warning below 100%, critical from 100% | The month's spend passes a threshold. Each threshold opens its own finding, so 50%, 90% and 100% are each announced once | The month ends, or credits bring the spend back under the threshold, or the budget is deleted |
| `cost.budgetForecast` — Budget forecast to be exceeded | Warning | The month-end forecast is above the amount while the spend is still under 100%, and the budget's forecast alert is on | The forecast falls back under the amount, or 100% is passed (then `cost.budget` takes over) |
| `cost.anomaly` — Unusual daily spend | Warning | The last complete day of the bill cost more than 1.5× the average of the two weeks before it and more than three deviations above it | A normal day becomes the last complete one, or **Alert on an unusual day** is turned off on the Budgets tab |

The last complete day is the newest day of the export unless that day is yesterday or today, which Google is often still writing; then it is the day before.

## Unit cost

The unit cost is each day's bill divided by that day's message count, per 1,000 messages:

```text
unit cost = cost of the counted days ÷ messages on the counted days × 1,000
```

**Which messages.** Choose a rate that counts each message once; by default wizmoni picks one in this order, and among several resources of the same kind the busiest over the last 7 days:

| Metric | Counts |
|---|---|
| API requests (`api.request_rate`) | Requests the API answered |
| Messages the worker acknowledged (`worker.ack_rate`) | Messages a worker finished |
| Messages arriving at the worker (`worker.arrival_rate`) | Messages that reached a worker |
| Messages published on NATS (`total.pub_rate`) | Every publish on the server or cluster |
| Rows written to ClickHouse (`ch.inserted_rows_rate`) | Inserted rows |

The rates are per second; an hour's average × 3,600 is that hour's count and a day is the sum of its hours, cut in the bill's time zone.

**Which days count.** A day counts only when its bill is complete and the metric covers at least 20 of its hours; the others are listed with the reason and left out, so a collector outage or a half-written bill day does not make the unit cost jump. The tab shows the chosen period (7, 30 or 90 days ending on the last complete day), the same length before it and the change, the messages per day, a daily curve, the share of each resource and each service in the unit cost, and every day with its cost, messages and unit cost.

**What it would cost.** Type a daily volume such as `50M`, `2.5m` or `800k`: the tab multiplies today's unit cost by it for an average month (365 ÷ 12 days), next to the same figure at today's volume. This is a straight line: real bills grow in steps (one more instance, a bigger disk) and shrink with committed-use discounts, so check the step size with [Planning](29-planning.md) before you rely on it.

## Savings

Once a day, and when someone presses **Scan now**, wizmoni reads the inventory of every cloud account it knows: the Google Cloud projects, AWS regions and Azure subscriptions of your resources, bills and connections (up to 20 for each cloud). It lists:

| Suggestion | Rule | What to do |
|---|---|---|
| Unattached disk | A disk with no VM using it, since its last detach (or creation, if it was never attached) at least **N** days ago | Snapshot it if the data may be needed, then delete the disk |
| Unused external IP | A reserved address nothing uses: on Google Cloud status `RESERVED` for at least **N** days, on AWS an Elastic IP without an association, on Azure a public IP without a configuration | Release it |
| Stopped VM | A VM stopped or suspended for at least **N** days: CPU and memory cost nothing, but its disks and static IP keep billing | Delete it, or keep only a snapshot of its boot disk |
| Oversized service | An API or worker whose busiest hours used under half of what it has (see below) | Fewer instances, a lower minimum, or half the CPU or memory |

**N** is **Count as idle after (days)**, 7 by default, between 1 and 90. A stopped VM or a disk that belongs to a resource in wizmoni is linked to it and shows on that resource's Costs tab too.

**Oversized services** use wizmoni's own CPU and memory figures (percent of the limit): the 95th percentile of the hourly peaks over 14 days, with at least 7 days of data. The need is that peak divided by the target utilization (**Console settings → General**, 70% by default). When the need is 0.5 or less:

| The service runs | Suggestion | Saving shown |
|---|---|---|
| A fixed number of instances, more than 2 | Lower the count to what keeps the peak at the target, never under 2 | The share of the service's bill that goes away |
| Autoscaled with a minimum above 1 | Lower the minimum the same way | Not estimated |
| One or two instances | Half the CPU (above 0.25 vCPU) or half the memory (above 256 MiB) | Not estimated |

**Amounts.** A suggestion's monthly amount comes from its own lines on the last 30 complete days of the bill, averaged per day and multiplied by 365 ÷ 12; without a matching line it says so instead of guessing. The total on top adds the suggestions with an amount.

**Decisions stay.** **Dismiss** hides a suggestion with an optional note (why the disk is kept, for example) until someone restores it; later scans keep it dismissed. A suggestion disappears when a scan no longer finds it, except when its project could not be read (the error is shown with the project) or, for an oversized service, when its metrics could not be read. wizmoni does not ask the clouds for their own savings advice: these checks need only the right to look, and use the same figures as the rest of wizmoni.

On AWS the scan needs `ec2:DescribeVolumes`, `ec2:DescribeAddresses` and `ec2:DescribeInstances`, on Azure the role *Reader*. On Google Cloud it needs `roles/compute.viewer` on every project it reads:

```bash
gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="serviceAccount:SA_EMAIL" --role="roles/compute.viewer"
```

## A resource's Costs tab

Every resource except an endpoint and a product group has a **Costs** tab: the Overview narrowed to that resource (a cluster with its members), grouped by service by default, then the budgets that cover exactly this resource and the open savings suggestions for it, with links to the full tabs.

## Who can do what

| Permission | Allows |
|---|---|
| view | Reading costs, budgets, the unit cost and savings |
| operate | Starting a sync, scanning for savings, dismissing and restoring suggestions |
| configure | Connecting bills, entering prices, giving billed items to resources, budgets, the unit cost metric, the unusual-day alert and the idle days |

Connecting, syncing, prices and assignments are written to the audit log, and so are `costs.budget.create`, `costs.budget.update`, `costs.budget.delete`, `costs.settings`, `costs.savings.scan`, `costs.savings.dismiss` and `costs.savings.restore`.

## Example

The export is connected and wizmoni has synced 90 days. On the 20th, a project budget of 2,500 USD with thresholds 50, 90 and 100 shows 1,710 USD spent through the 19th and a month-end forecast of 2,970 USD (1,710 plus 12 days at the last week's 105 a day): the level is *Needs attention*, the 50% finding opened on the 14th and a `cost.budgetForecast` finding went to the on-call route. The Overview, grouped by service then SKU, shows Cloud Run CPU up 40% since a deploy on the 12th. Unit cost, counting acknowledged worker messages, says 0.0021 USD per 1,000 messages over the last 30 days, 12% more than the 30 days before; at 50 million a day that is about 3,190 USD a month. Savings lists two disks detached three weeks ago (36 USD a month), a reserved IP and the webhook API at 6 fixed instances whose peak used 18% of CPU against a 70% target: 2 instances would do, about 410 USD a month off its bill. One disk is dismissed with the note "restore source for the March backup"; the rest go to the team.

<!-- foot -->
← Previous: [Planning](29-planning.md) · [Documentation](README.md) · Next: [Security](31-security.md) →
<!-- /foot -->
