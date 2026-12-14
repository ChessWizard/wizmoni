<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/11-assistant.md)
<!-- /nav -->

# The Claude assistant

Each project has its own conversations with Claude, and Claude can analyse findings and review the whole project by itself. Every question is sent with fresh measurements, so answers are about the system as it is now.

## Three engines

| Engine | Answers with | Fits |
|---|---|---|
| Anthropic API | An API key stored in Settings (encrypted) or `ANTHROPIC_API_KEY` | Everything, and the only engine for work nobody starts by hand |
| Claude Code (server) | The `claude` CLI signed in on the wizmoni server | A single-person install where the server is your own machine |
| Claude Code (my machine) | The `claude` CLI on the asking person's own computer, through a paired agent | A shared wizmoni where each person uses their own Claude account |

## Scopes

Each place the assistant works has its own engine, model and effort under **Settings → Claude assistant**:

| Scope | Started by | Engines |
|---|---|---|
| Chat | A person, on the Assistant page or from a resource or finding | All three |
| On-demand analysis | A person, with **Analyse with Claude** | All three |
| Automatic analysis | A finding opening, at or above a severity, at most N per day | API |
| Periodic review | A timer: every N hours, a whole-project reading; a notification when the risk reaches a level | API |

Automatic analysis and the periodic review run with nobody there, at any hour, and must not depend on anyone being signed in: a Claude Code sign-in belongs to a person and lasts as long as their session. They take the API key, which is made for unattended use, and the daily limit keeps a flapping finding from running up the bill.

## Answer language

A conversation is answered in the language of your question. An analysis has no question to take it from, so it is chosen: the third box beside the model and effort on every **Analyse** button (a finding, a resource, a system analysis, a load scenario) picks English or Turkish for that call. It starts in the language the screens are in and remembers your last choice in this browser, like the model. Plans written while nobody is there follow **Settings → Assistant**: the automatic analysis and the periodic review each have their own answer language, and the plans sent to the inbox and Slack use the automatic analysis's.

Only the sentences change language. Risk, urgency and kind stay fixed values that every screen shows in its own language, and the names of resources, streams and metrics are kept as they are.

## Models and effort

Each scope has its model and effort in Settings → Assistant, and every **Analyse** button can pick another model and effort for its own call: on a finding, a resource, a system analysis or a load scenario. The picker remembers your last choice in this browser and marks the default. With an API key the list is the models that key can use, read from the Models API; without one, a short list of current models, and any other id can be typed. The Claude Code engines also take `opus`, `sonnet` and `haiku`. When nothing is picked, the default is `claude-opus-5-5`.

The background operations each have their own model: **automatic analysis** (the plan written when a finding opens) and the **periodic review**. Change them in Settings → Assistant under their scope.

wizmoni shapes each request to what the model takes: adaptive thinking only where it is supported, an effort the model does not have stepped down to the nearest one it does (the form says which is sent), and server-side fallback only for the models that offer it. With **server-side fallback** on, a request a model declines or cannot serve is answered by a fallback model instead of failing.

## Claude in this project

**Project settings → Claude** sets the model and effort of each kind of work for one project, on top of Settings → Claude assistant:

| Group | Processes |
|---|---|
| Assistant | Conversations, On-demand analysis |
| Operations | Automatic analysis, Periodic review, Postmortems, Dashboard planning |
| Delivery (CI/CD) | Pull request impact, Pipeline failures, Writing workflows, Merge conflicts |

A process with nothing chosen inherits the model and effort from Settings. For a single call the order is:

1. the model or effort picked next to the button for that call;
2. the project's choice for the process;
3. Settings.

The engine (the Anthropic API, Claude Code on the server, or your own machine) and the API key stay in Settings for the whole console, and automatic analysis and the periodic review always run on the API. Changing these choices needs the configure role.

## Pairing your machine

Settings → **My machines** → **Pair a machine** shows a code that works once, for ten minutes, and the commands to run on your computer (Node 18 or newer):

```bash
curl -fsSL https://wizmoni.example.com/wizmoni-agent.mjs -o wizmoni-agent.mjs
node wizmoni-agent.mjs pair ABCD-2345 --panel https://wizmoni.example.com
node ~/.wizmoni-agent/wizmoni-agent.mjs run
```

