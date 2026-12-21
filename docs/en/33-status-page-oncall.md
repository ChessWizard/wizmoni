<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/33-status-page-oncall.md)
<!-- /nav -->

# Status page and mobile on-call

A public status page tells customers how your services are doing, without signing in. It is built from the checks, SLOs and resources wizmoni already watches and from the incidents you mark as public. The on-call view at `/oncall` is the console's phone screen: incidents, alerts, silences and shifts, with acknowledge, resolve and silence one tap away. It installs as an app.

## The public status page

Each project can publish one status page at `/status/<address>`. Anyone with the link can open it. Under a base path it is `/wizmoni/status/<address>`.

### Setting it up

Open **Project settings → Status page** (admins only):

| Field | What it does |
|---|---|
| **Publish the status page** | Turns the page on. Off, the address answers *not found*. |
| **Address** | The `<address>` in the link: lowercase letters, digits and dashes, 3 to 48 characters, unique in the console. It is filled in from the project's address the first time. |
| **Page title**, **Description** | The page's heading and the line under it; the title is also the browser tab's title |
| **Uptime bars** | 30, 60 or 90 days of daily bars |
| **Past incidents** | Resolved incidents of the last 7, 14, 30, 60 or 90 days |
| **Ask search engines not to index the page** | On by default. It adds `noindex` to the page, its JSON and its feed. |
| **Show automatic incidents** | Off by default. See [Incidents and announcements on the page](#incidents-and-announcements-on-the-page). |
| **Custom domain**, **Look and theme** | See [Your own domain](#your-own-domain) and [Look and theme](#look-and-theme) |

**Public address** shows the full link with a copy button. With `WIZMONI_URL` set, the link carries your domain. Without it, the link is relative to where the console runs.

### Components

A page shows up to 30 components, and publishing needs at least one. Each component has:

- **Public name**, and an optional short description that visitors see.
- **Group**, such as *API* or *Website*, to show the page in sections. When some components have a group, the others appear under *Other*.
- **Follows**: a synthetic check, an SLO or a resource of this project. Sources of other projects are refused.
- **Also watch**: up to three more checks, SLOs or resources. The component shows the worst of all its sources, and its bars come from the first source that can measure availability.
- **Set the state from live signals** (on by default). Turn it off for a component whose state you want to set only through incidents and maintenance.
- **Signal settings**, under the live signals switch: the grace period, the recovery wait, what each kind of signal shows on the page, and the thresholds described in [Live signals](#live-signals).

The arrows reorder components, and the order is the order on the page.

### How a component's state is decided

wizmoni decides each component's state in this order:

1. **An incident on the page that touches the component.** A critical incident means **Major outage**, a warning **Partial outage**, and info **Degraded performance**, unless its **impact** says otherwise; an announcement changes nothing. With more than one, the worst wins. An incident touches a component when its resources include one of the component's resources (the resource itself, the resource a check or SLO belongs to, and the members of a cluster), or when the component was chosen for it in the status page settings.
2. **A public maintenance window that is running** and covers the component, or the whole project: **Maintenance**.
3. **Live signals**, when the component follows them and a signal has lasted longer than the grace period. See [Live signals](#live-signals).
4. Otherwise the component is **Operational**.

The banner at the top shows the worst state of all components, together with public incidents that touch none of them:

| Banner | When |
|---|---|
| *All systems operational* | Every component is operational |
| *Some systems are slower than usual* | Every degraded component is degraded because it is slow |
| *Some requests are failing more often than usual* | Every degraded component is degraded because of errors |
| *Some systems are not at full performance* | Components are degraded for mixed reasons or because of an incident |
| *Some systems are partly unavailable* | The worst state is a partial outage |
| *Major outage in progress* | The worst state is a major outage |
| *Scheduled maintenance in progress* | The worst state is maintenance |

Under the banner, *Affected* names the components that are not operational. A group's header shows the worst state of its components.

### Live signals

For every minute of the last three hours, wizmoni reads each source of a component as one of: no problem, **slower than usual**, **errors**, **down**, an **internal warning**, or no recent data.

| Source | Slower than usual | Errors | Down | Internal warning |
|---|---|---|---|---|
| Synthetic check | — | — | It failed at least **Alert after** times in a row, or the component's own **Failures in a row before down** | — |
| SLO that measures latency | The last 5 and the last 30 minutes are both below the objective | — | — | — |
| SLO that measures errors | — | A burn-rate pair agrees: the 1-hour and the 5-minute burn are both above the fast threshold, or the 6-hour and the 30-minute burn are both above the slow threshold | Fewer than 50% of events succeeded over the last 5 minutes | — |
| Endpoint | Every probe of a minute was slower than its slow limit | — | Its probe fails on the endpoint's side | — |
| API | — | Its error share is above its limit with at least 10 requests per minute | Its health check fails on the API's side and no request succeeds | Its health check fails while requests succeed, or answers with an error status |
| NATS server | — | It reports itself unhealthy | — | — |
| Worker | — | — | No instances run while it has work to consume | — |
| Cluster | — | — | It lost its quorum | A member is degraded |
| Any resource | — | — | Its readings fail on its own side (it refuses or fails them) while wizmoni can still read its other resources | A warning such as high CPU, memory or replication lag |

A check with fewer failures in a row than its threshold is not a signal.

When wizmoni cannot read a resource, its state is unknown, not down: the resource's status is *unknown*, or a finding says wizmoni cannot tell, such as *wizmoni cannot read the API's platform*, *wizmoni cannot check the endpoint* or *Health check failing*. That time reads as no data. It never changes the page, and it does not count in availability. A resource's latest status also has the last word over its recent minutes, so a failure that wizmoni stops attributing to the resource stops counting at once.

wizmoni detects what an SLO measures from its indicator. Trace latency, or a latency or duration metric that must stay below a limit, measures latency; everything else measures errors. **What the SLO measures** in the signal settings overrides the detection. The burn thresholds are the SLO's own alert thresholds unless the component sets its own. The SLO's alerts still notify the team at once, but they no longer change the page by themselves, and neither does a spent error budget.

Three settings turn signals into a public state:

- **Grace period** (default 10 minutes): a signal must last this long without a break before the page shows it. A single bad minute or a short spike stays off the page.
- **Recovery wait** (default 10 minutes): after the signal clears, the page waits this long before it shows the component as working again. A signal that comes back within the wait keeps its original start time.
- **What the public page shows**: the state each kind of signal maps to. By default, slower than usual and errors show **Degraded performance**, down shows **Major outage**, and internal warnings are not shown. No recent data counts as no problem.

When a component watches several sources, each minute takes the source whose signal maps to the worst state.

### Why a component shows what it shows

**Live state and preview**, below the components, evaluates the components as they are on screen, unsaved changes included, and refreshes every minute. For each component it shows:

- the state on the page, and the reason in the words visitors see
- why: the public incident or maintenance that sets it, or the signal that lasted past the grace period, and since when
- what comes next: a signal still within the grace period and when it would show, or a recovery and when the page returns to normal
- each source with its current reading, whether that reading is shown publicly, and its numbers against their thresholds: SLI and burn rates for an SLO, failures in a row for a check, latency, error share, collection time or the collection error for a resource
- where availability comes from, or why it is not measured and how to measure it

**Show the page** displays the public page with live data, as visitors would see it after saving. In the component list, each component also shows its live state next to its name. None of this appears on the public page.

### The daily bars

Each component has one bar per UTC day, and the figure next to it uses the same data. Availability comes from the first source of the component that can measure it:

| Source | What a day counts |
|---|---|
| Synthetic check | Its runs: the share that succeeded |
| SLO | Its good and its total events. Closed days are kept, so the bars keep their history after the SLO's own window moves on. |
| Endpoint, NATS server, cluster | Their up or quorum readings |
| API | The share of its requests that succeeded without a server error. Hours in which wizmoni could not read the request metrics are not measured, and the health check is not used while the API reports request metrics. An API that reports no request metrics at all is measured by its health check; with neither it is not measured. |
| Worker, Redis, PostgreSQL, ClickHouse | Not measured |

Every hour counts for the time it was measured: the number of readings or check runs times the interval between them, at most the whole hour. An hour with a single reading, such as the first one after wizmoni starts, weighs a few seconds, not a whole hour. Time in which wizmoni could not read the resource is not measured (see [Live signals](#live-signals)). A day needs at least an hour of measurements to count; a day with less shows as *No data*.

A bar's colour is the worse of two things:

- **The day's availability against a target.** For an SLO the target is its objective; otherwise it is 99.9%.

  | Day's availability | State |
  |---|---|
  | At or above the target | Operational |
  | Within 10 times the allowed downtime (99.0% for a 99.9% target) | Degraded performance |
  | Within 50 times (95.0% for a 99.9% target) | Partial outage |
  | Lower | Major outage |

- **The worst public incident that was open that day.**

The figure next to each component is the share of measured time that was up over the whole period, or of all events for an SLO. The bars and the figure therefore always agree. When only some days have data, the figure says over how many days, for example *99.998% uptime over 15 days*.

A day with no data is grey (*No data*). A day on which only some hours were measured is marked partial, and so is today. Hovering over a bar shows the UTC date, the availability, how much of the day was measured, and how many incidents touched it. A component without a measurable source shows hatched bars and *Not measured* instead of green bars; only days with incidents are coloured. The legend under the components explains each state in plain words. On phones the page shows the last 30 days.

### What visitors see, and what they never see

The page shows:

- the banner, and the components it affects
- announcements
- active public incidents with their public updates
- maintenance in progress
- the components with their bars, and a short line under each component that is not operational: *Responses are slower than usual*, *Some requests are failing*, *Not responding*, *Under scheduled maintenance*, *Affected by an ongoing incident*, or, when internal warnings are shown, *Affected by an internal problem the team is working on*, with how long it has lasted
- a legend that says what each state means for users
- maintenance planned for the next 14 days
- past incidents
- a language switch (English or Turkish)

It refreshes every minute, and again when the tab comes back into view.

Only component names, their states and reasons, uptime, public incidents and public maintenance windows appear. A public incident shows:

- its **Public title**, or *Service disruption* when it has none
- its status: Investigating, Identified, Monitoring or Resolved, taken from its latest public update and otherwise from the incident's own state
- when it started and ended
- the components it touches
- the updates posted with **Show on the status page**

Incident ids are replaced with opaque ids. Internal titles, private updates, resource names, hosts, findings, signal details, thresholds and people never appear.

To put an incident on the page, open it under **Incidents** and turn on **Status page** with a public title. Post updates with **Show on the status page** ticked. To announce maintenance, tick **Show on the status page** on the maintenance window ([Incidents](26-incidents.md)).

### Feed and JSON

| Address | What it returns |
|---|---|
| `/api/status/<address>/feed` | An Atom feed of public incidents and their updates for feed readers, in the reader's language |
| `/api/status/<address>` | The same data the page shows, as JSON, open to every origin (CORS), for your own website or tools |

On a [custom domain](#your-own-domain) the same data is at `/feed` and `/status.json`. The JSON leaves out the look (theme, layout, accent). Next to the states it carries `reason` for the banner (`slow`, `errors` or null) and, for each component, `reason` (`slow`, `errors`, `down`, `internal`, `incident`, `maintenance` or null), `since`, `measured` and `measuredDays`; each bar carries `coverage` and `partial`.

Each console process builds a page at most every 30 seconds, whatever the number of visitors, and saving the settings updates it at once. The JSON may be cached for 30 seconds and the feed for 60. Links in the feed use `WIZMONI_URL` when it is set.

### Look and theme

The **Look and theme** panel decides how the public page looks. Admins choose it while setting the page up; visitors cannot change it. A live preview under the choices redraws as you pick, using your components with sample history, a sample incident and a sample announcement. The live page changes only when you save, and you can come back and change the look at any time.

| Theme | Looks like |
|---|---|
| **Classic** | Light, clean and familiar; the default |
| **Midnight** | Deep dark blue |
| **Minimal** | White, borderless and quiet, with thin bars |
| **Corporate** | A coloured header band and sharp corners |
| **High contrast** | Black and white with thick borders; the easiest to read |
| **Terminal** | Monospace, green on black |

| Layout | Shows |
|---|---|
| **Standard** | One row per component with its full uptime history |
| **Compact list** | Only name, uptime and state; good for many components |
| **Cards** | A card per component with its last 30 days |

**Accent colour** (`#rrggbb`, optional) colours links, the announcement badge and highlights, and the header band of *Corporate*. Status colours stay green, yellow, orange and red in every theme so that visitors read them the same way. Empty, the theme's own accent is used.

### Your own domain

A status page can also live on its own address, such as `status.example.com`, so it does not have to be published under the console's domain. The console address keeps working as well.

1. Enter the host name under **Custom domain** (no `https://`, no path) and save. A domain can belong to one page only, and the console's own host (`WIZMONI_URL`) is refused.
2. **DNS.** Point the name at the server or load balancer in front of wizmoni: a `CNAME` to its host, or an `A`/`AAAA` record.
3. **Reverse proxy and TLS.** Serve the name with a certificate and forward it to wizmoni, keeping the `Host` header (or setting `X-Forwarded-Host`). wizmoni recognises the domain from that header. With Caddy, which gets the certificate by itself:

   ```caddy
   status.example.com {
   	reverse_proxy wizmoni:3200
   }
   ```

   With a base path such as `/wizmoni`, forward `/wizmoni/*` as it is and put the base path in front of everything else:

   ```caddy
   status.example.com {
   	handle /wizmoni/* {
   		reverse_proxy wizmoni:3200
   	}
   	handle {
   		rewrite * /wizmoni{uri}
   		reverse_proxy wizmoni:3200
   	}
   }
   ```

   With nginx, `proxy_set_header Host $host;` keeps the header.
4. Press **Check**. wizmoni resolves the name and fetches `https://<domain>/.well-known/wizmoni-status` through it; the answer must be this page's verification token. The result says what is missing: the DNS record, the certificate (it answers on plain HTTP only), the forwarding (another site answers), or that the host cannot be reached.

On its domain the page answers at `/`, the feed at `/feed` and the JSON at `/status.json`. Every other path answers *not found*, so the domain never shows the console's screens or sign-in. The feed's links and the page's canonical address use the domain. Domain changes reach every console process within 30 seconds.

### Incidents and announcements on the page

**Project settings → Status page** starts with **Incidents on the status page**, where developers run the page during an incident without opening each incident:

- **Report incident** opens a form: a public title, the **impact**, the affected components, a first message and its status (Investigating, Identified or Monitoring). It declares an incident in the console with that title, puts it on the page at once and posts the message as its first public update. **Also page the on-call** starts the project's default escalation policy; left off, nobody is paged, but the incident is still announced on the project's notification channels.
- **Impact** sets the colour the incident gives its components, whatever its severity:

  | Impact | Effect on the page |
  |---|---|
  | **Announcement (no impact)** | Listed under **Announcements**; colours, bars and uptime stay as they are. For releases, planned changes or product news. Nobody is paged. |
  | **Degraded performance** | Yellow |
  | **Partial outage** | Orange |
  | **Major outage** | Red |
  | **From severity** | Critical red, warning orange, info yellow (only when editing an existing incident) |

- Every open incident of the project is listed with its severity, whether it is automatic or manual, and whether it is on the page: **On the page**, **On the page (automatic)**, **Hidden** or **Not on the page**.
- **Page display** shows or hides the incident, and sets its public title, impact and extra components. Components whose resources the incident touches are always included; ticking more shows the incident on them too.
- **Post update** publishes a message with an optional new status.
- **Resolve** closes the incident with an optional closing note. The note becomes the final public update with the status *Resolved*, and the incident is resolved for the whole team, as if resolved from its own page.
- Incidents resolved within the **Past incidents** period are listed below and can still be hidden or retitled.

**Show automatic incidents** (in the history panel) lets incidents wizmoni opens by itself appear without anyone publishing them: **Critical only**, **Warning and critical**, **All automatic incidents**, or **Off** (the default). Such an incident appears only where its findings sit on a component's own resources, and a component takes its colour from those findings rather than from the incident as a whole: availability findings by their severity (critical is a major outage, warning a partial one), performance findings such as slow answers as degraded at most. Capacity forecasts, client errors (4xx) and other internal findings never colour the page, so a forecast on a worker or a monitor calling without a key cannot turn the API component red. When someone sets the incident's impact or components, or publishes it, the page shows that choice instead. It shows without a title as the state and the component names (for example *Partial outage · Messaging API*) until someone gives it a public title, and it can be hidden from the list at any time; a hidden incident stays hidden even if its severity rises.

## The mobile on-call view

`/oncall` is a screen for phones. You can open it in three ways:

- from the user menu → **On-call view**
- from ⌘K → **On-call view (mobile)**
- by typing the address

Without a session it goes to the sign-in page and comes back after sign-in.

### What it shows

The header says whether you are on call: *You are on call for Primary until 18:00*, or *You are not on call right now · next shift in …* with the time left. **All** and **Mine** switch the scope. **Mine** keeps the incidents you own and everything from the projects where you are on call right now.

| Tab | Content |
|---|---|
| **Incidents** | Open, acknowledged and monitoring incidents of every project you can open: open first, then by severity |
| **Alerts** | Open and acknowledged critical and warning findings |
| **Silences** | Silences running now, with what they cover and when they end |
| **Shifts** | Who is on call now in each schedule, and your next shift in the next 14 days |

Each tab's badge counts what it holds; on **Alerts**, silenced alerts are not counted.

The screen refreshes every 20 seconds and whenever you come back to it. Without a connection it keeps the last data and says so.

### Acting from the phone

These actions need the developer role in the incident's project. They are the same actions as in the console and are written to the audit log the same way.

- **Incident:**
  - **Acknowledge**.
  - **Resolve**, with an optional note on what fixed it.
  - **Silence** for 30 minutes, 1, 2, 4, 8 or 24 hours, with an optional reason. Notifications stop until the silence ends, and the incident stays open.
  - **Open** the incident in the console.
- **Alert:** **Acknowledge**, **Silence**, or **Open** it under Insights.
- **Silence:** **End now** (it asks first; notifications start again at once).

### Installing it as an app

The console serves a web app manifest, so phones can install the on-call view:

| Device | How |
|---|---|
| iPhone and iPad | Open `/oncall` in Safari → **Share** → **Add to Home Screen** |
| Android | Open `/oncall` in Chrome → menu → **Install app** or **Add to Home screen** |
| Desktop Chrome or Edge | The install icon at the right of the address bar |

The app needs HTTPS, except on `localhost`. It opens at `/oncall` in its own window. On Android and desktop, the app's shortcut menu offers **On call** and **Console**. Its name and description follow the console's branding.

A small service worker keeps one offline page and the icons. When the network is gone, opening the app shows that page with a **Try again** button. API answers and incident data are never cached on the phone: the on-call data is sent with `Cache-Control: no-store`.

## Signing in and coming back

When you open a console page without a session (a link in a message, a bookmark, the on-call app), wizmoni asks you to sign in and then sends you back to that page with its filters and tabs, for example `/login?next=/p/payments/incidents/12`. This works with a password and with single sign-on; single sign-on keeps the page in its signed sign-in cookie for the ten minutes a sign-in may take. wizmoni follows `next` only when it is a path inside the console. It must:

- start with a single `/`
- contain no backslash and no control character
- not point at `/login` or `/api`
- be at most 300 characters long

Anything else lands on the home page. A link such as `/login?next=https://evil.example` therefore cannot send people elsewhere after they sign in. If single sign-on fails, the sign-in page says why, and signing in from there opens the home page.

## Permissions

| Permission | Here |
|---|---|
| none | Opening a published status page, its JSON and its feed |
| view | The on-call view of every project you can open |
| operate | Acknowledging, resolving and silencing incidents and alerts, and ending silences, from the on-call view |
| operate | Reporting, showing, hiding, updating and resolving incidents from **Incidents on the status page** |
| configure | The status page settings, its look and its domain, and the domain check |

Saving the status page writes `statusPage.saved` to the audit log; reporting and resolving from the status page write `statusPage.incidentReported` and `statusPage.incidentResolved`, and the incident's timeline records every change of its page display. Actions in the on-call view write the same events as in the console.

## Example

The messaging team publishes a status page for its customers and carries the on-call view on their phones:

1. **The page.** An admin opens **Project settings → Status page** and names the page *Acme Messaging status* at the address `acme`. They add *Messaging API* (following the API's synthetic check) and *Webhooks* (following the webhook SLO), both in the group *API*, and publish the page. With `WIZMONI_URL=https://ops.example.com`, the page is at `https://ops.example.com/status/acme`, and the website's footer links to it.
2. **An incident.** At night, the API check fails three times in a row, and *Messaging API* turns red on the page by itself. The on-call engineer's phone shows the incident. They tap **Acknowledge**, then **Silence** for 1 hour with the reason *failover running*.
3. **Telling customers.** From the console, they turn on **Status page** for the incident with the public title *Delayed message delivery* and post *We are failing over to the standby region* with **Show on the status page**. A declared incident takes precedence over live signals, so *Messaging API* now shows **Partial outage**: the impact the team declared for this warning incident. Customers who follow the Atom feed get the update in their feed reader.
4. **Closing.** After recovery they tap **Resolve** with the note *failover complete*. The incident moves to **Past incidents**, and that day's bar keeps its colour.

<!-- foot -->
← Previous: [Dashboards, saved views and search](32-dashboards-views-search.md) · [Documentation](README.md) · Next: [Delivery: GitHub, pipelines, pull requests and deploys](34-delivery.md) →
<!-- /foot -->
