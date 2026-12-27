<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/26-incidents.md)
<!-- /nav -->

# Incidents

Related findings become one incident with an owner, a timeline, runbooks, paging through on-call schedules and escalation policies, and a postmortem; silences and maintenance windows keep known noise quiet.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/incidents-en-dark.gif"><img alt="A finding with its fix, an incident being acknowledged and a what-if for three times the traffic" src="../assets/incidents-en.gif"></picture>

## Why incidents

When Redis runs out of memory, the API behind it starts failing, its latency rises and the workers that use it fall behind. Each of those is a finding of its own, and without incidents each would send its own message and wake someone up on its own. An incident collects them: one message, one owner, one page, one timeline and, afterwards, one postmortem. **Incidents** in the side bar lists them; its number counts the open incidents waiting for someone (red) or, when everything open is already acknowledged, those being worked on (grey).

## How findings become incidents

Only confirmed findings reach incidents: a rule's hit must last its confirmation window before it becomes a finding at all (see [Confirmation](06-findings-rules.md#confirmation)), so a single bad reading never opens or pages an incident. Monitoring findings — "wizmoni cannot read …", platform reads, unreadable members and endpoints — say wizmoni lost sight of something rather than that it broke; they are announced on their own and never open an incident. A finding at or above **Open incidents from** (Warning by default) is routed into an incident; a finding below it is announced on its own, as before, and never pages anyone. The finding joins an incident that is still active when both of these hold:

- the incident had activity within **Group within** (30 minutes by default), and
- one of its resources is the finding's resource or is related to it within **Related within** hops (2 by default). Relations are followed in one direction at a time — down to what the resource depends on, or up to what depends on it — and a cluster counts together with its members, so a finding on a NATS node and one on a worker that consumes from that cluster are related. Two resources that only share a dependency, such as two services using the same database, are not related through it: their findings group only once the shared dependency has a finding of its own.

Forecasts — `forecast.limit` and the `*.forecast` rules — say what will happen, not what is happening, so they never join an incident of live findings and live findings never join a forecast's incident.

