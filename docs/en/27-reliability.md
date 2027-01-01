<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/27-reliability.md)
<!-- /nav -->

# Reliability

Service level objectives with error budgets and burn-rate alerts, synthetic checks that call your services from outside, log counters that turn matching log lines into metrics with alarms, and a deploy timeline that puts every change on the charts and into the incidents.

## Why reliability

Rules tell you that something is wrong right now. **Reliability** answers the questions that come before and after: how good does this service have to be, how much of that are we using up, does the login flow still work from the outside, how many "payment failed" lines did we log in the last five minutes, and what changed just before it broke. It lives under **Observe → Reliability** in the side bar and has four tabs: **SLOs**, **Checks**, **Log counters** and **Deploys**. Everything on it raises ordinary findings, so incidents, silences, maintenance windows, escalation and notifications work for it exactly as for rule findings.

## Service level objectives

An SLO says how often a service must be good over a rolling window: **99.9% over 28 days** means at most 0.1% of the window may be bad. That 0.1% is the **error budget**. Spending it is allowed; spending it faster than the window allows is what the alerts are about. 99.9% over 28 days is about 40 bad minutes, or one bad request in a thousand.

**New SLO** asks for a name, what counts as good, the objective (50% to 99.999%), the window (7, 14, 28 or 30 days), the resource it belongs to (its findings and the deploy markers on its charts come from there) and the alerts. **Start from a template** fills everything in for the common cases:

| Template | What counts as good |
|---|---|
| API availability (errors / requests) | Requests without an error, from the API's request rate and error percentage |
| API p95 latency under 500 ms | Minutes in which the p95 latency is at or below 500 ms |
| Endpoint is up | Minutes in which the endpoint answered |
| Worker backlog under 1000 | Minutes in which the worker's backlog stayed below 1000 |
| Synthetic check passes | Minutes in which the chosen check passed |
| Traced requests without errors | Requests of a traced service that did not fail |
| Traced requests under the slow limit | Requests of a traced service that were faster than the slow limit |

Behind the templates are four kinds of indicator, and every SLO is one of them:

| Kind | Each minute counts | Use it for |
|---|---|---|
| **Good events / all events** | Bad events over all events from two metrics, such as errors over requests. If the bad metric is a percentage of the total (error %), tick that box and wizmoni converts it | Availability of anything with a request and an error count |
| **Good minutes (limit)** | A minute is good when one metric is on the right side of a limit, such as p95 at or below 500 ms | Latency, backlog, free memory, anything with a threshold |
| **Synthetic check** | The share of the check's runs in that minute that passed | What users see from the outside |
| **Traced requests** | Requests of a traced service that failed, or that were slower than the slow limit, as bad | Services that send OpenTelemetry traces (see [Traces](28-traces.md)) |

The metric fields offer the keys the source actually reports, so you pick `api.request_rate` rather than guessing its name. A log counter can be a source too, with its `count` and `per_min` keys.

### Burn rate and alerts

The **burn rate** says how many times faster than allowed the budget is being spent. At 1× the budget lasts exactly until the end of the window; at 14.4× an hour spends about 2% of a 28-day budget. A single window either reacts too slowly or pages on every blip, so wizmoni uses two windows per alert, which is how Google's SRE workbook recommends it:

| Alert | Fires when | Severity |
|---|---|---|
| Fast burn | The burn over the last **1 hour** and over the last **5 minutes** are both at or above 14.4 | Critical |
| Slow burn | The burn over the last **6 hours** and over the last **30 minutes** are both at or above 6 (and the fast alert is not firing) | Warning |
| Budget used up | Nothing is left of the window's budget | Warning |

The long window proves the problem is big enough to matter, the short one that it is still happening; when the short window recovers, the alert stops at once instead of an hour later. Both limits can be changed or switched off per SLO, and **Warn when the budget is used up** can be switched off. An alert is an ordinary finding (`slo.fastBurn`, `slo.slowBurn`, `slo.exhausted`) on the SLO's resource; it clears after three evaluations without the condition.

