<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/10-notifications.md)
<!-- /nav -->

# Notifications and channels

Everything wizmoni tells you lands in the project's inbox, and can also go to Slack, your own webhooks, PagerDuty, Opsgenie and email, with what to do written into the message.

## The inbox

The bell in the top bar shows the unread count and the latest notifications; **Notifications** lists them all, newest first, thirty at a time: **Show more** loads the next page from where the last one ended, so the list stays fast however long it grows. Each row shows its kind, severity, time, the channels it was delivered to and, when there is one, the action plan. **Analyse with Claude** opens the finding ready for an analysis; **Open the analysis** opens the plan that was sent.

| Group | Kind | When |
|---|---|---|
| Findings | Finding opened | A rule fires for the first time; the same problem coming back within 30 minutes is not announced again |
| | Finding escalated | An open finding gets more severe |
| | Finding resolved | An announced finding clears; sent at the severity that was announced, so a channel that got the alert gets the all-clear |
| Incidents | Incident opened / got worse / reopened | Findings open an incident, make it more severe, or come back after it resolved (see [Incidents](26-incidents.md)) |
| | Incident acknowledged / resolved | Someone takes it on; it resolves by itself or by hand, with how long it lasted |
| | Incident update | Someone posts a status update on it |
| | Postmortem ready | Claude has drafted the postmortem of a resolved incident |
| Claude analyses | Action plan ready | Claude has written the steps for a finding that opened (automatic analysis) |
| | Periodic review | The review of the project reaches the chosen risk |
| Security | Possible breach | Signs that an attack got through, such as a sign-in after many failed tries (see [Security](31-security.md)) |
| | Attack | An attack is noticed, or a known one gets worse; from the severity chosen in the security settings |
| | Scan result | A security scan finishes or fails; the scan plan decides which results are told |
| | Security finding | A scan or the live watch finds a weak spot that was not known before |
| | Blocking not working / works again | A proxy, a firewall or a list no longer does its part, so blocked addresses can get in there; told after the third failure in a row, and once more when it works again (see [Following a block](31-security.md#following-a-block)) |
| Backups | Backup failed / overdue / succeeded | A run ends, or nothing has succeeded for two intervals; *Data without a backup* and *Backups keep failing* arrive as findings |
| Flows | Flow failed / acted / dry run | A flow fails, runs its action, or decides in dry run |
| Tests | Scheduled test failed / did not run | A scheduled test fails after passing or on its first run, and is not announced again until it passes; or a scheduled run cannot start or ends before it can judge anything, once per reason (see [Tests](37-tests.md#schedules)) |
| Changes made in wizmoni | Traffic split changed / rollout action / certificate renewal requested | Someone moves traffic between versions, puts out or brings back a version, restarts, pauses or resumes a service, or renews a cert-manager certificate from wizmoni; informational, naming who did it and linking to the page |
| Environments and secrets | Secret change waits for approval | Someone asks to change or send the values of a protected environment (see [Environments and secrets](41-environments-secrets.md#approvals)) |
| | Values changed outside wizmoni | The hourly check finds values at a target that differ from what wizmoni sent; a warning for production, informational elsewhere |
| On-prem installations | Licence or updates about to end / ended | 60, 30 and 7 days before the licence or the right to updates ends, and once when it has ended (see [On-premises customers](43-onprem.md)) |
| | New version for a customer | A release is opened to an installation that runs an older version; a warning for a security update |
| | Customer answered a maintenance window | The customer approves or declines the window you planned |
| | Upgrade finished / failed or was undone | The servers report the result, or a planned window passes without a server starting |
| | Customer server stopped reporting | A connected server has sent nothing for a day; told once |
| | Customer server moved to other hardware | A server reports another machine ID |
| | Remote access waits for confirmation | A customer opened [remote access](44-remote-access.md) on a server, and its check code has to be compared; a warning |
| | Remote access changed | The customer allowed more or less, paused, resumed or closed it, or its time ran out |
| | The access agent is not connected | A server with remote access has not been connected for 15 minutes; told once, in place of a finding for each of its resources |
| — | Page | An escalation step or a person pages this channel; it goes only to the channels paged, whatever their filters |
| — | Test | Someone sends a test; always delivered |

A finding announces once per severity: a warning that becomes critical is announced again, a critical that drops to warning and back is not. While incidents are on with one message per incident (the default), a finding that joins an incident is announced through the incident instead of on its own; findings below the incident threshold are still announced as findings. A channel that takes *Finding opened*, *escalated* or *resolved* also takes the matching incident messages, so channels set up before incidents keep hearing about the same problems. Notifications are kept for 30 days by default (Settings → Data).

## Channels

**Add channel** opens the channel dialog: the **type**, a name, the **language** of its messages, the **lowest severity** it takes and the **kinds** it takes, either all kinds (including kinds added in later versions) or only the ones ticked, grouped as above with a line on when each is sent. Every key, address and header value is stored encrypted and never sent back to the browser, except a Slack address, which people who may change channels see in full with a copy button. Leaving a secret empty when editing keeps the stored one.

| Type | Needs | What it does |
|---|---|---|
| Slack | An incoming webhook URL (Slack: Apps → Incoming Webhooks → Add to a channel), `https` only | Posts the message with its fields, plan and buttons |
| Webhook | An `http` or `https` endpoint; optionally a signing secret and up to 10 extra headers such as `Authorization` | POSTs a JSON event (below); a 2xx answer counts as delivered |
| PagerDuty | The 32-character integration key of a service (Service → Integrations → Events API v2) | Triggers, acknowledges and resolves one alert per incident, so PagerDuty's own escalation and phone calls take over |
| Opsgenie | An API integration key (Teams → Integrations → API) and the region, US or EU | Creates, acknowledges and closes one alert per incident; Opsgenie's routing and calls take over |
| Email | Up to 20 recipients | Sends each notification as an email through the console's mail server (Settings → Email) |

PagerDuty and Opsgenie take only what opens, acknowledges or resolves an alert: findings opening, getting worse and resolving; incidents opening, getting worse, reopening, being acknowledged and resolving; pages; blocking that stops working and works again; failed and overdue backups; failed flows; tests.

A Slack, webhook, PagerDuty or Opsgenie delivery that fails with a network error, a timeout, 429 or a 5xx is tried once more a second later, with the same `x-wizmoni-delivery`; what still fails shows in the channel's last deliveries. The alert key is the incident (`wizmoni-incident-<id>`), the finding when it has no incident, or the place where blocking stopped, so every message about one problem updates the same alert. Acknowledging or resolving the alert in PagerDuty or Opsgenie does not acknowledge the incident in wizmoni: do it in wizmoni (or with the link in the message), and the alert follows.

Click a channel, or **Details**, to change any of it in the same dialog. The dialog also lists the last deliveries with their errors, sends a test to that one channel (after saving), and deletes the channel. **Turn off** pauses a channel without losing its settings; a paused channel is not paged either. The lightning button on the panel tests every channel at once.

### The webhook event

```json
{
  "version": 1,
  "id": "notification id",
  "kind": "incident.opened",
  "severity": "CRIT",
  "at": "2026-12-13T03:00:05.000Z",
  "project": { "name": "Payments", "slug": "payments" },
  "resource": "redis-primary",
  "incidentId": "…",
  "findingId": "…",
  "title": "Incident #7: Redis is out of memory",
  "body": "…",
  "facts": [{ "label": "Incident", "value": "#7 · Open" }],
  "sections": [{ "heading": "What to do", "lines": ["…"], "numbered": true }],
  "link": "https://wizmoni.example.com/p/payments/incidents/7",
  "actionLink": "https://wizmoni.example.com/ack/…"
}
```

Every request carries `x-wizmoni-event` (the kind), `x-wizmoni-delivery` (the notification id, to recognise a duplicate) and `x-wizmoni-timestamp` (Unix seconds). With a signing secret it also carries `x-wizmoni-signature: sha256=<hex>`, the HMAC-SHA256 of `timestamp + "." + body` with the secret. Check it on the raw body before parsing, and refuse old timestamps:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, headers, rawBody) {
  const timestamp = headers['x-wizmoni-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  const given = String(headers['x-wizmoni-signature'] ?? '');
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

**Remove the saved secret** in the dialog turns signing off.

## What a message looks like

| Part | Holds |
|---|---|
| Header | The severity's emoji (a check mark when resolved, eyes when acknowledged) and the title |
| Context line | Severity, what happened and the project |
| Body | The message with its numbers: which consumer, how many waiting, since when; for a page, who is paged and at which step |
| Fields | Severity, project and environment, resource and kind, where inside it, category, open since, policy or flow, time; for an incident its number and status, owner, probable root, active findings and duration |
| What it means | For a finding: the rule's explanation |
| Assessment | Claude's summary and the risk, when a plan is attached |
| Action plan | Numbered steps with their urgency, written by Claude or taken from a saved playbook, and who wrote them |
| Watch afterwards | The figures to follow once the steps are taken |
| What to do | Without a plan: the rule's numbered fixes; for a failed backup or flow, the first steps |
| Buttons | **Open in wizmoni**; **Acknowledge** while an incident is open, or **Analyse with Claude** for an open finding without an incident; when `WIZMONI_URL` is an address the reader can open |

A finding with a saved playbook arrives with its plan already in the message, filled in with that moment's values; no call to Claude is made. A finding without one arrives with the rule's fixes and, when automatic analysis is on, is followed by an **Action plan ready** message once Claude has answered. See [The Claude assistant](11-assistant.md) for playbooks.

Pages to people are written in each person's own language; channel messages in the channel's language. The notification banner on a phone shows a one-line summary. A failing channel never stops the others or the inbox.

<!-- foot -->
← Previous: [Backups](09-backups.md) · [Documentation](README.md) · Next: [The Claude assistant](11-assistant.md) →
<!-- /foot -->
