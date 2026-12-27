<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/32-dashboards-views-search.md)
<!-- /nav -->

# Dashboards, saved views and search

Three ways to reach what you need faster. **Observe → Dashboards** builds boards of your own from metrics, findings, incidents, SLOs, checks, budgets and your own queries, which you can share and send as reports. A **saved view** remembers a page with its filters and tabs. **Search** (⌘K, or Ctrl K) finds anything in the projects you can open and runs common commands.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/dashboards-en-dark.gif"><img alt="Claude building a dashboard from one sentence, then a finished board with orders and system health" src="../assets/dashboards-en.gif"></picture>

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
| Query | The answer of a [Server Query Explorer](22-explorer.md) question on one resource, such as read-only SQL on PostgreSQL or ClickHouse, as a table, a number or a chart | Resource, question and its parameters, view, columns, refresh |
| Note | Your own text in Markdown, such as where to look first or a runbook link | Text |

Every widget can have a title; left empty, it is named after its source. Thresholds use the metric's own unit, as its chart shows it. A board holds up to 40 widgets.

**Add widget** first shows each kind with a sketch of how it looks. The editor then has the settings on the left and a **live preview** on the right: the widget as it will appear on the board, at its real width and height, with live data for the board's time range, so you see the result before adding it. Every setting has an info icon (ⓘ) that says what it does, in which unit, and when to pick which value.

The metric list is grouped by what each metric belongs to: the server, a stream, a consumer, a relation, a disk. Each metric shows its plain name and a line on what it measures, and the filter searches names, explanations and keys. Choosing metrics with different units for one chart shows a warning, because they share one axis.

Charts fill the whole widget. The value axis is rounded to readable steps, the area under each line is shaded, and pointing at a chart shows every series' value at that moment.

### Query widgets

A **Query** widget puts the answer of any [Server Query Explorer](22-explorer.md) question on the board, so a board can show your own data next to wizmoni's metrics: orders per hour from PostgreSQL, failed jobs from ClickHouse, the largest Redis keys.

- **Source.** Pick a resource and a question, then fill its parameters. For **Read-only SQL** on PostgreSQL and ClickHouse the editor suggests databases, tables and columns as you type, and **Run query** shows the answer before you add the widget. The explorer's limits apply here too: statements that read only, a time limit and a row limit. A question needs the same role as in the explorer; SQL needs **operate**.
- **Time range.** `{{from}}` and `{{to}}` in a parameter become the start and the end of the board's time range, in Unix seconds. For example `WHERE created_at >= to_timestamp({{from}}) AND created_at < to_timestamp({{to}})` on PostgreSQL, or `WHERE timestamp >= toDateTime({{from}}) AND timestamp < toDateTime({{to}})` on ClickHouse. A report for a chosen period fills them with that period.
- **View.** **Table**; **Number**, one column reduced to its first, last, sum, average, minimum, maximum or count, with a unit and thresholds; **Line**, **Bar** or **Pie**, from a label column, value columns and, if you like, a column that splits the values into series. A pie shows up to 8 slices and adds up the rest as *Other*.
- **Columns.** Drag a column or use the arrows to change the order, give it a clearer name, or untick it to hide it. **Show long values in full** wraps long values instead of cutting them. Clicking a row opens all of its values in full, as in the explorer.
- **Refresh.** **Only by hand**, every minute, every 5 or 15 minutes, or every hour. The answer is kept until the next refresh, so many people opening the board do not run the query again; **Run again now** skips the kept answer. Reading data that the explorer writes to the audit log is written here too, without a new entry on every refresh.

Designing a board with Claude can add query widgets as well.

#### Combining several sources

One query widget can read up to five sources at once — different databases, different kinds, even different resources: orders in PostgreSQL, events in ClickHouse, a counter in Redis, a stream on NATS. **Add a source** under the first one picks another resource and question; the first source is `a`, the next ones `b`, `c` and so on. Every source runs with your own rights and is written to the audit log as if you had run it alone, and each one keeps its answer until its refresh.

