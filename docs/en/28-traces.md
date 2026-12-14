<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/28-traces.md)
<!-- /nav -->

# Traces

wizmoni receives OpenTelemetry traces over OTLP/HTTP, keeps the traces that matter whole, turns every request into request, error and latency series per service, and shows each trace as a waterfall linked to the resource it ran on.

## Why traces

A finding says the API's error rate went up; a trace says which request failed, in which service, after which call and with what message. wizmoni does not need an agent of its own: any OpenTelemetry SDK or Collector sends traces to it with one address and one token. **Observe → Traces** in the side bar shows the services that sent spans in the last seven days, a search over the stored traces and, for each trace, every span on a timeline.

## Sending traces

1. Under **Project settings → Ingest**, **Create token** with the **Traces (OTLP)** scope. Give it a name that says who sends with it (`orders-api production`) and an expiry. The token starts with `wzi_` and is shown once: copy it into the service's secret store.
2. Point the service's exporter at wizmoni. The **Traces** page and the **Ingest** tab show the exact address of your console; with an OpenTelemetry SDK these environment variables are enough:

```bash
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://wizmoni.example.com/api/otlp/v1/traces
OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_TRACES_HEADERS=Authorization=Bearer%20wzi_...
OTEL_SERVICE_NAME=orders-api
```

The space after `Bearer` is written `%20`, as the OpenTelemetry specification requires for header values in this variable. Most OpenTelemetry SDKs, Go's `otlptracehttp` exporter among them, read these variables by themselves.

3. Or, when an OpenTelemetry Collector already receives your spans, add wizmoni as one more exporter:

```yaml
exporters:
  otlphttp/wizmoni:
    traces_endpoint: https://wizmoni.example.com/api/otlp/v1/traces
    headers:
      Authorization: "Bearer ${env:WIZMONI_INGEST_TOKEN}"
    compression: gzip
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [otlphttp/wizmoni]
```

The Collector is also the way to send from services that only speak OTLP over gRPC, and to remove sensitive attributes before they leave your network: wizmoni stores span attributes as they arrive.

The receiver accepts OTLP/HTTP with protobuf (`application/x-protobuf`) or JSON (`application/json`) bodies, uncompressed or with gzip or deflate. It answers like an OTLP receiver, so SDKs and Collectors retry and back off on their own:

| Answer | Means |
|---|---|
| 200 | Accepted |
| 400 | The body is not a valid OTLP trace export, or could not be decompressed |
| 401 | No token, or one that is revoked, expired or without the traces scope |
| 403 | Trace ingest is switched off for the token's project |
| 413 | The body is larger than 8 MB (or larger than 48 MB once decompressed); lower the exporter's batch size |
| 415 | Neither protobuf nor JSON |
| 503 | The spans could not be stored right now; the answer asks to retry after 10 seconds |

## What is kept

Storing every span of a busy service is expensive and rarely useful, so wizmoni keeps the traces you will want to open and counts the rest:

- A trace with a failed span (status `ERROR`) or a span slower than the **Slow limit** (1000 ms by default) is kept with all of its spans that arrive in the same export.
- Every other trace is kept at the **Keep normal traces** rate (10% by default). The choice is made from the trace id, so every service that sees the same trace makes the same choice and a trace is kept or dropped as a whole.
- Spans older than the retention or more than one hour in the future, usually a wrong clock, are not stored; they are still counted.

Spans of the same trace sent in another export, for example by another service, are kept when that export has the error or the slow span too, or when the trace id falls into the sample. A Collector's tail sampling can send whole traces in one export if that matters for you.

Spans are kept for **Keep spans for** days (7 by default, up to 90) in `wizmoni_metrics.spans`, one partition per day. The hourly cleanup drops a whole day once it is past every project's retention and deletes the older spans of projects that keep them for less, so the table does not bloat.

## Requests, errors and latency

Every entry span (a server or consumer span, or one without a parent) counts as one request of its service, **before sampling**, so the numbers are complete even at a 1% sample. Each minute wizmoni records, per service, the requests, the failed requests, the requests slower than the slow limit, and the p50, p95 and p99 latency (from up to 20,000 durations per minute). These are ordinary metric series that follow the metric retention under **Settings → Data**, and a **Traced requests** SLO reads them (see [Reliability](27-reliability.md)). They are counted in memory and written a minute or two after each minute ends, which leaves room for late spans; a restart of wizmoni loses at most those few minutes of counts, never stored spans.

## The traces page

The top of **Traces** has one card per service: requests per minute over the last hour, the share that failed, the p95 latency, a sparkline and the resource the service runs on. Below it, **Find traces** searches the stored traces:

| Field | Finds traces with |
|---|---|
| **Service** | A span from that service |
| **Operation contains** | A span whose name contains the text |
| **Slower than (ms)** | A span at least that slow |
| **Attribute** | A span or resource attribute `key=value`, such as `http.status_code=500` or `messaging.destination=messages.inbound`; numbers and `true`/`false` match the typed value too |
| **Trace id** | That id, in any case |
| **Only with errors** | A failed span |
| **In the last** | 15 minutes to 7 days |

The 50 most recent matching traces are listed with their root service and operation, start, duration, span count, services and whether one of their spans failed. Opening one shows the **waterfall**: every span on a shared timeline, indented under its parent, failed ones in red. Clicking a span shows its attributes, its events (an exception's type, message and stack) with their offset from the span's start, the resource attributes and the status. A trace with more than 2000 spans shows the first 2000.

## Services and resources

A service whose `service.name` equals the name of a resource in the project is linked to it by itself. For the others, **Services and resources** under **Project settings → Ingest** links a service to a resource. A linked service shows its resource on its card and in its traces, with a link to it.

## Trace settings

**Project settings → Ingest** holds the trace settings and the tokens:

| Setting | Default | What it does |
|---|---|---|
| Accept traces for this project | On | Off refuses new spans with 403; stored ones stay |
| Keep normal traces (%) | 10 | The sample of traces without an error or a slow span |
| Slow limit (ms) | 1000 | Entry spans at least this long are slow: always kept, counted as slow, used by latency SLOs |
| Keep spans for (days) | 7 | 1 to 90 days |
| Services and resources | — | Links for services whose name is not a resource name |

## Ingest tokens

An ingest token lets a service or a pipeline send data to one project and nothing else: it cannot read anything or sign in. Each token has scopes (**Traces (OTLP)**, **Deploy reports**, **Load tests (k6)**, see [Planning](29-planning.md#from-ci)), an optional expiry of 30, 90, 180 or 365 days and a name. wizmoni stores only an HMAC of the token, keyed with `AUTH_SECRET`, and its first characters to recognise it in the list; the list shows when each token was last used and warns two weeks before one expires. **Revoke** refuses the token from then on. Create one token per sender, so each can be revoked on its own. Creating and revoking tokens needs the admin role and is written to the audit log, without the token.

<!-- foot -->
← Previous: [Reliability](27-reliability.md) · [Documentation](README.md) · Next: [Planning](29-planning.md) →
<!-- /foot -->