The agent copies itself to `~/.wizmoni-agent/`, keeps its token in `~/.wizmoni-agent/agent.json` (mode 600; wizmoni keeps only an HMAC of it), dials out to wizmoni and waits. Nothing listens on your machine, so it works behind NAT, a VPN or a firewall. The machine appears under My machines with its Claude Code version, the account it is signed in to, and whether it runs Claude Code without tools.

| Command | Does |
|---|---|
| `status` | What the agent sees: wizmoni reachable, which `claude` it runs, signed in or not, the limits it can apply |
| `use claude <path>` | Pins the `claude` to run when `PATH` finds the wrong one; `use claude auto` removes the pin |
| `run --dry-run` | Refuses every request, to try the connection without running anything |
| `service` | Prints a launchd (macOS) or systemd (Linux) definition so the agent starts with the machine |
| `update` | Replaces the agent with the version the paired wizmoni serves |

Sign in to Claude Code on that machine once (`claude auth login`); `status` and the machine card say when the login has expired.

## What runs on your machine

The agent runs one program, `claude`, and builds its command line itself from a structured request: a question, the context, a model and an effort. wizmoni never sends a command line. Claude Code starts in `~/.wizmoni-agent/work` in read-only plan mode, with no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`) and none of your customisations (`--safe-mode`) wherever the installed version knows those switches; an older one gets every tool refused by name. Variables of a Claude Code session the agent was started from are not passed on. Every request is printed in the agent's terminal before it runs.

A conversation on this engine continues on the machine it began on and only for its owner, because a Claude Code session resumes only where it was created. Analyses are not saved as sessions on your machine.

## Conversations

**Assistant → New conversation** starts one for the whole project with the chosen engine; **Ask Claude** on a resource or a finding starts one scoped to it with the chat scope's engine. The first screen offers questions to start with: the project's health, how much more traffic it can take, whether workers are sized right, the biggest risks.

A conversation is stored with its first question, not when it is opened: opening one and leaving without asking leaves nothing behind. **Ask Claude** on a finding or a resource returns to the last conversation you had about it, so its earlier answers stay in view; **New conversation** always starts another. Every question and answer is kept until the conversation is deleted, and the list on the left shows each one with how many messages it holds. While an answer is being written the conversation follows it, unless you scroll up to read; the page itself stays where you put it.

## What Claude sees

The context is rebuilt for every question: the project's resources and their states, derived metrics (rates, backlogs, saturation, capacity, endpoint latency and certificates), relations, open findings with evidence, for a scoped conversation the resource or finding in detail, and the history digest described below. Each resource also carries its links — its page, and its Logs and Query Explorer when it has them — with the Explorer questions it can answer and their parameters. A ClickHouse carries its load, merges, replication and disks; a PostgreSQL its transactions, connections, locks, wraparound, replication and slots, and its heaviest tables and statements; a cluster carries its members, the client load apart from the servers' internal chatter, and for each replicated stream its leader and the member it was read from. Secrets — tokens, passwords, keys, webhook URLs — are never included. With the API engine this context is sent to Anthropic; with the Claude Code engines it goes to the account signed in on the server or on your machine.

## The collected history

Claude does not only see the present. Every question and every analysis carries a **history digest**: for the metrics that describe each kind of resource (a NATS server's message rates, backlog, storage, CPU and memory; a worker's arrivals, acknowledgements, backlog, instances and CPU; an API's requests, errors, p95 latency, instances and CPU; a Redis's operations, memory, hit ratio, latency, clients and evictions; an endpoint's latency and whether it answers), the average, lowest, highest and latest value and the minute of the peak, over the last 24 hours, 7 days, 30 days and everything stored. A window is left out while the history is not yet longer than the one before it. The digest is a few hundred to a few thousand input tokens, depending on how many resources the project has, and is read from the minute and hourly rollups in well under a second.

In a conversation on the **Anthropic API** engine Claude can also read the history and the logs in detail by itself, with tools wizmoni answers:

| Tool | What it returns |
|---|---|
| `list_metrics` | Every metric stored for one resource (streams, consumers and relations included) and how far back its history goes |
| `metric_history` | Up to 8 metrics of one resource over a window: a range (15 minutes to a year, or `all`) or a from/to time, in about 120 buckets of average, lowest and highest value, with a summary |
| `search_logs` | The log lines of one resource, named as in the project: the last N minutes or a from/to time (up to 7 days back), the lowest level, words to look for, one source (a container, a pod or a cluster member), up to 200 lines with each cut to 400 characters, and the Logs Explorer path of the same query |

So a question like *"when did the fulfiller's backlog start growing this week?"*, *"is today's traffic higher than last Monday's?"* or *"how did Redis memory change over the month?"* is answered from what wizmoni stored, and the screen says which resource Claude is reading while it does. Windows of a few hours read the raw collections, a few days the minute rollups and longer ones the hourly rollups, so a short spike inside a long window shows in the highest value rather than the average. A question takes at most eight rounds of lookups; the tool calls count as input and output tokens like the rest. The Claude Code engines and analyses get the digest but not the tools.

`search_logs` reads exactly what the [Logs tab](23-logs.md) reads, as the person asking: conversations need the operate role, like the tab, and every read is written to the audit log marked as coming from the assistant. So *"why did the fulfiller restart at 3 am?"* is answered from the lines of that hour, quoted, with the link to them.

**Settings → Assistant → Use the collected history** turns the history digest and the two history tools off, so that only the present state is sent; the log tool stays. How long each tier is kept is set under Settings → Data (see [Where the data lives](16-data.md)); Claude can read whatever is still kept.

## Links to the evidence

Claude points at evidence instead of describing where to look. A Markdown link to a Logs or Explorer path of the project becomes a button in the answer — *Logs of orders-worker 14:05–14:20*, *Consumer billing in ORDERS* — carrying the window, level, words and source of the logs, or the Explorer question with its parameters, so the button opens what Claude read. Claude is told to link only to paths its context gives and never to invent a question; a project path that is not well formed is shown as plain text, and ordinary web links stay ordinary links.

## Analyses and reviews

**Analyse with Claude** on a finding or resource asks for a structured answer: a summary, a risk level, likely causes, prioritised actions (each with urgency, kind and whether wizmoni can automate it with a flow or a backup) and what to watch afterwards. It runs in the background; the screen fills in when it is done. System analyses and load scenarios are interpreted the same way, from the figures wizmoni computed (see [Capacity and system analysis](07-capacity.md)).

**Insights → Analyses** keeps every analysis, newest first and thirty at a time: who or what started it (a person, a finding, the periodic review), the model and effort, the risk and the outcome. Filter by kind, open one to read it in full, or jump to its finding. The tiles count the Claude calls made today and the ones playbooks saved.

## Playbooks: answering the same problem once

When Claude analyses a finding it is told which values change from one occurrence to the next (the backlog, a rate, the subject) and writes them as placeholders. The answer is kept as the **playbook** for that rule on that resource. The next time the same rule fires there:

1. the announcement carries the playbook's plan, filled in with that moment's values, to the inbox and to Slack;
2. the finding's analysis panel shows it as a saved playbook, marked *no Claude call*;
3. automatic analysis is skipped, so the daily allowance is not spent.

On the finding, **Apply without Claude** answers it from the playbook again; **Mark as correct** approves it; **Retire** sends the next occurrence to Claude again; asking Claude again replaces the playbook in the chosen language with the new answer. Playbooks are kept per language: a finding answered in English and in Turkish has one of each, the panel opens on the one in the answer language and a switch above it moves between the languages; **Apply without Claude**, **Mark as correct** and **Retire** act on the one shown. A playbook in another language is still shown, marked with its language, until one in yours is written. **Insights → Analyses → Saved playbooks** lists them all with how often each was used.

**Automatic analysis** (Settings → Assistant) asks Claude for a plan when a finding at the chosen severity opens and no playbook answers it, within a daily limit; the plan is sent as **Action plan ready**. A periodic review at or above the chosen risk also notifies the project's channels, linking back to it.

<!-- foot -->
← Previous: [Notifications and channels](10-notifications.md) · [Documentation](README.md) · Next: [Settings, people and security](12-settings-security.md) →
<!-- /foot -->
