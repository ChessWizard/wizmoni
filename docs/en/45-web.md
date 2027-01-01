<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/45-web.md)
<!-- /nav -->

# Watching web servers and web apps

Two kinds of resources cover what visitors meet first. A **Web server / proxy** is the server in front: nginx, NGINX Plus, Traefik, Caddy, HAProxy, Envoy, Apache or another one. A **Web app** is the site itself, built with Next.js, React, Vue, Nuxt, Angular, Svelte, Astro, Remix, Gatsby or plain files.

## Web server / proxy

### Where the numbers come from

wizmoni can read three sources. One is enough to start, and the screen says which one a number comes from.

| Source | Gives | Needs |
|---|---|---|
| **Status address** | Requests, connections, the servers behind it, certificates it holds | An address that wizmoni can reach |
| **Access log** | Requests by status code, error share, response times, visitors | The Docker engine, Kubernetes cluster, ECS service or Container App the server runs on, chosen under **Runs on**. Lines reach the log of Azure about five minutes late, so its numbers are that old; the page says so |
| **Sites it serves** | Whether each address opens, how fast, and how long its certificate lasts | Nothing; wizmoni opens the address like a visitor |

What no source gives stays empty instead of zero. The status page of nginx, for example, knows neither status codes nor response times. They appear once the access log can be read.

### Status address

| Server | What to enter |
|---|---|
| nginx | The address of `stub_status` |
| NGINX Plus | The address of its API, usually ending in `/api`. It also gives zones, upstreams and caches |
| Traefik | The address of its Prometheus metrics. If its API is open on the same address, routers and services are read too |
| Caddy | Its admin API, normally port 2019. Turn on `metrics` in the Caddyfile for request numbers |
| HAProxy | Its statistics page |
| Envoy | Its admin address |
| Apache | The `server-status` page of `mod_status`; `ExtendedStatus On` gives request numbers |
| Another server | An address with Prometheus metrics, if it has one |

None of these addresses belongs on the internet. Open them only for wizmoni, for example in nginx:

```nginx
server {
  listen 8080;
  allow 10.0.0.5;
  deny all;
  location = /stub_status { stub_status; }
}
```

If the address needs a password, a token, a header or its own certificate, enter it under **Access to the status address**.

### Access log

wizmoni reads the lines the container has printed since the last reading. Lines are counted, never stored. It understands the usual `combined` format, JSON logs, and the formats of Traefik, Caddy, HAProxy and Envoy. When there are more lines than one reading takes, the screen says that it counted part of them.

nginx does not write response times by itself. Add them at the end of the line:

```nginx
log_format timed '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent '
                 '"$http_referer" "$http_user_agent" rt=$request_time';
access_log /dev/stdout timed;
```

