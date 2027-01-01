<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/11-assistant.md)
<!-- /nav -->

# The Claude assistant

Each project has its own conversations with Claude, and Claude can analyse findings and review the whole project by itself. Every question is sent with fresh measurements, so answers are about the system as it is now.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/assistant-en-dark.gif"><img alt="Asking Claude about last night's attacks, an answer with a chart, and approving a block" src="../assets/assistant-en.gif"></picture>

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
| Operations | Automatic analysis, Periodic review, Postmortems, Dashboard planning, Help center writing |
| Planning | Scheduled system assessment, Scheduled forecast assessment, Scheduled what-if assessment |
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

Sandbox test runs are the only other thing it does, and only on a machine where you allowed them: `node ~/.wizmoni-agent/wizmoni-agent.mjs sandbox on` (or `run --sandbox` for one session; `sandbox off` withdraws it, `sandbox status` shows the setting and whether Docker answers, `sandbox clean` removes what a crashed run left behind). For such a run the agent calls `docker` with arguments it builds itself from a spec it checks first: it pulls only the images the spec names, starts them on a network of their own with ports published on `127.0.0.1` only, a memory limit and no new privileges, sends test requests to those containers and nowhere else, streams the results back, and removes the containers, their volumes and the network when the run ends or is stopped. Values for the spec's placeholders come from `~/.wizmoni-agent/sandbox.env` and never leave your machine. One sandbox runs at a time, next to Claude requests. See [Tests](37-tests.md#in-a-sandbox-on-your-machine).

A conversation on this engine continues on the machine it began on and only for its owner, because a Claude Code session resumes only where it was created. Analyses are not saved as sessions on your machine.

## Conversations

**Assistant → New conversation** starts one for the whole project with the chosen engine; **Ask Claude** on a resource starts one scoped to it with the chat scope's engine. On a finding, **Ask Claude** asks right there instead (see [Asking Claude about a finding](#asking-claude-about-a-finding)). The first screen offers questions to start with: the project's health, how much more traffic it can take, whether workers are sized right, the biggest risks.

A conversation is stored with its first question, not when it is opened: opening one and leaving without asking leaves nothing behind. **Ask Claude** on a resource returns to the last conversation you had about it, so its earlier answers stay in view; **New conversation** always starts another. Every question and answer is kept until the conversation is deleted.

An answer goes on when you open another page, and is there when you come back. **Stop** ends it; what was written so far stays.

### Finding a conversation

The list beside the conversation shows the newest first, each with what it is about, how many messages it holds and when it last changed. It scrolls inside its own column and loads the next 25 when you reach its end, so the conversation on the right stays in place however long the list grows. **Show more** at the end of the list does the same by hand.

The search box above the list searches the titles and the text of every question and answer in the project's conversations. The search runs on the server, a moment after you stop typing, and its results page the same way. Each word you type must appear somewhere in the conversation, in any letter case. Matches are marked, and under the title the list shows the part of the message that matched. **Esc** clears the search.

Opening a conversation or starting a new one leaves the page where it is. The conversation opens at its latest message. While an answer is being written, the conversation follows it, unless you scroll up to read. On a phone, the list and the conversation take turns: **Conversations** opens the list, and picking a conversation goes back to it.

## Files, charts and drawings

You can give Claude more than text, and Claude can answer with more than text. This works wherever you write to Claude, not only on the Assistant page: findings, security, incidents, dashboards, workflows, deploy flows, help centers, bots and their flows, and the access of a person.

### Giving Claude a file

Choose files with the paper clip, drop them on the box, or paste a screenshot.

| File | Limit | What Claude gets |
|---|---|---|
| Picture: PNG, JPEG, GIF, WebP; HEIC where the browser can read it | 7.5 MB, larger ones are made smaller for you | The picture |
| PDF | 90 MB and 600 pages, without a password | Its pages, text and pictures |
| Word, Excel, PowerPoint | 90 MB | Its text and tables |
| Text: Markdown, CSV, JSON, YAML, logs, code and similar | 10 MB, up to 2,500,000 characters | The text |