- **Match rows** relates the sources the way a join does in SQL. For each source pick the column above and the column of this source whose values tie a row to a row — `id` and `customer_id`, a region, a time. Its columns come in with its letter, such as `b.total`. **Only rows that match** keeps the rows found on both sides, **Keep every row above** keeps the rows above and leaves the source's columns empty where nothing matched, **Keep every row of both** also adds the source's rows that matched nothing. Values compare as values: the number 5 matches the text `"5"`, text ignores case unless you tick **Case-sensitive text**, and times can be rounded to the minute, 5 or 15 minutes, the hour or the day, so readings taken a few seconds apart meet. A third source can match the columns the second one brought (`b.sku`).
- **Looks related** appears after a run when a source has no matching columns yet: the column pairs whose names look alike and whose values overlap most, with the share of shared values. Clicking one sets it.
- **Several databases on one chart.** Match on their time columns with **Keep every row of both** and a rounding, then pick the series from every source on a **Line** or **Bar** view.
- **Stack rows** puts the sources' rows one under another, for example the same table from two regions. Columns with the same name line up — rename a source's columns under **Column names of this source** to line them up — and `_source` tells which source a row came from.
- **Calculated columns** are worked out on every row after the sources are combined: write column names in braces with `+ - * /` and parentheses, such as `{b.errors} / {requests} * 100`. An empty value or a division by zero leaves the cell empty; a formula can use a calculated column defined before it.
- **Limits.** A combined answer holds at most 5,000 rows; beyond that it is cut and marked as cut. A source that fails names itself in the error (*Source b: …*); the others are not shown until it is fixed.

When Claude designs a board, it can plan such a widget too, but only across PostgreSQL and ClickHouse resources whose tables it read, and keeps it only if every source answers.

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

It answers with a board: the widgets, their settings, sizes and order, the most telling numbers first. The proposal is drawn with live data in its real layout before anything changes, and the ⓘ on each widget says why Claude chose it. What the request needs but wizmoni does not measure is listed above the board instead of being made up. A suggestion that points at a resource, metric, SLO, check or budget this project does not have is left out and counted. Keys written in brace form or in another case, and resources, SLOs, checks and budgets named instead of given by id, are matched to what the project has before anything is left out. When nothing is left, the window lists every suggestion with the reason and the detail, such as the unknown metric keys or the error of a failing query, and the same list is saved with the call under **Insights → Analyses**.

- **Add to the board** keeps every widget and adds only what the request is missing.
- **Replace the board** swaps all widgets for the design.

Either way the board stays in edit mode: move, resize or remove what you like, then **Save**. Nothing is stored until you save. **Ask again** goes back to the request.

Claude runs with the engine, model and effort that **Settings → Assistant** sets for the analyses you start: the Anthropic API, Claude Code on the wizmoni server, or Claude on your own machine (see [The assistant](11-assistant.md)). The name, titles, reasons and summary come back in the panel's language. One design proposes up to 16 widgets, and a request is up to 1,000 characters. Every design is recorded under **Insights → Analyses** as *Dashboard design*, with the request, the model and the result.

### Time range and refresh

A board opens at its own default range: 15 minutes, 1, 6 or 24 hours, 7 or 30 days. Outside edit mode, the range picker changes the range for you only and keeps it in the address (`?range=24h`), so a link opens the same range. In edit mode, the range you pick becomes the board's default when you save.

**Custom** sets any start and end, up to 366 days: pick today, yesterday, this or last week, this or last month, or type the dates. Start and end are read in your browser's time zone, and a range that runs into the future stops at now. Metric, stat and query widgets show that window (a query reads it through `{{from}}` and `{{to}}`); findings, incidents, SLOs, checks, resources and budgets always show the present. The range stays in the address (`?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`), so a link opens the same period. A custom range is never saved as the board's default. A shared board offers it too when its viewers may change the time range. **Details** changes the board's name and description. Every widget refreshes every 30 seconds.