### How SLOs are evaluated

SLOs are evaluated once a minute, one sample per whole minute, up to the minute before the current one. A new SLO looks back six hours at once, so it has data from the start; after a restart, up to six hours of missed minutes are caught up the same way. Samples are kept for the window plus one day. Changing what counts as good throws the old samples away, because they measured something else; changing the objective, the window or the alerts keeps them.

The SLO card shows the SLI, the budget left with a bar that turns orange and then red, the 1-hour and 6-hour burn and, when the budget is shrinking, when it will run out at the last hour's pace. The SLO page adds the burn in all four windows next to their limits, the budget burndown over the window, the hourly SLI of the last seven days and the deploys on both charts. For minute-based kinds it also says how many of the allowed bad minutes are used.

## Synthetic checks

A check calls your service from wizmoni on a schedule and says whether the answer was right. It runs from the wizmoni server, so it sees what that server can reach: public addresses, and internal ones on the same network.

| Type | What it does | What can be asserted |
|---|---|---|
| **HTTP** | One or more requests in order, such as log in and then read | Status, latency, body, a JSON path, a header, days until the certificate expires |
| **TCP / TLS** | Opens a connection, optionally with TLS and a server name (SNI) | Latency, days until the certificate expires |
| **DNS** | Resolves a name (A, AAAA, CNAME, MX, TXT, NS), optionally through a given server | The answers, how many there are, latency |

### Multi-step HTTP flows

Each step is one request with a method, an address, headers, a body and its assertions. **Extract values** saves something from the answer for the steps after it: a JSON path (`data.token`, `items[0].id`), a header name, or a regular expression over the body (its first group). A later step uses it by writing its name in double braces, such as `Authorization: Bearer {{token}}`. Four names are built in: `{{now}}` (the time as ISO 8601), `{{timestamp}}` (milliseconds), `{{uuid}}` (a fresh id) and `{{secret.NAME}}`.

**Secrets** are values like passwords and API keys. They are stored encrypted with `AUTH_SECRET`, never shown again and written into a step as `{{secret.NAME}}`; leaving a value empty when you edit keeps the saved one. A check that uses a secret it does not have is refused.

An assertion picks what to check, a comparison (**equals**, **contains**, **matches the pattern** for a regular expression, **exists**, **is below**, **is above**, and the negative forms of the first four) and the expected value. A number compares as a number, so `1` equals `1.0`; a status that equals `2xx` or `200-299` matches the whole range. A step without a status assertion passes on any status from 200 to 399. Redirects are followed up to five times unless you turn that off, which is how you check a redirect itself (status equals `301`).

### Schedule, alerts and history

A check runs every 30 seconds to every hour, with a timeout per step. **Alert after** is how many failures in a row open a finding (`check.failing`, at the severity you choose) on the resource the check belongs to; it clears after three passing runs. One bad run never pages anyone.

**Test** runs the check once with what is on the form, without saving it, and shows each step's status, latency, assertions and extracted values. **Run now** runs a saved check at once and records the result. The check page shows availability and latency over 6 hours to 7 days with the deploys on them, the last result, and the notable runs: every failure and every change of state, up to the last 200. Each run is also kept as a metric series (`up`, `ms`), which is what an SLO on the check reads.

## Log counters

A log counter counts the log lines that match a filter at a set interval and keeps the count as a metric. Count `level:error` lines, timeouts, or a business event such as "payment failed", and see it as a chart that can alert.

The filter is the same as in the [Logs Explorer](23-logs.md): a resource, a text the line contains (empty counts every line), a level (all, info, warning, error) and optionally a source such as a container, pod or service. Only resources whose logs wizmoni can read are offered. A counter runs every 1 to 60 minutes and counts the lines since its previous run, at most one hour back, so nothing is counted twice and a short outage of wizmoni leaves no gap. Each run reads up to 1000 lines; a count that reaches it is marked **capped**, which means "at least". Each run stores `count` and `per_min`.