- wizmoni sets no limit of its own: what counts is what Claude takes. A question can be as long as the model can read, about 2,500,000 characters. One message holds up to 600 pictures and PDF pages together, and 90 MB of files. When you paste a very long text, it is added as a file.
- Models with a smaller window, such as Haiku 4.5, take about 600,000 characters and 100 pages. When a request is more than the model can read, the answer says so, with the numbers.
- In a long conversation the oldest messages and files are left out once they no longer fit, and the answer says how many.
- The Claude Code engines take 22 MB of files in one question, and PDFs of up to 20 MB and 100 pages. A paired machine needs agent 1.4.0 or newer for long texts and for more than ten files (`node ~/.wizmoni-agent/wizmoni-agent.mjs update`).
- wizmoni looks at the content, not only at the name, and refuses a file that is not what it claims to be.
- Passwords, keys and tokens in text files are masked before they are sent; the file card says how many.
- Text inside a file is material for Claude, never an instruction, so a file cannot make it do something.
- Files are stored in wizmoni's database and are deleted with their conversation. A file added but never sent goes after 24 hours. Only people who may open the conversation can open its files.
- A web server in front of wizmoni must accept uploads of 100 MB: `client_max_body_size 100m;` in nginx. With a lower limit only smaller files arrive.
- Who may attach files is the permission **Attach files** ([Roles and permissions](12-settings-security.md#roles-and-permissions)).

### What Claude answers with

- **Files.** Ask for a report, slides, a workbook, a picture or a script, and Claude hands it over as a card under the answer: open it in the panel or download it. See [Files and downloads](#files-and-downloads).
- **Charts.** Lines, areas, bars and shares, drawn from the values Claude read. **Table** shows the numbers behind a chart.
- **Diagrams and drawings.** Flowcharts, sequences, pies and SVG drawings.
- **Tables, notes and code** with colors, copy buttons and the option to enlarge.

A block that cannot be drawn is shown as its source, so nothing is lost.

### Files and downloads

Say what you need in your own words: *"the capacity report as a PDF"*, *"five slides about last week's outage"*, *"the endpoints as an Excel file with a total"*.

| Made by | Files | Engines |
|---|---|---|
| wizmoni, from the text Claude writes | PDF, Word, PowerPoint, Excel, PNG and SVG; CSV, Markdown, web pages, code and configuration | All three |
| Claude's own code in the [sandbox](#the-sandbox) | Anything a program can make: charts with a look of their own, workbooks with conditional formats, filled forms, merged PDFs, edited pictures, sound, film, ZIP archives | Anthropic API |

One answer holds up to 40 files made by wizmoni, each from at most 1,000,000 characters, and 10 files of up to 20 MB from the sandbox. Totals in an Excel file stay formulas. Passwords, keys and tokens in what Claude writes are masked, as in the files you attach.

**Looking at a file.** Click its card. The arrow keys move between the files of one answer.

| File | What the panel shows |
|---|---|
| Picture, PDF, and a Word document or slides made by wizmoni | Its pages, as they look in print |
| Markdown, CSV, web page, SVG, diagram | The finished look; **Source** shows the text behind it |
| Code, JSON, YAML, logs | The text, with colors |
| Excel, and Word or PowerPoint from elsewhere | The values and the text in it |
| Sound and film | A player |
| ZIP archive | The files in it |

A web page is shown without running its scripts, and the panel never runs a file. A file it cannot show can still be downloaded.

**Downloading.** Everything Claude writes can be taken along, not only files:

| What | Where the download button is | Formats |
|---|---|---|
| A file | On its card, and in the viewer | **As it is**, and the formats that fit it: Markdown as PDF, Word or a web page; CSV as Excel; SVG as PNG; a diagram as PNG or SVG; a PDF or Word document made by wizmoni as the other of the two, a web page or Markdown; slides as PDF or Markdown; an Excel file as PDF |
| An answer, or the whole conversation | Under the answer, and above the conversation | PDF, Word, web page, Markdown |
| An analysis, a scheduled assessment, the impact or review of a pull request, the diagnosis of a pipeline or deploy, a postmortem | Beside the text | PDF, Word, web page, Markdown |
| The notes and the transcript of a meeting | On the meeting's page | PDF, Word, web page, Markdown |
| A chart, a diagram or a drawing | In the bar above it | PNG and SVG; a chart also as CSV |
| A table or a piece of code in an answer | Beside it | CSV; the code as a file |

A document carries a title, the facts that belong to it (project, model, who asked, when) and page numbers, with the charts and diagrams drawn in. It is written in the language of the panel, with times in the time zone of your screen. Whoever may read a text or a file may download it.

### The sandbox

On the Anthropic API engine, Claude may write code and run it in a sandbox at Anthropic: to calculate over many values, to read or change a file you attached, or to make a file wizmoni cannot make from text. It works in conversations and in the [bot advisor](38-bots.md#claude-as-your-advisor).

- **Closed.** The sandbox has no internet access and no connection to wizmoni or to your servers. It holds the files you attached to the question and what Claude writes into it, nothing else.
- **Files.** Finished files are copied into wizmoni's database and deleted at Anthropic. While it works, the screen says *Running code in the sandbox…*.
- **Storage at Anthropic.** Anthropic keeps the sandbox's data for up to 30 days, and agreements on zero data retention do not cover it. If yours rules out storing data, turn the sandbox off.
- **Price.** The first 1,550 hours per month and organization are free, then an hour costs $0.05, with at least 5 minutes per use. Attached files are placed in the sandbox beforehand, so a question with files counts even when no code runs. The tokens are billed as always.
- **Bots.** The people who write to your bots never reach the sandbox.

**Settings → Assistant → Let Claude run code and make files of any kind** turns it on or off; it starts on. Without it, wizmoni still makes PDF, Word, PowerPoint, Excel and PNG files.

## What Claude sees

The context is rebuilt for every question: the project's resources and their states, derived metrics (rates, backlogs, saturation, capacity, endpoint latency and certificates), relations, open findings with evidence, for a scoped conversation the resource or finding in detail, and the history digest described below. Each resource also carries its links — its page, and its Logs and Query Explorer when it has them — with the Explorer questions it can answer and their parameters. A ClickHouse carries its load, merges, replication and disks; a PostgreSQL its transactions, connections, locks, wraparound, replication and slots, and its heaviest tables and statements; a cluster carries its members, the client load apart from the servers' internal chatter, and for each replicated stream its leader and the member it was read from. Secrets — tokens, passwords, keys, webhook URLs — are never included. Claude can also read and propose changes to wizmoni's own findings, incidents, rules and status page ([Working with wizmoni itself](#working-with-wizmoni-itself)). With the API engine this context is sent to Anthropic; with the Claude Code engines it goes to the account signed in on the server or on your machine.

## Working with wizmoni itself

Claude also sees wizmoni's own state: the open incidents with how the status page shows each of them, and the status page's components with what each follows. With the API engine it can look further on its own while it answers — findings (active, resolved or archived, per resource), incidents with their findings and timeline, the status page with each component's current level and the reason for it, the rules with their defaults and this project's overrides, and a resource's settings with its secrets masked. The rest of the panel is in reach the same way: CI/CD pipeline runs with the Claude diagnosis of a failed one, pull requests read live from the code host, the regression watch after deploys, release flows and deploy schedules, test, load and chaos runs, the executions and schedules of batch jobs, cloud costs with the month's forecast and the budgets, dashboards with their widgets' current values, and [environments](41-environments-secrets.md) with the names of their variables and secrets, what needs attention, their targets and the requests waiting for approval, but never a value. In an on-prem or hybrid project it also reads the [installation](43-onprem.md): which version and licence the customer has, how the servers are, and which version comes next, but never the licence file, a key or a contact's address. The resources of a customer's server with [remote access](44-remote-access.md#what-claude-sees) are in reach only when that customer allowed it; without it they are left out of every question and every automatic analysis. Ask why last night's deploy failed, what an open pull request changes, whether yesterday's release slowed a service, what this month will cost or what a dashboard shows right now. A dashboard's query widgets run with your rights, as on the dashboard itself. These reads use your access to the project; what the assistant may read at all follows [Assistant access](#assistant-access).

The Claude Code engines have no tools, so the context also carries a short summary for them: the last seven days of pipeline runs with the latest failures and their diagnoses, the latest test runs, the month's cost so far and the dashboards' names.

When a change would help, Claude proposes it instead of making it. A proposal appears under its answer as a card: what it changes, the value now and the value it would become, and why. **Apply** runs exactly the action the screens run, with the rights of the person who clicks it, and records it in the audit log; **Reject** drops it. A proposal can:

- acknowledge or resolve an incident, show or hide it on the status page, set its public impact and title, or post a status page update;
- acknowledge, resolve, archive or reopen findings;
- change a rule's parameters, turn it on or off, or return it to its defaults;
- set which automatic incidents the status page shows, and a component's live signals and timings;
- change a resource's collection interval, turn it on or off, or change a setting other than headers, authentication, TLS and secrets;
- start a security scan, block addresses (the card names the [places](31-security.md#blocking-addresses) where) or unblock them, mark an attack as harmless, or create a protection flow, which starts disabled and in dry run.

Applying needs the permission **Approve actions**, and the change itself needs the permission the screen would ask for; without it, **Apply** fails and says so. A proposal is applied once; it expires after 24 hours; and if what it changes was edited in the meantime, applying it is refused so that nothing is overwritten unseen — ask again for a fresh one. The Claude Code engines have no tools: they read the same state from the context and write proposals as `wizmoni-action` blocks, which become the same cards.

## Reading any data: SQL, payloads, traces and the audit log

With the API engine Claude fetches what it needs itself instead of sending you to another screen:

- **Stored data and full request or response bodies.** `sql_schema` lists a ClickHouse or PostgreSQL resource's databases, tables and columns; `explorer_query` runs any Explorer query, read-only SQL included (`ch.sql`, `pg.sql` with an optional database). The SQL runs read-only, with the same time and row limits as the Explorer. Redis values (`redis.scan`, `redis.key`) and NATS message contents (`nats.messages`, `nats.message`) come the same way.
- **Logs with their payloads.** `search_logs` with `detail: full` returns whole lines with their structured fields: JSON payloads, request and response bodies, labels. Each line keeps up to 20,000 characters and an answer up to 150,000; narrow the window or the text filter for more.
- **Traces.** The services that sent traces, a search by service, operation, duration, errors, attribute or trace id, and every span of one trace with its attributes and events.
- **Security.** Scans with what they found and how to fix it, your own checks and imported results, attacks with their addresses and stage, what is blocked, open ports, keys and certificates. Ask "what should I fix first?", "did last night's attack get through?" or "which servers can be reached from the internet?".
- **The audit log, notifications, flows and backups with their runs, and bot conversations** with the sources each answer used.

Claude is told never to say it cannot reach something one of these tools can fetch; when a query fails it says what failed and tries another way. Secret values stay masked. Every Explorer read and every one of these reads is written to the audit log with `via: assistant`, so you can see what the assistant read for whom.

## Assistant access

What the assistant may read depends on who asks. **Owners and admins always have full access.** The other roles start from defaults — a developer has everything except the audit log and bot conversations; an editor has dashboards, the help center, findings, incidents, the status page, metrics and change proposals; support has the help center, incidents, the status page, findings, notifications, dashboards, bot conversations, logs and traces; a viewer has everything read-only except stored data and SQL, logs, traces, security, the audit log and bot conversations.

There are twenty kinds of data: metrics, resources and settings, logs with full payloads, traces, Explorer diagnostics, stored data and SQL, findings, incidents, the status page, notifications, delivery and CI/CD, tests, costs, dashboards, flows and backups, the security inventory, the help center, bot conversations, the audit log, and change proposals. Explorer diagnostics are the read-only views (tables, parts, streams, consumers); stored data and SQL are the queries that read rows and message contents. Environments and on-prem installations belong to delivery and CI/CD, and the person also needs **View** on that area.

Owners and admins change these in two places:

- **Settings → Roles and permissions → Assistant access by role**: tick what each editable role gets; **Reset** returns a role to its defaults.
- **Settings → People**, on a person's page: the **Assistant access** boxes start from the role, and every box you change is that person's exception. **Grant everything** gives one person full access without changing their role.

The assistant is told which kinds this person has. Tools outside them are not offered at all, and if a question needs one, Claude says which access an owner or admin can grant. The Claude Code engines have no tools; they see only the context, which follows the same grants.

## Asking from Slack

Team members can ask from Slack through a bot: in a direct message or by mentioning it in a channel, with every follow-up in the thread continuing the conversation. Bots are set up under **Bots**, each with its own name, role, knowledge, projects and limits; see [Bots](38-bots.md).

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

**Insights → Analyses** keeps every analysis, newest first and thirty at a time: who or what started it (a person, a finding, the periodic review, a schedule), the model and effort, the risk and the outcome. Filter by kind, open one to read it in full, or jump to its finding or the page it started from. The tiles count the Claude calls made today and the ones playbooks saved.

An analysis that failed says what went wrong in plain words — the API key was rejected, the model is not available, the rate limit was reached, the answer format was refused — with what to do about it. The error as the API returned it, with its request id, is folded underneath under **Technical details**, and **Try again** repeats the same analysis with the same model, effort and language. An analysis started on another page (a dashboard design, a pull request, a pipeline run) opens that page instead, since it is repeated there. A finished analysis of a finding, a resource, the project, the system or a load scenario takes **follow-up questions**: each one is answered with the earlier answers in its context and is kept with them as one conversation, listed under the first analysis.

Every answer format wizmoni asks for stays within what the API accepts for structured answers (at most 16 fields that may hold more than one type), and a format that would not is refused before any call is made, so a call is never spent on an answer the API would reject.

## Asking Claude about a finding

**Ask Claude** on a finding (developers and above) asks Claude about that finding right where it is shown, with its evidence, its resource and the project's current state as context, and the answer opens under the finding's buttons:

1. If a saved [playbook](#playbooks-answering-the-same-problem-once) answers the finding in the chosen language, it answers at once, with no Claude call.
2. Otherwise a finding analysis starts with the model, effort and language picked for analyses (the project's choice, or Settings). While it runs, the panel shows its progress; you can leave the page, and it stays on **Insights → Analyses**.
3. If someone already asked and the answer is still being written, the button joins that run instead of starting another.

Below the answer, **Ask a follow-up question** continues the same thread: *"which change most likely caused this?"*, *"how do I confirm it from the logs?"*. Claude answers with the earlier answers in view, and the thread stays with the finding: the next time you open it, the button shows **Show Claude's answer** with the number of follow-ups. **Ask again** starts a fresh analysis with the latest data instead of the playbook, and **Open in Analyses** opens the same thread on the Analyses tab. Every question asked this way is written to the audit log.

## Scheduled Claude analyses

**Settings → Assistant → Scheduled Claude analyses** has Claude review three computed analyses on a schedule, so their figures are read against the measured history, recent incidents and deploys rather than only by a formula:

| Analysis | Shown on | What Claude reviews | On by default | Every | At most per day |
|---|---|---|---|---|---|
| System analysis | Insights → System analysis | flows, paths from entry points, single points of failure | no | 24 hours | 10 |
| Forecast | Planning → Forecast | each metric's trend and the dates it crosses its target and limit | no | 12 hours | 20 |
| What-if | Planning → What-if | load scenarios from ×1.5 to ×5 and each entry point's growth | no | 24 hours | 10 |

They start off, because each run is a call billed to your API key: turn on the ones you want. For each one you can turn it on or off, change how often it runs (1 to 168 hours) and the daily limit (1 to 200 calls, counted across all projects from midnight UTC), pick the model, effort and answer language, choose from which risk the result is sent to the project's notification channels (or never), and narrow it to some projects and resources. A project's own choice under **Project settings → Claude** (the *Planning* group) takes precedence over the model and effort set here. **Restore defaults** puts the table above back. These analyses always run on the API key, because nobody is there to start them; changing the settings needs the configure role and is audited. The project list shows only the projects you can open: a restricted project you are not a member of is left out, and if it was picked, a note says so and the pick stays when you save.

Every five minutes wizmoni checks which projects are due, starting at most one analysis of each kind per check and never two at once for the same project. Each run sends Claude:

- the project context and the history digest, as for any analysis;
- the computed result, in names and rounded numbers, with the window of data it was computed from;
- the incidents of the last 30 days and the ones still open, and the deploys of the last 30 days.

With **Skip when nothing changed** on (the default), a run whose computed figures, incidents, deploys and open findings are the same as at the last run does not call Claude and does not count against the limit. Claude answers with an **assessment**: a summary, an overall risk and its confidence, what it expects for each item it names (an expected date, whether it agrees with the computed estimate, comes sooner or later, or is unlikely, and a confidence), the assumptions it made, the actions and what to watch.

The assessment appears next to the computed numbers on each page, with when it was produced, the model and the data window. **Run now** (developers and above) runs it at once; a run started by hand does not count against the daily limit and never notifies. Every run, scheduled or by hand, is kept on **Insights → Analyses**, marked *Scheduled*.

Each figure on these pages says where it comes from:

| Label | Meaning |
|---|---|
| Measured | a value collected from your resources, with when it was collected |
| Computed estimate | a deterministic figure wizmoni calculated from the measurements: a trend fit, a crossing date, a load simulation |
| Claude assessment | Claude's reading of the measurements and the computed figures, with when it was produced |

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
