<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/10-notifications.md)
<!-- /nav -->

# Notifications and Slack

Everything wizmoni tells you lands in the project's inbox, and can also go to Slack channels, with what to do written into the message.

## The inbox

The bell in the top bar shows the unread count and the latest notifications; **Notifications** lists them all, newest first, thirty at a time: **Show more** loads the next page from where the last one ended, so the list stays fast however long it grows. Each row shows its kind, severity, time, the channels it was delivered to and, when there is one, the action plan. **Analyse with Claude** opens the finding ready for an analysis; **Open the analysis** opens the plan that was sent.

| Group | Kind | When |
|---|---|---|
| Findings | Finding opened | A rule fires for the first time; the same problem coming back within 30 minutes is not announced again |
| | Finding escalated | An open finding gets more severe |
| | Finding resolved | An announced finding clears; sent at the severity that was announced, so a channel that got the alert gets the all-clear |
| Claude analyses | Action plan ready | Claude has written the steps for a finding that opened (automatic analysis) |
| | Periodic review | The review of the project reaches the chosen risk |
| Backups | Backup failed / overdue / succeeded | A run ends, or nothing has succeeded for two intervals; *Data without a backup* and *Backups keep failing* arrive as findings |
| Flows | Flow failed / acted / dry run | A flow fails, runs its action, or decides in dry run |
| Changes made in wizmoni | Traffic split changed / rollout action / certificate renewal requested | Someone changes a Cloud Run split, restarts, pauses, resumes or rolls back a Kubernetes rollout, or renews a cert-manager certificate from wizmoni; informational, naming who did it and linking to the page |
| — | Test | Someone sends a test; always delivered |

A finding announces once per severity: a warning that becomes critical is announced again, a critical that drops to warning and back is not. Notifications are kept for 30 days by default (Settings → Data).

## Slack channels

**Add** opens the channel dialog: a name, a Slack **incoming webhook URL** (Slack: Apps → Incoming Webhooks → Add to a channel), the **language** of its messages, the **lowest severity** it takes and the **kinds** it takes, either all kinds (including kinds added in later versions) or only the ones ticked, grouped as above with a line on when each is sent. Only `https` addresses are accepted; the address is stored encrypted and shown in full, with a copy button, to people who may change channels.

Click a channel, or **Details**, to change any of it in the same dialog. The dialog also lists the last deliveries with their errors, sends a test to that one channel (after saving), and deletes the channel. **Turn off** pauses a channel without losing its settings. The lightning button on the panel tests every channel at once.

## What a message looks like

| Part | Holds |
|---|---|
| Header | The severity's emoji (a check mark when resolved) and the title |
| Context line | Severity, what happened and the project |
| Body | The message with its numbers: which consumer, how many waiting, since when |
| Fields | Severity, project and environment, resource and kind, where inside it, category, open since, policy or flow, time |
| What it means | For a finding: the rule's explanation |
| Assessment | Claude's summary and the risk, when a plan is attached |
| Action plan | Numbered steps with their urgency, written by Claude or taken from a saved playbook, and who wrote them |
| Watch afterwards | The figures to follow once the steps are taken |
| What to do | Without a plan: the rule's numbered fixes; for a failed backup or flow, the first steps |
| Buttons | **Open in wizmoni**, and **Analyse with Claude** for an open finding, when `WIZMONI_URL` is an address Slack can open |

A finding with a saved playbook arrives with its plan already in the message, filled in with that moment's values; no call to Claude is made. A finding without one arrives with the rule's fixes and, when automatic analysis is on, is followed by an **Action plan ready** message once Claude has answered. See [The Claude assistant](11-assistant.md) for playbooks.

The notification banner on a phone shows a one-line summary. A failing channel never stops the others or the inbox.

<!-- foot -->
← Previous: [Backups](09-backups.md) · [Documentation](README.md) · Next: [The Claude assistant](11-assistant.md) →
<!-- /foot -->