When several incidents qualify, the one on the same resource wins, then the most recently active. Findings that belong to one subject rather than one resource, such as a certificate or a synthetic check, keep a single incident for that subject however much time passes. With **Related within** at 0 only findings on the same resource are grouped. Changes to the map (a new relation, a cluster's members) apply at once.

Every incident names a **probable root**: the member the others depend on, the earliest one when that does not decide. A dependency counts as the cause only if its finding appeared no more than 5 minutes after the finding of what depends on it; a problem that started later cannot explain one that was already there. **Downstream** lists the resources that depend on the root; they may feel the impact without a finding of their own. An automatic incident's severity follows its worst active finding: it rises with it, and goes down again when the worse findings resolve while others are still open (the timeline says so). A declared incident only rises. Setting it by hand locks it; **Follow the findings** hands it back.

## The life of an incident

| Status | Means | What happens |
|---|---|---|
| Open | Waiting for someone | The escalation policy pages its steps until someone acknowledges |
| Acknowledged | Someone is on it | Paging stops and the incident's findings are acknowledged with it. **Release** puts it back to Open and the policy starts again from its first step |
| Monitoring | Every finding has cleared | It resolves on its own after **Resolve after** (30 minutes by default) unless a finding comes back, which returns it to where it was |
| Resolved | Over | By itself, by a person (findings still active are taken out of it and the timeline says so) or by being merged into another incident |

A finding that comes back within **Reopen within** (30 minutes by default) after the incident resolved reopens it; later, it opens a new incident. Acknowledging works in the console or through the link in a page, which works for 24 hours, once, without signing in: the link opens a page with an **Acknowledge** button, so a mail scanner that opens links does not acknowledge anything. Links need the console's public address in `WIZMONI_URL`.

**Archive** (under **More** on the incident) takes an active incident off the Active list and stops its paging, either until it gets worse than it is now or for 1 hour, 24 hours or 7 days; nothing is deleted. New findings do not join an archived incident. A finding already in it that pushes its severity above the archived one brings it back and pages again; when the time runs out it becomes active again and its escalation starts over. **Unarchive** brings it back by hand, and resolving it ends the archive. The timeline records each step. The incident list has an **Archived** tab, and incidents can be ticked to acknowledge, resolve, archive or unarchive them together. Archiving a finding counts as clearing it for its incident: when every finding of an incident is resolved or archived, the incident moves to Monitoring.

**Declare incident** opens one by hand for what the rules do not see yet: a customer report, a provider outage, a risky change. You give it a title, a severity, a summary, optionally the affected resources (findings on them join it while it is open) and the escalation policy. A declared incident keeps the severity you gave it and does not resolve on its own; when all its findings clear, the timeline says so and a person closes it.

## The incident page

The top of the page shows the status, severity, owner, how long it has been going and the actions: **Acknowledge** or **Release**, **Resolve** (with an optional note) or **Reopen**, **Page someone** to page now, **Silence**, **Merge into…** another active incident, and **Edit title & summary**. The page holds:

- **Findings** — every member with its resource and state. **Detach** takes a finding out of an incident it does not belong to.
- **Affected resources** — the probable root and what is downstream of it.
- **Changes** — deploys on the incident's resources and project-wide ones, from two hours before it began until it ended, with before and after the start marked. Those from 30 minutes before to 2 minutes after the start are marked **suspect**: the first place to look. See [Reliability](27-reliability.md) for where deploys come from.
- **Timeline** — everything that happened, newest or oldest first: findings joining and clearing, status and severity changes, who was paged and how (or why not: no one on call, a disabled channel, a person with no way to be reached), runbook steps, flow runs, notes, updates, silences and the postmortem. **Add note** writes to it.
- **Response** — the escalation policy with its next pages, and the policy picker: **Project default** (the default policy, for incidents at least as severe as it says), any policy by name (it runs whatever the severity), or **No escalation**.
- **Runbooks** — the runbooks that match this incident's findings, most specific first, with their steps ticked off by whoever did them.
- **Post update** — a short status line (Investigating, Identified, Monitoring, Resolved) sent to the incident's channels; marked public, it also shows on the status page.
- **Status page** — whether the incident shows on the public status page, under a public title. Customers see only that title, the public updates and the times. How the page is set up and what it shows: [Status page and mobile on-call](33-status-page-oncall.md).
- **Postmortem** — see below.

The list at the top of **Incidents** shows the open, acknowledged and monitoring counts and, over 30 days, the mean time to acknowledge (MTTA) and to resolve (MTTR). The filter shows active, resolved or all incidents.

## Runbooks

A runbook is the list of steps for a known problem. It matches an incident when one of the incident's findings fits every filter the runbook sets: **Rules it covers** (rule keys, or patterns such as `redis.*`), **Resource kinds**, **Specific resources** and **From severity**. Empty filters match everything. **Start from a rule** copies a rule's suggested fixes into steps, and **Save as runbook** on an incident does the same for its lead finding. Each step has a title, optional details in Markdown and one action:

| Action | What it does |
|---|---|
| Checklist step | Ticked off by hand |
| Open a link | A dashboard, a log query or a document |
| Command to run | Shown with a copy button; wizmoni never runs it |
| Run a flow | One click runs the flow (its dry-run setting applies); the outcome goes on the timeline |
| Ask Claude | Starts an analysis of the incident's lead finding and opens it |

Ticks are recorded on the timeline with who did them, so the next person sees where the work stands. Runbooks also show on a finding's page when they match it.

## Silences and maintenance windows

A **silence** stops messages and pages for what it matches until it ends; the findings are still recorded and shown. Silence a finding or an incident from its page for a duration and a reason, or add one under **Silences & maintenance** with any of these filters: resources, rule patterns, the highest severity it covers, the subject (text it contains, or a pattern with `*`) and an incident. A silence with no filter is refused. When a silence ends, what is still active is announced then.

A **maintenance window** does the same on a schedule: **once** between two times, or **recurring** from a cron expression (`0 3 * * 0` is every Sunday at 03:00) for a number of minutes in a time zone, with the next windows shown before you save. It covers the resources you pick (a cluster with its members) or the whole project. **Announce what is still wrong when the window ends** decides whether findings from the window are announced afterwards; **Show on the status page** lists it there. **End now** closes a running window early.

After a deploy on a resource — a new revision or image wizmoni noticed, a deploy your CI reported or a note someone added — findings that first appear on it wait **Deploy grace** (10 minutes by default) before they are announced, so a rollout's short blips page no one. Findings that were already open before the deploy are not held, and a problem that is still there when the grace ends is announced as usual. 0 switches the grace off.

A held finding shows why it is quiet: silenced, maintenance window or deploy grace.

## On-call and escalation

An **on-call schedule** rotates people through shifts: the people in order, the shift length in days, the handover time, the day the rotation starts and the time zone. Handovers stay at the same local time across daylight-saving changes. An **override** puts someone else on call for a span, for swaps, holidays and sick days; the most recent override wins where two overlap. The schedule shows who is on call now, until when, and the shifts ahead.

An **escalation policy** says who is paged and when until someone acknowledges. Each step waits its delay (the first one can be 0) and then pages its targets:

- a **person** — by email through the console's mail server (Settings → Email), in their own language;
- a **schedule** — whoever is on call at that moment;
- a **channel** — such as PagerDuty or Opsgenie, which then run their own calls.

**Repeat the whole policy** adds rounds when nobody acknowledges; rounds are at least five minutes apart. A policy can be the project's **Default**, used for new incidents at least as severe as **Applies from**; only one policy is the default. Acknowledging, silencing or resolving the incident stops paging; a person reached twice in one step (directly and through a schedule) is paged once. Deleting a policy stops its pages; its incidents take the project default the next time escalation starts for them, for example when someone releases or reopens them.

**Page someone** on an incident pages people, schedules or channels at once, outside the policy; the timeline records who was reached and how.

On a phone, the on-call view at `/oncall` shows your shifts, open incidents, alerts and silences, and acknowledges, resolves and silences with one tap; see [Status page and mobile on-call](33-status-page-oncall.md).

## Messages

**Messages** (Project settings → Incidents) chooses what channels receive:

- **One per incident** (default) — the incident opening, getting worse, reopening, being acknowledged and resolving, plus the updates people post. Findings joining it stay on its timeline.
- **One per finding** — every finding is announced as before, with the incident it belongs to. Paging still follows the incident.

Incident messages carry the incident number, status, owner, root, the active findings and, while it is open, an **Acknowledge** button. A channel that took finding messages before incidents existed also gets the matching incident messages. PagerDuty and Opsgenie keep one alert per incident, acknowledged and resolved with it. See [Notifications and channels](10-notifications.md) for the channel types.

## Postmortems

When an incident resolves, a postmortem is drafted if **Automatic postmortem** says so (critical incidents by default, or every incident, or off). Claude writes it from the incident's timeline, findings and updates: summary, impact, detection, trigger, root cause, resolution, timeline, contributing factors, what went well and wrong, action items and lessons, under a header with the severity, start, end and duration. The draft counts toward the daily limit of automatic analyses; without an Anthropic key, or over the limit, a template filled from the timeline is written instead. **Draft with Claude** and **Start from template** work at any time, in the language you pick; **Edit** opens the Markdown and **Mark final** closes it. Drafts are listed with the analyses.

## Settings

Project settings → **Incidents**:

| Setting | Default | Meaning |
|---|---|---|
| Group findings into incidents | On | Off: every finding is announced on its own; silences and maintenance windows still apply |
| Open incidents from | Warning | Findings below this never open incidents or page |
| Group within | 30 min | How recent an incident's activity must be for a related finding to join it |
| Related within | 2 hops | How far along relations and clusters two resources still count as related |
| Messages | One per incident | See [Messages](#messages) |
| Resolve after | 30 min | Time in Monitoring before an incident resolves; 0 resolves at once |
| Reopen within | 30 min | A finding that returns this soon reopens the incident |
| Deploy grace | 10 min | How long findings that first appear on a resource right after a deploy wait |
| Automatic postmortem | Critical incidents | Off, critical incidents or every incident |

## Who can do what

Viewers see incidents, schedules and policies. Developers acknowledge, resolve, reopen, merge, page, silence, post updates, tick runbook steps, add overrides, end a maintenance window and write postmortems. Admins and owners also create and change runbooks, maintenance windows, schedules, escalation policies and the incident settings. Those changes, and declaring, resolving, reopening, merging and silencing, are written to the audit log; everything done on an incident is on its timeline with who did it.

<!-- foot -->
← Previous: [Watching PostgreSQL](25-postgres.md) · [Documentation](README.md) · Next: [Reliability](27-reliability.md) →
<!-- /foot -->
