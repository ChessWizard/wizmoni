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
- **Set the state from live signals** (on by default). Turn it off for a component whose state you want to set only through incidents and maintenance.

The arrows reorder components, and the order is the order on the page.

### How a component's state is decided

wizmoni decides each component's state in this order:

1. **An incident on the page that touches the component.** A critical incident means **Major outage**, a warning **Partial outage**, and info **Degraded performance**, unless its **impact** says otherwise; an announcement changes nothing. With more than one, the worst wins. An incident touches a component when its resources include the component's resource (the resource itself, the resource a check or SLO belongs to, and the members of a cluster), or when the component was chosen for it in the status page settings.
2. **A public maintenance window that is running** and covers the component, or the whole project: **Maintenance**.
3. **Live signals**, when the component follows them:
   - A check that has failed **Alert after** times in a row is a **Major outage**; fewer failures are **Degraded performance**.
   - An SLO whose error budget is spent is a **Partial outage**; one with a burn-rate alert firing is **Degraded performance**.
   - A resource that is down is a **Major outage**, and a degraded one **Degraded performance**.
4. Otherwise the component is **Operational**. A check that has not run yet, a disabled source or a resource with no state yet counts as operational too.

The banner at the top shows the worst state of all components, together with public incidents that touch none of them: *All systems operational*, *Some systems are slower than usual*, *Some systems are partly unavailable*, *Major outage in progress* or *Scheduled maintenance in progress*. A group's header shows the worst state of its components.

### The daily bars

Each component has one bar per UTC day. A bar's colour is the worse of two things:

- **The day's uptime against a target.** For a check, the target is 99.9% of its `up` series. For an SLO, it is the SLO's own objective, measured as good events over all events that day. For a NATS server, an API or an endpoint, it is 99.9% of its up series. Other resource kinds have no up series, so their days count as operational unless an incident touched them.

  | Day's uptime | State |
  |---|---|
  | At or above the target | Operational |
  | Within 10 times the allowed downtime (99.0% for a 99.9% target) | Degraded performance |
  | Within 50 times (95.0% for a 99.9% target) | Partial outage |
  | Lower | Major outage |

- **The worst public incident that was open that day.**

A day without data is grey (*No data*). Hovering over a bar shows the date, the uptime and how many incidents touched that day. On phones the page shows the last 30 days. The figure next to each component is its average uptime over the days that have data.

### What visitors see, and what they never see

The page shows:

- the banner
- announcements
- active public incidents with their public updates
- maintenance in progress
- the components with their bars
- maintenance planned for the next 14 days
- past incidents
- a language switch (English or Turkish)

It refreshes every minute, and again when the tab comes back into view.

Only component names, their states and uptime, public incidents and public maintenance windows appear. A public incident shows:

- its **Public title**, or *Service disruption* when it has none
- its status: Investigating, Identified, Monitoring or Resolved, taken from its latest public update and otherwise from the incident's own state
- when it started and ended
- the components it touches
- the updates posted with **Show on the status page**

Incident ids are replaced with opaque ids. Internal titles, private updates, resource names, hosts, findings and people never appear.

To put an incident on the page, open it under **Incidents** and turn on **Status page** with a public title. Post updates with **Show on the status page** ticked. To announce maintenance, tick **Show on the status page** on the maintenance window ([Incidents](26-incidents.md)).

### Feed and JSON

| Address | What it returns |
|---|---|
| `/api/status/<address>/feed` | An Atom feed of public incidents and their updates for feed readers, in the reader's language |
| `/api/status/<address>` | The same data the page shows, as JSON, open to every origin (CORS), for your own website or tools |

On a [custom domain](#your-own-domain) the same data is at `/feed` and `/status.json`. The JSON leaves out the look (theme, layout, accent).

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

**Project settings → Status page** starts with **Incidents on the status page**, where operators run the page during an incident without opening each incident:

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

**Show automatic incidents** (in the history panel) lets incidents wizmoni opens by itself appear without anyone publishing them: **Critical only**, **Warning and critical**, **All automatic incidents**, or **Off** (the default). Such an incident appears only when it touches a component of the page. It shows without a title as the state and the component names (for example *Partial outage · Messaging API*) until someone gives it a public title, and it can be hidden from the list at any time; a hidden incident stays hidden even if its severity rises.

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

These actions need the operator role in the incident's project. They are the same actions as in the console and are written to the audit log the same way.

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
