<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/32-dashboards-views-search.md)
<!-- /nav -->

# Dashboards, saved views and search

Three ways to reach what you need faster. **Observe → Dashboards** builds boards of your own from metrics, findings, incidents, SLOs, checks and budgets. A **saved view** remembers a page with its filters and tabs. **Search** (⌘K, or Ctrl K) finds anything in the projects you can open and runs common commands.

## Dashboards

A project's dashboards are listed under **Observe → Dashboards**. Each card shows the board's name and description, how many widgets it has and of which kinds, its default time range, who made it and when it last changed.

### Creating a board

**New dashboard** asks for a name, an optional description and where to **Start from**:

- **A ready-made board** holds resource health, open findings, active incidents, and a metric chart for each of up to four resources: the project's first resources by name, not counting cluster members. Each of them also gets a single value with thresholds where its kind has one: JetStream storage for NATS, memory for Redis and ClickHouse, connections for PostgreSQL, backlog for a worker and the error share for an API.
- **A blank board** opens in edit mode, so you add the widgets yourself.
- **Describe it to Claude** asks what you want to see, in your own words. Claude designs the board from your resources and their live metrics, and the board opens in edit mode so you check it before saving. The name is optional: left empty, Claude names the board and its summary becomes the description. See [Designing a board with Claude](#designing-a-board-with-claude).

Names are unique within a project. **Duplicate** copies a board, layout included, as your own board named *Name (copy)*, then *Name (copy 2)*, and so on.

### Widgets

| Widget | What it shows | Settings |
|---|---|---|
| Metric chart | Up to four series of one resource over the board's time range | Resource, metrics |
| Single value | One series reduced to its last, average, minimum or maximum value, coloured by thresholds | Resource, metric, **Show**, **Warning at**, **Critical at**, and whether the value is bad above or below them |
| Findings | Open findings, most recent first, and how many more there are | The whole project or one resource, severity, rows |
| Incidents | Active incidents, or the latest ones, with the open and acknowledged counts | **Show**, rows |
| SLO | The attainment against the objective and how much of the error budget is left, with a warning while a burn-rate alert fires | SLO |
| Synthetic check | The check's state, last run, uptime over 24 hours, latency and last error | Check |
| Resource health | How many resources are up, degraded and down, and each one's state | Resources; leave all unticked for every resource except clusters |
| Budget | This month's spend against the budget, and the month-end forecast | Budget |
| Note | Your own text in Markdown, such as where to look first or a runbook link | Text |

Every widget can have a title; left empty, it is named after its source. Thresholds use the metric's own unit, as its chart shows it. A board holds up to 40 widgets.

**Add widget** first shows each kind with a sketch of how it looks. The editor then has the settings on the left and a **live preview** on the right: the widget as it will appear on the board, at its real width and height, with live data for the board's time range, so you see the result before adding it. Every setting has an info icon (ⓘ) that says what it does, in which unit, and when to pick which value.

The metric list is grouped by what each metric belongs to: the server, a stream, a consumer, a relation, a disk. Each metric shows its plain name and a line on what it measures, and the filter searches names, explanations and keys. Choosing metrics with different units for one chart shows a warning, because they share one axis.

Charts fill the whole widget. The value axis is rounded to readable steps, the area under each line is shaded, and pointing at a chart shows every series' value at that moment.

### Arranging a board

The board is a grid of 12 columns. A widget is **1/4**, **1/3**, **1/2**, **2/3** or **Full** wide and **Short**, **Medium** or **Tall** (one, two or three rows of 140 pixels). On screens up to 860 pixels wide, widgets stack in one column.

**Edit** turns on the layout tools:

- Drag a widget by its handle, left of its title, to move it. The others make room as you go, and the page scrolls when you reach the top or bottom edge.
- Drag its corner (bottom right) to resize it. The size snaps to the nearest width and height.
- **Esc** during a drag puts the widget back where it was.
- With the keyboard, focus the handle: the arrow keys move the widget and **Shift** + arrow keys resize it. A screen reader hears the new position.
- The buttons right of the title move the widget earlier or later, edit it, duplicate it and remove it. **Add widget** opens the list of kinds.

**Save** stores the layout for everyone who opens the board. **Cancel** drops your changes. Leaving the page with unsaved changes asks first.

### Designing a board with Claude

**Design with Claude** (in edit mode, and on an empty board) and **Describe it to Claude** (when creating a board) let you say what the board is for, for example *which NATS consumers fall behind, the API's error rate and latency, and whether the databases run out of connections*. The examples under the box fill it in for you.

Claude receives:

- the project's resources, with the metric keys each one records now and what each metric measures;
- the project's SLOs, synthetic checks and cost budgets;
- the live context the assistant uses: open findings, relations, capacity estimates, recent flows and backups;
- when you add to a board, the widgets already on it.

It answers with a board: the widgets, their settings, sizes and order, the most telling numbers first. The proposal is drawn with live data in its real layout before anything changes, and the ⓘ on each widget says why Claude chose it. What the request needs but wizmoni does not measure is listed above the board instead of being made up. A suggestion that points at a resource, metric, SLO, check or budget this project does not have is left out and counted.

- **Add to the board** keeps every widget and adds only what the request is missing.
- **Replace the board** swaps all widgets for the design.

Either way the board stays in edit mode: move, resize or remove what you like, then **Save**. Nothing is stored until you save. **Ask again** goes back to the request.

Claude runs with the engine, model and effort that **Settings → Assistant** sets for the analyses you start: the Anthropic API, Claude Code on the wizmoni server, or Claude on your own machine (see [The assistant](11-assistant.md)). The name, titles, reasons and summary come back in the panel's language. One design proposes up to 16 widgets, and a request is up to 1,000 characters. Every design is recorded under **Insights → Analyses** as *Dashboard design*, with the request, the model and the result.

### Time range and refresh

A board opens at its own default range: 15 minutes, 1, 6 or 24 hours, 7 or 30 days. Outside edit mode, the range picker changes the range for you only and keeps it in the address (`?range=24h`), so a link opens the same range. In edit mode, the range you pick becomes the board's default when you save. **Details** changes the board's name and description. Every widget refreshes every 30 seconds.

### Who can change a board

Anyone who can open the project sees its boards. Operators create boards and change or delete the boards they made. Admins change and delete any board.

A widget can only point at this project's resources, SLOs, checks and budgets. wizmoni checks this when a board is saved, and the widget data API reads only the project the board belongs to. When a widget's source is deleted, the widget says so instead of showing stale numbers.

## Saved views

A saved view is a project page with its filters, tabs and time range, exactly as it is now. Examples are **Insights** filtered to critical findings, the on-call tab of **Incidents**, or **Costs → Budgets**.

### Saving and opening

Open the page, set it up, then choose **Saved views** (the bookmark in the top bar) → **Save this view**, or press ⌘K and pick **Save this view**. Give it a name of up to 60 characters and choose:

| Option | Effect | Needs |
|---|---|---|
| **Share with everyone in this project** | Everyone who can open the project sees the view under **Shared with the project** | Operator |
| **Pin to my sidebar** | A private view appears in your own sidebar | Anyone |
| **Pin to everyone's sidebar** | A shared view appears in everyone's sidebar | Admin |

The menu groups views into **On this page**, **Pinned**, **Mine** and **Shared with the project**. Pinned views sit in the sidebar under the project's sections, and the one you are on is highlighted.

### Changing a view

The pencil next to a view renames it, changes its options, or, with **Replace it with the page I am on now**, points it at the current page. You change and delete your own views. A shared view of someone else's can be changed or deleted by admins only, and other people's private views are never shown to you.

### What a view stores

A view stores only the page's path inside the project and its query string. Parameters are sorted and empty ones dropped, so the same filters always make the same view. Pages outside a project cannot be saved, and paths with `..`, `//` or a `#` fragment are refused. Each person can keep up to 200 views per project.

## Search and commands

Press **⌘K** on a Mac or **Ctrl K** elsewhere, or click **Search…** in the top bar.

### What it finds

It searches every project you can open. A restricted project is searched only if you are one of its members.

| Kind | Matched on |
|---|---|
| Projects | Name, address and description |
| Resources | Name and kind |
| Dashboards | Name and description |
| Saved views | Name; your own and shared ones |
| Incidents | Number and title; open ones and those of the last 30 days. Type `#42` or `42` to jump to incident 42 |
| Findings | The open finding's title, its resource and its rule |
| SLOs, synthetic checks, runbooks, flows | Name |

### How results are ordered

Letters are matched in any case, and Turkish letters and accents are folded, so `isci` finds *İşçi kuyruğu*. Every word you type must match. An exact match ranks above a prefix, then the start of a word, then a match inside a word, then letters in order with gaps.

Results from the project you are in get a boost, and critical and warning items a smaller one. Each kind shows up to 6 results, and the list shows up to 40.

### Commands

With an empty box, the palette lists:

- the last 8 things you opened, kept in this browser only
- the pages of the current project, its on-call schedules and its status page settings
- **New dashboard** and **Save this view**
- projects, console settings, your account and the on-call view
- the theme, the language, collapsing the sidebar, and switching to another project

Typing filters these together with the search results. **↑** and **↓** move, **Enter** opens, **Esc** closes.

The palette reads `GET /api/search?q=<text>&project=<project id>`, which answers for the signed-in person only.

## Permissions

| Permission | Here |
|---|---|
| view | Open boards, change a board's time range for yourself, save private views and pin them to your sidebar, search |
| operate | Create and duplicate boards, design boards with Claude, change and delete your own boards, share views with the project |
| configure | Change and delete anyone's board, pin a shared view to everyone's sidebar, change or delete anyone's shared view |

These actions are written to the audit log: `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `view.created`, `view.updated` and `view.deleted`.

## Example

The payments team wants one screen for the morning check and fewer clicks during an incident:

1. **A board.** An operator creates *Orders at a glance* from the ready-made board. They widen the resource health widget to **Full**, add a **Single value** for the worker backlog with **Warning at** 1,000 and **Critical at** 10,000, add a note with the runbook link, and save. The team bookmarks the board's link with `?range=24h`. Later, **Design with Claude** with *the ORDERS and EVENTS consumers and what slows them down* and **Add to the board** puts a row of backlog values and two rate charts under it.
2. **A view.** On **Insights**, they filter to critical findings of the order resources, save the page as *Orders critical*, share it with the project, and an admin pins it to everyone's sidebar.
3. **Search.** During the next incident, someone presses ⌘K, types `#118` and lands on the incident. Then `redis` finds the Redis resource, and on the incident list **Save this view** keeps the filters they need for the postmortem.

<!-- foot -->
← Previous: [Security](31-security.md) · [Documentation](README.md) · Next: [Status page and mobile on-call](33-status-page-oncall.md) →
<!-- /foot -->
