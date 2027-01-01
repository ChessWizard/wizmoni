<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/05-workers-relations.md)
<!-- /nav -->

# Workers, APIs, endpoints and relations

A worker is a service that consumes from or publishes into NATS and calls other things; an API is a service that answers requests and may write to or read from NATS as well; an endpoint is an address something depends on. Relations tie them together, which is where the joint metrics and the map come from.

## Worker platforms

| Platform | Reads | Scales with | Resizes (CPU, memory) |
|---|---|---|---|
| None | Instances from NATS: matching connection names, or the subscribers of a push consumer | — | — |
| Cloud Run service | Instance count, CPU and memory utilisation (Cloud Monitoring), minimum and maximum instances, CPU throttling, revision, limits | `scaling.minInstanceCount` (or the manual count when the service uses manual scaling) | Container limits, as a new revision |
| Cloud Run worker pool | Manual instance count, the same utilisation, limits | `scaling.manualInstanceCount` | Container limits |
| Cloud Run job | Running tasks, tasks per execution, parallelism, the latest and last finished execution and its result, retries, limits | — (runs as executions) | — (edit the task template) |
| ECS service | Tasks (wanted, running), the limits of its automatic scaling, CPU and memory of the service and, with Container Insights, of each task, task definition, image, size | `desiredCount` | CPU and memory, as a new task definition |
| ECS scheduled task | Its schedules in EventBridge, running tasks, the latest and last finished run and its result, size | — (runs on its schedule) | — (edit the task definition) |
| Lambda function | Runs at once, state, last update, image or runtime, memory | — (AWS starts one for each call) | Memory; the CPU follows it |
| Container App | Replicas of each running revision and their restarts, CPU and memory, minimum and maximum replicas, image, size | `scale.minReplicas` | CPU and memory of the first container, as a new revision |
| Container Apps job | Running replicas, parallelism, the latest and last finished execution and its result, size | — (runs as executions) | — (edit the job) |
| App Service | Instances of its plan, their state, CPU and memory, image or runtime | The plan's number of instances | The plan's size |
| Kubernetes | Replicas (desired, ready), pods and restarts, CPU and memory from `metrics.k8s.io`, limits | The deployment's or stateful set's `/scale` subresource | The container's limits and requests |
| Kubernetes CronJob | Active jobs, completions, parallelism, the latest and last finished job and its result, failed pods, limits | — (runs on its schedule) | — (edit the job template) |
| Docker | Running containers of a compose service or a container, restarts | `docker compose up --scale` | — (edit the compose file) |