The same lines show attacks: tried exploits, scanners, bots and floods appear under **Security** ([Security](31-security.md#attacks)).

### The screen

| Part | What it shows |
|---|---|
| Requests, error rate, latency, open connections | The four headline numbers with their recent course |
| Sites | Every address you entered: open or not, response time, days left on its certificate |
| Answers by status code | How many requests ended in 2xx, 3xx, 4xx and 5xx |
| Servers behind it | Each pool with its servers, whether they are up, their connections and failures |
| Routes | Entry points, routers and services with their requests and errors, where the server reports them |
| Details | Version, uptime, accepted and dropped connections, workers, certificates and who calls it |

### Findings

| Rule | Watches | Default |
|---|---|---|
| `proxy.down` | Every site fails, or all its containers have stopped | 3 times in a row |
| `proxy.site.down` | One site fails while others open | 2 times in a row |
| `proxy.site.slow` | A site above the latency target | 5 collections |
| `proxy.errors.high` | Share of 5xx answers against the error target | warn above 1%, critical above 5% |
| `proxy.client_errors.high` | Share of 4xx answers | 40%, from 200 requests |
| `proxy.latency.high` | 95th percentile against the latency target | warn above 2,000 ms, critical at three times that |
| `proxy.backends.down` | Servers behind it that are down | any |
| `proxy.connections.high` | Open connections against the limit | warn 80%, critical 95% |
| `proxy.connections.dropped` | Connections it had to close at once | 3 of the last 10 collections |
| `proxy.config.failed` | A configuration that was refused when it was loaded | — |
| `proxy.cert_expiring` | Certificates it holds or serves | warn 21 days, critical 5 days |
| `proxy.status.unreadable` | A status address that cannot be read | — |
| `proxy.restarts`, `proxy.memory.high`, `proxy.not_ready` | Its container or pod | 2 restarts; 85% and 95% of the memory limit |

The latency and error targets are set on the resource, the other values under **Insights → Rules**.

### Explorer

| Question | Answers |
|---|---|
| Server status | Everything the status address says, in one table |
| Servers behind it | Every backend with its state, connections and failures |
| Routes and services | What goes where, with requests and errors per route |
| Site check | Opens every site now |
| Configuration files | The configuration as it is on the server. Passwords, tokens and keys are masked, and a file that holds only keys is not shown |

Its configuration can also be backed up: the whole folder on Docker, the mounted ConfigMaps on Kubernetes, or what Caddy, Traefik and Envoy have loaded ([Backups](09-backups.md)).

## Web app

Enter the address people open. Without an address, only the platform and the health check are watched, as for an API.

| Setting | Meaning |
|---|---|
| Address of the site | The home page. It is always checked |
| Pages to check as well | Up to 20 paths, one per line. Choose pages that open without signing in |
| Slow above | A page that needs longer opens a finding (2,000 ms by default) |
| Framework | Recognised from the page; choose it only when the guess is wrong |
| Check the files the home page loads | Weight, broken files, compression and public source maps, once an hour and after every new build |
| Weight budget | What scripts and styles may weigh together, as sent (1,500 KB by default) |
| Platform, health check, NATS connection name | As for an [API](03-projects-resources.md#api-settings) |

### The screen

| Part | What it shows |
|---|---|
| Home page, pages open, page weight, security headers | The four headline numbers |
| Pages | Each page with its status, time, size, compression and caching; also where it leads when it redirects |
| Security headers | Each header, what it protects against, and whether it is set, weak or missing |
| Scripts, styles and images | How the weight is split, and files that are broken, uncompressed or not cached |
| Live build | Framework, build ID, production or development build, title, language, and whether search engines may list it |
| Platform | Instances, processor, memory, revision and restarts where it runs |

A page that answers 200 can still be empty for visitors when one of its scripts is missing. That is why the files are checked as well.

### Findings

| Rule | Watches | Default |
|---|---|---|
| `webapp.page.down` | A page that does not open; critical for the home page | 2 times in a row |
| `webapp.page.slow` | A page above the limit you set | 5 collections |
| `webapp.assets.broken` | Files of the page that do not open | any |
| `webapp.assets.heavy` | Scripts and styles above the budget | note; warning at twice the budget |
| `webapp.assets.uncompressed` | Text files sent without compression | from 10 KB |
| `webapp.headers.missing` | Security headers that are missing or weak | note |
| `webapp.source_maps.public` | Source maps anybody can download | any |
| `webapp.development_build` | A development build that is live | — |

The rules for APIs, such as error rate, latency, memory and restarts, count here too when the platform reports those numbers.

### Explorer

**Open a page** loads one now and says what it is built with. **Files of a page** lists every script, style and image with size, compression and caching. **Security headers** explains each header. **Links of a page** follows the links inside the site and shows the ones that lead nowhere. What the platform can answer, such as containers or pods, is offered as well.

<!-- foot -->
← Previous: [Remote access](44-remote-access.md) · [Documentation](README.md) · Next: [Watching ZITADEL](46-zitadel.md) →
<!-- /foot -->