**Alert when the count is** above or below a limit for a number of consecutive runs opens a `logmetric.threshold` finding. A run that could not read the logs changes neither the count nor the alert. **Count now** counts the last interval with what is on the form and shows sample lines, so you can tune the filter before saving.

## Deploys

The **Deploys** tab is the timeline of every change to the project, newest first, filtered by resource. A change gets there in three ways:

| Source | How |
|---|---|
| **Detected** | wizmoni notices a new revision or image on Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes and Docker when it collects the resource; nothing to set up. The runs of a job are no deploys; a new image of the job is one |
| **CI** | Your pipeline reports a deploy to `/api/ingest/deploys` with an ingest token |
| **Note** | Someone records a change wizmoni cannot see, such as a configuration change, a migration or a feature flag, with **Add deploy note** |

A marker is drawn on the resource's charts, on the SLO and check charts and in the **Changes** panel of every incident on that resource: deploys on the incident's resources and project-wide ones, from two hours before the incident began until it ended, with the ones from 30 minutes before to 2 minutes after its start marked as **suspect**. Findings that first appear on a resource within **Deploy grace** after its latest deploy wait before they are announced (see [Incidents](26-incidents.md)).

### Reporting deploys from CI

Create a token with the **Deploy reports** scope under **Project settings → Ingest** and keep it in your CI's secret store. Then add one step at the end of the pipeline; the **Deploys** tab shows the exact address of your console:

```bash
curl -fsS -X POST "https://wizmoni.example.com/api/ingest/deploys" \
  -H "Authorization: Bearer $WIZMONI_DEPLOY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"resource":"orders-api","version":"v1.4.0","revision":"'"$GIT_SHA"'","link":"'"$CI_RUN_URL"'","author":"'"$GIT_AUTHOR"'"}'
```

The same step in GitHub Actions, with the token as a repository secret:

```yaml
- name: Report the deploy to wizmoni
  if: success()
  env:
    WIZMONI_DEPLOY_TOKEN: ${{ secrets.WIZMONI_DEPLOY_TOKEN }}
  run: |
    curl -fsS -X POST "${{ vars.WIZMONI_URL }}/api/ingest/deploys" \
      -H "Authorization: Bearer $WIZMONI_DEPLOY_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"resource\":\"orders-api\",\"version\":\"${GITHUB_REF_NAME}\",\"revision\":\"${GITHUB_SHA}\",\"link\":\"${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}\",\"author\":\"${GITHUB_ACTOR}\"}"
```

| Field | Meaning |
|---|---|
| `resource` | A resource's name or id; leave it out for a change to the whole project |
| `version`, `revision`, `image`, `description` | At least one is needed; the marker is labelled with the first one present |
| `link` | The pipeline run, the release notes or the pull request |
| `author` | Who shipped it |
| `at` | When, as ISO 8601; now when left out |

| Answer | Means |
|---|---|
| 201 | Recorded; the body holds the marker's `id` and `at` |
| 400 | The body is not JSON, or it has none of version, revision, image and description |
| 401 | No token, or one that is revoked, expired or without the deploys scope |
| 404 | No resource with that name or id in the token's project |
| 413 | The body is larger than 64 KB |

Every report is written to the audit log with the token's prefix. The token may also be sent as `X-Wizmoni-Token` instead of `Authorization`.

## Who can do what

| Role | Can |
|---|---|
| Viewer | Read every tab, chart, result and timeline |
| Developer | Also **Run now** a check, **Count now** a counter and **Add deploy note** |
| Admin | Also create, change, switch off and delete SLOs, checks and counters, **Test** unsaved checks and counters, delete deploy markers and manage ingest tokens |

Every change is written to the audit log. Deleting a check or a counter removes its history and its open findings; one that an SLO uses cannot be deleted until the SLO stops using it.

<!-- foot -->
← Previous: [Incidents](26-incidents.md) · [Documentation](README.md) · Next: [Traces](28-traces.md) →
<!-- /foot -->