- **Cloud Run** needs a Google Cloud credential on the project with `run.services.get` and `run.services.update` (or the worker pool equivalents) and `monitoring.timeSeries.list`.
- **ECS, Lambda, Container Apps and App Service** need a connection to their cloud. [Google Cloud, AWS and Azure](48-clouds.md) says how to make one, which rights it takes and what differs between the services.
- **Kubernetes** reaches the API server in one of three ways. Inside the cluster, leave the API URL empty and wizmoni uses the pod's service account. From outside, give the API URL, a token and the cluster's CA. For GKE, EKS and AKS, pick the cluster from [its cloud's connection](48-clouds.md#kubernetes-in-a-cloud). The account needs `get` and `patch` on the deployment or stateful set and its `scale` subresource, `list` on pods, and `get` and `list` on `pods.metrics.k8s.io` for usage.
- **Docker** reads the local socket, or a remote engine at `tcp://host:2376` with the client certificate and key the engine trusts. Scaling a compose service needs the docker CLI with compose and the compose file path.
- **Jobs** — a worker that runs to completion instead of serving: a *Cloud Run job*, an *ECS scheduled task*, a *Container Apps job*, or a *Kubernetes* worker with the workload *CronJob*. It has an **Executions** tab instead of revisions and scaling: its runs, their tasks and logs, run now with overrides, stop, delete and pause the schedule. The rules that judge a service between runs (no instances, not ready, at the maximum, restarts, silent output, over-provisioned) stay quiet for a job; `worker.job_failed` raises a finding when the last finished execution failed. See [Job executions](35-executions.md).

## APIs

An API runs on the same platforms as a worker, except worker pools and jobs, which take no requests, and it relates to NATS and to endpoints the same way. What sets it apart is what it is judged by: its traffic.

| Figure | Where it comes from |
|---|---|
| Requests per second, by status class (2xx–5xx) | Cloud Run: `run.googleapis.com/request_count`, summed per class. ECS: the target group of its Application Load Balancer. Lambda: calls, with errors and throttled calls as 5xx. Container Apps: `Requests`. App Service: `Http2xx` to `Http5xx` |
| Error rate (5xx share) and 4xx share | The same counts |
| Latency p50, p95, p99 and mean | Cloud Run: `request_latencies` merged across revisions into one distribution; the percentiles are read from it, so one read gives all of them. ECS and Lambda: the percentiles of CloudWatch. Container Apps and App Service: the mean only |
| Requests at once per instance, against its limit | Cloud Run: `container/max_request_concurrencies` and the service's concurrency setting; elsewhere a limit given by hand |
| Requests in flight | Little's law: requests per second × mean latency |
| Health check | A request from wizmoni to the API's health address on every collection: up or down, response time, status, certificate |
| Instances, CPU, memory, limits, CPU allocation, revision | The platform, as for a worker |

- The clouds count requests per minute and publish them a minute or two late. wizmoni reads the latest minute at most once a minute, on AWS every two minutes, and reuses it for the collections in between. On Cloud Run that is three Monitoring reads per minute per API, with the same `monitoring.timeSeries.list` permission a worker needs.
- An ECS service without an Application Load Balancer, and an API on Kubernetes, Docker or without a platform, has no request figures; the health check shows whether the API answers from outside, and the platform its instances and usage.
- Each API has two targets: a **latency target** for the 95th percentile (2000 ms by default) and an **error target** for the 5xx share (1% by default). The API reads as degraded while it misses the error target over at least ten requests a minute, and as down while its health check fails.
- A resource first added as a worker can be switched to an API, and back, on its settings. Relations, history and the platform connection stay, and open findings move to the API rule of the same name, so what is still true is not announced again.
- Flows can set an API's instance count and resize it, like a worker's; autoscaling on a consumer stays a worker's action, since the platform scales an API on its traffic.

| Rule | Fires when |
|---|---|
| API down | Two health checks in a row fail (critical) |
| API error rate is high | The 5xx share over 10 collections is above the error target, over at least 20 requests; critical at five times the target |
| Many requests are rejected (4xx) | The 4xx share over 10 collections is 25% or more |
| API is slow | p95 stays above the latency target for 10 collections; critical at twice the target |
| API traffic stopped | No requests for 20 collections after at least 3 a minute in the 40 before |
| Near the concurrency limit | Requests at once per instance at 80% of the limit for 6 collections; critical at the instance maximum |
| CPU throttled after its answers | CPU only during requests on an API that also works with NATS |

The platform rules an API shares with a worker, and every default, are in [Findings and rules](06-findings-rules.md).

## Endpoints

An endpoint resource checks an HTTP or TCP address on its interval: whether it answers, how fast, with which status code, whether the body holds an expected text, and how many days its TLS certificate has left. Its screen shows those figures, their history and which services call it.

| Rule | Fires when |
|---|---|
| Endpoint down | Two checks in a row fail (critical) |
| Endpoint slow | Three checks in a row take longer than the endpoint's slow threshold |
| Certificate expiring | The certificate has fewer than 21 days left (critical under 5) |

## Relations

Create relations on the **Topology** page. What may connect to what follows from each kind's traits — the relations it can start and the ones it accepts — so a new kind fits in without new relation types:

| Relation | From → to | Carries |
|---|---|---|
| Consumes | Service → hub | A JetStream consumer (stream and durable name) or a core subject |
| Produces | Service → hub | A stream, with the subjects it publishes |
| Calls | Service → endpoint, or service → service | A note, for example the path or the purpose. A web server calls the services it stands in front of |
| Uses | Service → store or ZITADEL | A note; the operations of the store, or the requests to ZITADEL, stand for the traffic. When it is down, the relation is marked stalled |
| Depends on | Any resource → any other | A note. No measured flow: one needs the other to work, such as a server that needs another server. When the other one fails, this one is in its blast radius. |

Relations to a NATS server that belongs to a [cluster](21-clusters.md) belong on the cluster, which reads each replicated stream once; the cluster page moves existing ones there with their history.

The map lays resources out in columns by role — services that only publish, hubs with their channels, services, stores and endpoints — and draws each relation with its rate and backlog as a curve from the side that faces the other box; several relations between the same pair fan out instead of covering one another. Calls are dotted, dependencies dashed. A cluster or a [product group](03-projects-resources.md#product-group-settings) is one framed box with its members inside. Hovering a resource dims everything it is not connected to.

**Arrange** lets you drag the boxes where you want them (links are off meanwhile); they snap to an 8-pixel grid, and with the keyboard a focused box moves with the arrow keys, further with Shift. **Save layout** (admins) keeps the positions for everyone in the project; **Automatic layout** goes back to the columns. A box added later gets an automatic place until you move it.

## Joint metrics

For every consumes relation the worker screen shows arrival, processing, backlog, drain time, delivery amplification and:

- **Per-instance rate.** *Measured* while the instances are busy — awaiting acknowledgement at 80% or more of `max_ack_pending`, or at least five seconds of work queued at the current pace. *Configured* when you set it on the worker. Otherwise a *lower bound*: an idle worker processes what arrives, not what it could.
- **Utilisation** — arrival over the capacity of the current instances.
- **Required instances** — arrival divided by per-instance rate at the target utilisation (70% by default, see Settings). With a lower-bound rate the requirement is an upper bound and says so.

A batch consumer that lets a second of messages collect between fetches is not saturated, so it does not ask for more instances.

## Scaling and resizing by hand

On a worker or an API whose platform takes a number, **Set instances** scales it after a confirmation that names the current and new count, and anything else that changes with it: a limit of its automatic scaling, or the other apps on the same App Service plan. Lambda and jobs have no number to set. Every scale is written to the audit log. Changing CPU and memory is a flow action, so it can be planned, dry-run and scheduled: see [Flows and autoscaling](08-flows.md).

<!-- foot -->
← Previous: [Watching NATS](04-nats.md) · [Documentation](README.md) · Next: [Findings and rules](06-findings-rules.md) →
<!-- /foot -->
