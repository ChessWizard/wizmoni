<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/32-dashboards-views-search.md)
<!-- /nav -->

# Dashboards, saved views and search

Three ways to reach what you need faster. **Observe → Dashboards** builds boards of your own from metrics, health, incidents, deploys, security, costs and your own queries, by hand or by telling Claude what you want to see. You can share them and send them as reports. A **saved view** remembers a page with its filters and tabs. **Search** (⌘K, or Ctrl K) finds anything in the projects you can open and runs common commands.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/dashboards-en-dark.gif"><img alt="Claude building a dashboard from one sentence, then a finished board with orders and system health" src="../assets/dashboards-en.gif"></picture>

## Dashboards

A project's dashboards are listed under **Observe → Dashboards**. Each card shows the board's name and description, how many widgets it has and of which kinds, its default time range, who made it and when it last changed.

### Creating a board

**New dashboard** asks for a name, an optional description and where to **Start from**:

- **A ready-made board** holds resource health, open findings, active incidents, and a metric chart for each of up to four resources: the project's first resources by name, not counting cluster members. Each of them also gets a single value with thresholds where its kind has one: JetStream storage for NATS, memory for Redis and ClickHouse, connections for PostgreSQL, backlog for a worker and the error share for an API.
- **A blank board** opens in edit mode, so you add the widgets yourself.
- **Describe it to Claude** asks what you want to see, in your own words. Claude designs the board from your resources and their live metrics, and the board opens in edit mode so you check it before saving. The name is optional: left empty, Claude names the board, with a number behind it when that name is taken, and its summary becomes the description. See [Claude and your boards](#claude-and-your-boards).

Names are unique within a project. **Duplicate** copies a board, layout included, as your own board named *Name (copy)*, then *Name (copy 2)*, and so on.

### Widgets

**Add widget** shows every kind with a sketch of how it looks, in five groups:

| Group | Widget | What it shows |
|---|---|---|
| Measurements | Metric chart | Up to four series of one resource, as areas, lines, stacks or bars |
| | Single value | One series reduced to its last, average, lowest or highest value, coloured by your thresholds |
| | Gauge | The same value on a dial whose start and end you set, or that sizes itself |
| | Ranking | The resources of one kind compared by a metric, such as the busiest databases |
| | Heat map | When a metric is high: by weekday and hour, or day by day, over the last 7, 14, 28 or 90 days |
| Health and status | Resource health | How many resources are up, degraded and down, and each one's state |
| | Status history | A strip for each resource and check that shows when it was up, slow, partly down or down |
| | Synthetic check | The check's state, last run, uptime over 24 hours, latency and last error |
| | SLO | The attainment against the objective and how much of the error budget is left, with a warning while a burn-rate alert fires |
| | Findings | Open findings of the project or of one resource, most recent first |
| Incidents and changes | Incidents | Active incidents, or the latest ones, with the open and acknowledged counts |
| | On call | Who is on call in each schedule, until when, and who is next |
| | Deploys | The latest deploys of the project or of one resource, and what the check after each of them found |
| | Pipelines | Running and finished pipelines, with their success rate and median duration over 7 days |
| Security and costs | Security | Passed and failed checks, active attacks, blocked addresses, and the failed checks of each day |
| | Certificates and keys | What stops working within 30, 60 or 90 days, soonest first |
| | Costs | Spend over time by resource, service, region or another grouping, against the period before |
| | Budget | This month's spend against the budget, and the month-end forecast |
| Your own content | Query | The answer of a [Server Query Explorer](22-explorer.md) question, such as read-only SQL on PostgreSQL or ClickHouse, in one of eleven [views](#views) |
| | Note | Your own text in Markdown, such as where to look first or a runbook link |

The editor has the settings on the left and a **live preview** on the right: the widget as it will appear on the board, at its real width and height, with live data for the board's time range. A new widget starts with a source and a metric that suit it, so there is something to see at once. Every setting has an info icon (ⓘ) that says what it does, in which unit, and when to pick which value. A title is optional; left empty, the widget is named after its source. A board holds up to 40 widgets.

The metric list is grouped by what each metric belongs to: the server, a stream, a consumer, a relation, a disk. Each metric shows its plain name and a line on what it measures, and the filter searches names, explanations and keys.

#### Charts and numbers

- **Drawn as** decides how a metric chart looks: **Area** fills the space under each line, **Lines** keeps crossing series apart, **Stacked** adds them up and **Bars** suits counts per step of time. Choosing metrics with different units for one chart shows a warning, because they share one axis.
- **Compare with the time before** draws the same length of time before as dashed lines. On a single value it shows by how much the value changed.
- **Warning line at** and **Critical line at** draw a line across the chart. On single values and gauges the thresholds colour the number, and you say whether it is bad above or below them. Write them in the metric's own unit, as its chart shows it.
- **Table of values under the chart** lists the last, average, lowest and highest value of every series.
- Pointing at a chart shows every series' value at that moment.

#### Status history

A strip has one mark for each part of the board's time range: up, slow, answering with errors, partly down or down. wizmoni works it out from three things it already keeps: the readings, the recorded *does not answer* problems and the incidents they opened. Grey means that nothing was read in that time; it never counts as up. The share of time up stands beside the strip.

#### Lists

Findings, incidents, deploys, pipelines, and certificates and keys show 3 to 20 rows and say how many more there are. Two settings turn such a widget into a list people can work with: **Search box above the list**, and **Turn pages instead of a fixed number of rows**. With either of them the widget reads up to 100 entries. Resource health has a search box too, which helps when a project has many resources.

### Query widgets

A **Query** widget puts the answer of any [Server Query Explorer](22-explorer.md) question on the board, so a board can show your own data next to wizmoni's metrics: orders per hour from PostgreSQL, failed jobs from ClickHouse, the largest Redis keys.

- **Source.** Pick a resource and a question, then fill its parameters. For **Read-only SQL** on PostgreSQL and ClickHouse the editor suggests databases, tables and columns as you type, and **Run query** shows the answer before you add the widget. The explorer's limits apply here too: statements that read only, a time limit and a row limit. A question needs the same role as in the explorer; SQL needs **operate**.
- **Time range.** `{{from}}` and `{{to}}` in a parameter become the start and the end of the board's time range, in Unix seconds. For example `WHERE created_at >= to_timestamp({{from}}) AND created_at < to_timestamp({{to}})` on PostgreSQL, or `WHERE timestamp >= toDateTime({{from}}) AND timestamp < toDateTime({{to}})` on ClickHouse. A report for a chosen period fills them with that period.
- **Columns.** Drag a column or use the arrows to change the order, give it a clearer name, or untick it to hide it. **Show long values in full** wraps long values instead of cutting them. Clicking a row opens all of its values in full, as in the explorer. The names you give are used in legends, labels and reports as well.
- **Refresh.** **Only by hand**, every minute, every 5 or 15 minutes, or every hour. The answer is kept until the next refresh, so many people opening the board do not run the query again; **Run again now** skips the kept answer. Reading data that the explorer writes to the audit log is written here too, without a new entry on every refresh.

#### Views

**Show as** decides how the answer looks. wizmoni picks fitting columns once the query has run; you can change them.

| View | Shows | Needs |
|---|---|---|
| **Table** | The rows themselves, which people can [search, filter, sort and page through](#searching-filtering-and-paging-a-table) | Nothing special |
| **Number**, **Gauge** | One column reduced to its first, last, sum, average, smallest or largest value, or the number of rows, with a unit and thresholds | A numeric column |
| **Cards** | Up to 12 values side by side: one for each column, or one for each name in a column | Numeric columns |
| **Line**, **Area** | Values over time, split into up to 8 series if you like. Area shades them and puts the parts of a split on top of each other | A time column |
| **Bar** | Values by category | A column with the categories |
| **Ranking** | The 3 to 50 largest or smallest values, each with its bar | A column with the names |
| **Pie** | Shares of a whole, up to 8 slices; the rest becomes *Other* | A column with the names |
| **Funnel** | Steps such as visit, cart and order, up to 12, and how many went on from the step before | A row for each step, in order |
| **Heat map** | One value by two columns, such as weekday and hour, up to 60 × 30 cells | Two columns for the sides |

A date without a time, such as a day from `GROUP BY`, stays the same day for every reader, whatever their time zone.

#### Searching, filtering and paging a table

A table shows the rows as the query returns them, the first 200 of them. Under **Table tools** you decide what the people who open the board can do with it. Everything is off until you turn it on:

- **Search box** finds rows by any value the table shows.
- **Columns to filter by**, up to 8, puts a filter for each of them above the table. What it offers follows the column's values: a list to pick from when there are few different ones, a part of the text, a lowest and highest number, a start and an end for times and days, or yes and no.
- **Sort by clicking a header** goes up, then down, then back to the query's own order.
- **Split into pages** of 10, 25, 50 or 100 rows. All rows can then be reached, not only the first 200.
- **First order** and **The table opens with** set the order and the filters a table starts with, for example only the failed orders, newest first. People can still change them or show every row.

What someone searches, filters or sorts changes nothing for others and is gone when they close the page. The tools work on shared boards too. They only see the rows the query returned: when it stopped at its row limit, the table says so, and you can raise the limit or narrow the SQL.

#### Combining several sources

One query widget can read up to five sources at once: different databases, different kinds, even different resources, such as orders in PostgreSQL, events in ClickHouse, a counter in Redis and a stream on NATS. **Add a source** under the first one picks another resource and question; the first source is `a`, the next ones `b`, `c` and so on. Every source runs with your own rights and is written to the audit log as if you had run it alone, and each one keeps its answer until its refresh.

- **Match rows** relates the sources the way a join does in SQL. For each source pick the column above and the column of this source whose values tie a row to a row, such as `id` and `customer_id`, a region or a time. Its columns come in with its letter, such as `b.total`. **Only rows that match** keeps the rows found on both sides, **Keep every row above** keeps the rows above and leaves the source's columns empty where nothing matched, **Keep every row of both** also adds the source's rows that matched nothing. Values compare as values: the number 5 matches the text `"5"`, text ignores case unless you tick **Case-sensitive text**, and times can be rounded to the minute, 5 or 15 minutes, the hour or the day, so readings taken a few seconds apart meet. A third source can match the columns the second one brought (`b.sku`).
- **Looks related** appears after a run when a source has no matching columns yet: the column pairs whose names look alike and whose values overlap most, with the share of shared values. Clicking one sets it.
- **Several databases on one chart.** Match on their time columns with **Keep every row of both** and a rounding, then pick the series from every source on a **Line**, **Area** or **Bar** view.
- **Stack rows** puts the sources' rows one under another, for example the same table from two regions. Columns with the same name line up. Rename a source's columns under **Column names of this source** to line them up; `_source` tells which source a row came from.
- **Calculated columns** are worked out on every row after the sources are combined: write column names in braces with `+ - * /` and parentheses, such as `{b.errors} / {requests} * 100`. An empty value or a division by zero leaves the cell empty; a formula can use a calculated column defined before it.
- **Limits.** A combined answer holds at most 5,000 rows; beyond that it is cut and marked as cut. A source that fails names itself in the error (*Source b: …*); the others are not shown until it is fixed.

Claude can plan such a widget too, but only across PostgreSQL and ClickHouse resources whose tables it read, and keeps it only if every source answers.

### Arranging a board

The board is a grid of 12 columns. A widget is 2 to 12 columns wide and 1 to 8 rows of 140 pixels high. The editor offers the usual sizes at a click (**1/4**, **1/3**, **1/2**, **2/3** and **Full**; **Short**, **Medium**, **Tall** and **Extra tall**) and a slider for the ones between.

**Edit** turns on the layout tools:

- **Move** a widget by dragging its header. It goes where you hold it, also into a gap, and the widgets there make room. When you drag on, they go back to where they were, and only the ones in the way move. The page scrolls when you reach the top or bottom edge.
- **Resize** it by dragging its bottom right corner. The size snaps to the grid.
- **Esc** during a drag puts everything back.
- **With the keyboard**, focus the grip left of the title: the arrow keys move the widget and **Shift** + arrow keys resize it. A screen reader hears the new position.
- **Undo** and **Redo** (⌘Z and ⇧⌘Z, or Ctrl Z and Ctrl Y) take back up to 100 steps, whatever you did: moving, resizing, adding, removing, changed settings or a whole set of changes from Claude.
- The buttons right of the title edit, duplicate and remove the widget.

Gaps above a widget close, so a board never has empty rows. On screens up to 860 pixels wide, widgets stack in one column in the order they are read, and arrows in the header change that order.

**Save** stores the board for everyone who opens it. **Cancel** drops your changes. Leaving the page with unsaved changes asks first.

### Claude and your boards

You say what you want, and Claude works out what that means for the board: what to add, what to change, what to move and what to take away. There is nothing to choose beforehand.

- **Edit with Claude** stands on every board you may change, also outside edit mode. For example: *make the backlog chart as wide as the board, remove the note, show the API's error rate at the top right and put a search box on the orders table*.
- **Design with Claude**, on an empty board, and **Describe it to Claude**, when you create one, ask what the board is for. For example: *which NATS consumers fall behind, the API's error rate and latency, and whether the databases run out of connections*.

You can attach files, such as a picture of a board you like or a list of the numbers you need. The examples under the box fill it in for you.

#### What Claude proposes

Before anything changes, you see every single change:

- a small map of the board as it will be, with new and changed widgets marked;
- **To add**, with each widget drawn in live data;
- **To change**, with every setting before and after, such as *Width: 6 → 12* or *Critical at: — → 500*, and the new SQL or text where there is some;
- **To remove**;
- **The board itself**, when you asked for a new name, description or opening period.

Each change says why Claude makes it, and you can leave out any of them. **Apply changes** puts the rest on the board in one step, so one **Undo** takes all of it back. The board stays in edit mode, and nothing is stored until you **Save** it. **Ask again** goes back to the request.

Claude touches only what your request is about; everything else stays where it is. When nothing needs to change, it says so instead of inventing work. What the request needs but wizmoni does not measure is listed instead of being made up.

A proposal that points at a resource, metric, SLO, check, budget or schedule this project does not have, or at something your role does not cover, is left out, and you can open the reasons. A single setting that does not fit is skipped without losing the widget. SQL is tried before you see it, and a widget whose query fails is left out with its error.

#### What Claude reads

- the project's resources, with the metric keys each one records now and what each metric measures;
- the tables and columns of up to six PostgreSQL and ClickHouse resources, when you may run SQL;
- the project's SLOs, synthetic checks, cost budgets and on-call schedules;
- the live context the assistant uses: open findings, relations, capacity estimates, recent flows and backups;
- the widgets on the board, with their settings and places, and the files you attached.

Claude runs with the engine, model and effort that **Settings → Assistant** sets for the analyses you start: the Anthropic API, Claude Code on the wizmoni server, or Claude on your own machine (see [The assistant](11-assistant.md)). Titles, reasons and the summary come back in the panel's language. One request adds up to 16 widgets, and the text can be as long as Claude itself allows. Every request is kept under **Insights → Analyses** as *Dashboard design*, with its text, the model, the result and what was left out.

### Time range and refresh

A board opens at its own default range: 15 minutes, 1, 6 or 24 hours, 7 or 30 days. Outside edit mode, the range picker changes the range for you only and keeps it in the address (`?range=24h`), so a link opens the same range. In edit mode, the range you pick becomes the board's default when you save. Every widget refreshes every 30 seconds; a query follows its own refresh.

**Custom** sets any start and end, up to 366 days: pick today, yesterday, this or last week, this or last month, or type the dates. Start and end are read in your browser's time zone, and a range that runs into the future stops at now. The range stays in the address (`?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`), so a link opens the same period. A custom range is never saved as the board's default. A shared board offers it too when its viewers may change the time range.

What a chosen period does to each widget:

| Widgets | With a chosen period |
|---|---|
| Metric chart, single value, gauge, ranking, status history | The values of that period |
| Heat map | Its 7 to 90 days up to the end of the period |
| Findings, incidents | Those open at any time during the period |
| Deploys, pipelines | Those of the period, without the 7-day figures |
| Synthetic check, SLO | Uptime and attainment of the period |
| Costs | The period instead of the one set in the widget |
| Budget | The month the period ends in |
| Security | The counts of today; the chart covers the period |
| Query | `{{from}}` and `{{to}}` filled with the period |
| Resource health, on call, certificates and keys | Always the present |

**Details** changes the board's name and description.

### Who can change a board

Anyone who can open the project sees its boards. Developers create boards and change or delete the boards they made. Admins change and delete any board. Writing and changing queries is a permission of its own, **Query widgets**: without it, someone can still arrange and save a board, but its queries stay as they are.

Some widgets show what their own part of the console shows, and need the same permission: **On call**, **Deploys**, **Pipelines**, **Security**, **Certificates and keys** and **Costs**. Whoever does not have it sees a line that says so, and the data never reaches their browser.

A widget can only point at this project's resources, SLOs, checks, budgets and schedules. wizmoni checks this when a board is saved, and the widget data API reads only the project the board belongs to. When a widget's source is deleted, the widget says so instead of showing stale numbers.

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
- Query, on-call, deploy, pipeline, security, certificate and cost widgets on a shared board read with the rights of the person who created the share. If that account is disabled, leaves the project or loses the permission, they stop. Viewers see a plain message instead of a query's raw error.
- Think of what these widgets name: an on-call widget shows the names of people, a deploy its author. Links into your repositories and pipelines are left out of shared boards.
- **Require a password** asks everyone who opens the link for a password of at least 8 characters, people signed in to the console too, after the access check above. Once entered, the board stays open in that browser for 12 hours. Changing the password, or turning it off and on again, closes every open session; **New link** keeps the password. After 10 wrong passwords from one address in 15 minutes, that address waits until the 15 minutes pass. The password is stored only as a hash.
- **New link** stops the old link at once.
- Viewers pick their own **language** and **color mode** (light, dark or the system's) at the top of the shared board, and on the password page. The choice is kept in their browser, as in the console.
- When viewers may change the time range, a shared link can carry a custom range the same way the console does: `/d/<token>?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`, read in the viewer's time zone, up to 366 days. The widgets and the report downloads follow it. Without that permission the dates are ignored and the board shows its own range.
- **Custom domain**, for **Company network** and **Public**, serves the board at the root of a domain of its own. Set it up like a status page's domain (DNS, reverse proxy keeping the `Host` header, then **Check**); see [Your own domain](33-status-page-oncall.md#your-own-domain). On that domain only the board answers.

### Reports

**Reports** on the board opens a window with four tabs.

- **Export** downloads the board now as **PDF** (charts, tables and key values, ready to print), **Excel** (a summary sheet and one sheet per widget, with filters) or **CSV (ZIP)** (the raw data, one CSV file per widget). Excel and CSV carry up to 5,000 rows per table; the PDF shows the first 40 rows and 8 columns of each table.
- **Send to Slack** posts a summary to one of the project's Slack channels (see [Notifications](10-notifications.md)) with download links for the formats you pick and an optional note. The links work for 14 days.
- **Scheduled** sends the board on its own: every day, on weekdays, every week or every month, at a time and in a time zone you choose, to a Slack channel. A board holds up to 10 schedules. A schedule always covers a range up to the moment it runs, such as the last 24 hours or 7 days, and runs with the rights of the person who saved it last.
- **History** lists the reports newest first, 30 at a time (**Show more** brings older ones), with their period and whether they were sent. Their files can be downloaded for 14 days; the records are deleted after 90 days.

A report draws a widget the way the board does: the same chart style, thresholds and comparison, funnels and heat maps included. A table with filters or an order it opens with is reported in that state and says so.

#### Report period

A report covers one of the board's ranges up to now, or the dates you choose with **Pick dates…**:

- **Today**, **Yesterday**, **This week**, **Last week**, **This month** and **Last month** fill the dates in one click. Weeks start on Monday.
- **End (included)** is part of the period: the end minute is included, and an end date without a time covers that whole day.
- The dates are read in the time zone shown under them, and daylight saving changes are taken into account.
- A period that ends in the future stops at now. A period can be up to 366 days long.

Each widget reads the period as in [the table above](#time-range-and-refresh). The report adds what a page on paper needs: findings and incidents carry when they were resolved, a synthetic check its average and highest latency, status history the number of interruptions and the last one, and everything that shows the present is marked as such. A query without `{{from}}` or `{{to}}` shows its answer at report time and says so.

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
| operate | Create and duplicate boards, write query widgets, build and change boards with Claude, change and delete your own boards, send reports to Slack and schedule them, share views with the project |
| configure | Change and delete anyone's board, share boards, pin a shared view to everyone's sidebar, change or delete anyone's shared view |

These actions are written to the audit log: `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `dashboard.exported`, `dashboard.reportSent`, `dashboard.reportScheduled`, `dashboard.reportScheduleUpdated`, `dashboard.reportUnscheduled`, `dashboard.shared`, `dashboard.shareRotated`, `dashboard.unshared`, `view.created`, `view.updated` and `view.deleted`.

## Example

The payments team wants one screen for the morning check and fewer clicks during an incident:

1. **A board.** A developer creates *Orders at a glance* from the ready-made board. They widen the resource health widget to **Full**, add a **Single value** for the worker backlog with **Warning at** 1,000 and **Critical at** 10,000, add a note with the runbook link, and save. The team bookmarks the board's link with `?range=24h`. A week later, **Edit with Claude** gets *add the ORDERS and EVENTS consumers and what slows them down, and put the backlog value first*. Claude proposes a row of backlog values, two rate charts and the new place of the backlog value. They leave out one chart, apply the rest and save.
2. **A view.** On **Insights**, they filter to critical findings of the order resources, save the page as *Orders critical*, share it with the project, and an admin pins it to everyone's sidebar.
3. **Search.** During the next incident, someone presses ⌘K, types `#118` and lands on the incident. Then `redis` finds the Redis resource, and on the incident list **Save this view** keeps the filters they need for the postmortem.

<!-- foot -->
← Previous: [Security](31-security.md) · [Documentation](README.md) · Next: [Status page and mobile on-call](33-status-page-oncall.md) →
<!-- /foot -->