### Who can change a board

Anyone who can open the project sees its boards. Developers create boards and change or delete the boards they made. Admins change and delete any board.

A widget can only point at this project's resources, SLOs, checks and budgets. wizmoni checks this when a board is saved, and the widget data API reads only the project the board belongs to. When a widget's source is deleted, the widget says so instead of showing stale numbers.

### Sharing a board

**Share** gives the board a link of its own (`/d/<token>`) that shows the board read-only, without the console's menus.

| Access | Who opens the link |
|---|---|
| **Off** | Nobody; the link does not open |
| **Inside the company** | Anyone signed in to this console, even outside the project |
| **Company network** | Anyone, without signing in, from the addresses you list (up to 32 addresses or ranges such as `10.0.0.0/8`). Good for wall screens. Behind a reverse proxy, the proxy must send the visitor's address in `X-Real-IP` or `X-Forwarded-For` |
| **Public** | Anyone with the link. Search engines are asked not to index it |

- **Link expires** never, or in 1, 7, 30, 90 or 365 days.
- **Viewers can change the time range** is on and **Viewers can download reports (PDF, Excel, CSV)** is off until you change them.
- Query widgets on a shared board run with the rights of the person who created the share; if that account is disabled or leaves the project, they stop. Viewers see a plain message instead of a query's raw error.
- **Require a password** asks everyone who opens the link for a password of at least 8 characters, people signed in to the console too, after the access check above. Once entered, the board stays open in that browser for 12 hours. Changing the password, or turning it off and on again, closes every open session; **New link** keeps the password. After 10 wrong passwords from one address in 15 minutes, that address waits until the 15 minutes pass. The password is stored only as a hash.
- **New link** stops the old link at once.
- Viewers pick their own **language** and **color mode** (light, dark or the system's) at the top of the shared board, and on the password page. The choice is kept in their browser, as in the console.
- When viewers may change the time range, a shared link can carry a custom range the same way the console does: `/d/<token>?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`, read in the viewer's time zone, up to 366 days. Metric, stat and query widgets and the report downloads follow it. Without that permission the dates are ignored and the board shows its own range.
- **Custom domain**, for **Company network** and **Public**, serves the board at the root of a domain of its own. Set it up like a status page's domain (DNS, reverse proxy keeping the `Host` header, then **Check**); see [Your own domain](33-status-page-oncall.md#your-own-domain). On that domain only the board answers.

### Reports

**Reports** on the board opens a window with four tabs.

- **Export** downloads the board now as **PDF** (charts, tables and key values, ready to print), **Excel** (a summary sheet and one sheet per widget, with filters) or **CSV (ZIP)** (the raw data, one CSV file per widget). Excel and CSV carry up to 5,000 rows per table; the PDF shows the first 40 rows and 8 columns of each table.
- **Send to Slack** posts a summary to one of the project's Slack channels (see [Notifications](10-notifications.md)) with download links for the formats you pick and an optional note. The links work for 14 days.
- **Scheduled** sends the board on its own: every day, on weekdays, every week or every month, at a time and in a time zone you choose, to a Slack channel. A board holds up to 10 schedules. A schedule always covers a range up to the moment it runs, such as the last 24 hours or 7 days, and runs with the rights of the person who saved it last.
- **History** lists the reports newest first, 30 at a time (**Show more** brings older ones), with their period and whether they were sent. Their files can be downloaded for 14 days; the records are deleted after 90 days.

#### Report period

A report covers one of the board's ranges up to now, or the dates you choose with **Pick dates…**:

- **Today**, **Yesterday**, **This week**, **Last week**, **This month** and **Last month** fill the dates in one click. Weeks start on Monday.
- **End (included)** is part of the period: the end minute is included, and an end date without a time covers that whole day.
- The dates are read in the time zone shown under them, and daylight saving changes are taken into account.
- A period that ends in the future stops at now. A period can be up to 366 days long.

Each widget reads the period in its own way:

| Widget | In a report for a period |
|---|---|
| Metric chart, Single value | The values inside the period |
| Findings, Incidents | Those open at any time during the period, with when they were resolved; incidents also say how many started and how many were resolved in it |
| SLO | The attainment inside the period and the error budget left at its end |
| Synthetic check | Uptime, average and highest latency over the period |
| Budget | The month the period ends in |
| Resource health | The state now, marked as such |
| Query | `{{from}}` and `{{to}}` filled with the period; a query without them shows its answer at report time, marked as such |

Charts are drawn from at most about 240 points per series, read from the finest metric data still kept for the start of the period (raw values, one-minute or one-hour rollups), so a report for a whole year reads rollups instead of every raw value. A period older than the kept data shows no values.

The same period can be asked for in an address, for scripts:

```
/api/projects/<project>/dashboards/<dashboard>/export?format=pdf&startDate=2026-11-01&endDate=2026-11-30&tz=Europe/Istanbul
```

`format` is `pdf`, `xlsx` or `csv`. `startDate` and `endDate` take `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, and `tz` is the time zone they are read in. Without the dates, `range` (such as `24h` or `7d`) picks one of the board's ranges. A wrong period answers `400` with the reason. The file name carries the period, such as `orders-2026-11-01_2026-11-30.pdf`. A shared board's export takes the dates only when its viewers may change the time range.

## Saved views

A saved view is a project page with its filters, tabs and time range, exactly as it is now. Examples are **Insights** filtered to critical findings, the on-call tab of **Incidents**, or **Costs → Budgets**.

### Saving and opening

Open the page, set it up, then choose **Saved views** (the bookmark in the top bar) → **Save this view**, or press ⌘K and pick **Save this view**. Give it a name of up to 60 characters and choose:

| Option | Effect | Needs |
|---|---|---|
| **Share with everyone in this project** | Everyone who can open the project sees the view under **Shared with the project** | Developer |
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
- the color mode, the language, collapsing the sidebar, and switching to another project

Typing filters these together with the search results. **↑** and **↓** move, **Enter** opens, **Esc** closes.

The palette reads `GET /api/search?q=<text>&project=<project id>`, which answers for the signed-in person only.

## Permissions

| Permission | Here |
|---|---|
| view | Open boards, change a board's time range for yourself, export reports, save private views and pin them to your sidebar, search |
| operate | Create and duplicate boards, design boards with Claude, change and delete your own boards, send reports to Slack and schedule them, share views with the project |
| configure | Change and delete anyone's board, share boards, pin a shared view to everyone's sidebar, change or delete anyone's shared view |

These actions are written to the audit log: `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `dashboard.exported`, `dashboard.reportSent`, `dashboard.reportScheduled`, `dashboard.reportScheduleUpdated`, `dashboard.reportUnscheduled`, `dashboard.shared`, `dashboard.shareRotated`, `dashboard.unshared`, `view.created`, `view.updated` and `view.deleted`.

## Example

The payments team wants one screen for the morning check and fewer clicks during an incident:

1. **A board.** A developer creates *Orders at a glance* from the ready-made board. They widen the resource health widget to **Full**, add a **Single value** for the worker backlog with **Warning at** 1,000 and **Critical at** 10,000, add a note with the runbook link, and save. The team bookmarks the board's link with `?range=24h`. Later, **Design with Claude** with *the ORDERS and EVENTS consumers and what slows them down* and **Add to the board** puts a row of backlog values and two rate charts under it.
2. **A view.** On **Insights**, they filter to critical findings of the order resources, save the page as *Orders critical*, share it with the project, and an admin pins it to everyone's sidebar.
3. **Search.** During the next incident, someone presses ⌘K, types `#118` and lands on the incident. Then `redis` finds the Redis resource, and on the incident list **Save this view** keeps the filters they need for the postmortem.

<!-- foot -->
← Previous: [Security](31-security.md) · [Documentation](README.md) · Next: [Status page and mobile on-call](33-status-page-oncall.md) →
<!-- /foot -->
