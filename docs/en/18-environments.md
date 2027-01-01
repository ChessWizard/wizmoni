<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/18-environments.md)
<!-- /nav -->

# Cloud and on-premises

Giving wizmoni an address is enough for anything it can reach over the network; what differs between a cloud and a data centre is how it reaches the address and how it proves who it is. This page goes through each kind of resource in both places.

## The short answer

| Resource | What wizmoni needs | What changes between cloud and on-premises |
|---|---|---|
| NATS server | The monitoring URL; the client URL only for subjects, peeking and backups | The network path (VPC, VPN, proxy) and the authentication (token, NKey, `.creds`, TLS) |
| Worker | Nothing more to be seen through NATS (its connection names); its platform's API to see instances and usage and to scale or resize | The platform: Cloud Run, ECS, Lambda, Container Apps and App Service through a connection to their cloud, Kubernetes with a service account, Docker with a socket or a TLS endpoint |
| Endpoint | The URL | Private certificates, mutual TLS, headers or tokens the endpoint asks for |
| Redis | The address; for Memorystore, ElastiCache and Azure Redis its name in the cloud | Self-managed anywhere, or a managed one read through a connection to its cloud |
| Machine | A connection to its cloud, or the script on the machine | A virtual machine is read through its cloud; any other machine reports through [the script](43-onprem.md#connecting-the-servers) |
| API | Its platform, as for a worker; its health check URL | The same platforms as workers |
| Backup target | A folder, a bucket or an SFTP server | Where a second copy can live |
| Flows | Nothing: the scheduler is inside wizmoni | Whether an outside scheduler should call them |
| Assistant | An API key with outbound HTTPS to Anthropic, or people's paired machines | A proxy for outbound traffic, or agents that dial out |

## Providers and connections

A project says whether it runs in the cloud, on premises or both, and wizmoni suggests providers to match: **Google Cloud**, **AWS** and **Azure** for cloud projects, **Docker** for on-premises ones, **Kubernetes** for either. A server at a customer that wizmoni cannot reach connects by itself, as part of the project's installation ([On-premises customers](43-onprem.md#connecting-the-servers)). When the customer opens [remote access](44-remote-access.md) on it, the server and its services become resources of the project, without a provider or a connection to set up. Each provider takes its own connections, kept per project under **Project settings → Providers and connections**: Google Cloud, AWS and Azure accounts with a key or with the identity of the machine wizmoni runs on; Docker engines by socket or TLS port; Kubernetes API servers with a token, or a cluster of a cloud account without one. Resources choose the connection that fits their platform.

[Google Cloud, AWS and Azure](48-clouds.md) goes through the three clouds: how to connect each, the rights it takes, what every service can do and what reading costs. **Find resources** on a connection lists what runs behind it, so you do not have to add resources one by one.

## Where wizmoni runs

| wizmoni on | Reaches private addresses through | Notes |
|---|---|---|
| A VM in the same network (Compute Engine, EC2, Azure) | The network itself | Simplest in a cloud; the machine's own identity signs wizmoni in, so no key is stored |
| Cloud Run | Direct VPC egress or a Serverless VPC Access connector | Keep the jobs instance at one minimum instance with CPU always allocated (see [Running on a server](15-docker.md)) |
| A server or Kubernetes on premises | The local network | Reaches the APIs of a cloud over the internet, with a key |
| A laptop | A VPN | Fine for trying; background jobs stop when it sleeps |

Whatever wizmoni runs on, it must reach each address from there. `curl http://<host>:8222/varz` from the wizmoni host is the quickest test, and **Test connection** on the resource form is the same check with its settings.

## NATS

- **Same private network** — monitoring `http://10.0.0.5:8222`, client `nats://10.0.0.5:4222`. Allow port 8222 only from wizmoni's address (a firewall rule on its IP or network tag); the monitoring port has no authentication of its own, and wizmoni opens a finding when it is public.
- **Behind a reverse proxy** — publish monitoring through nginx, Caddy or a load balancer that asks for credentials and speaks HTTPS: monitoring `https://nats-mon.example.com`, **Monitoring access** with basic, bearer or a named header, and the proxy's CA if it is private.
- **TLS and accounts on the client port** — client `tls://nats.internal:4222` with **Client TLS** (the CA; a client certificate and key when the server asks for mutual TLS), and the authentication the server uses: a token, a user and password, an NKey seed, or for operator-managed accounts a `.creds` file (`nsc generate creds -a <account> -n wizmoni > wizmoni.creds`). The user needs the JetStream API (`$JS.API.>`) and replies (`_INBOX.>`).
- **Only through a SOCKS proxy** — set `NATS_SOCKS_PROXY` on the wizmoni server for the `nats` CLI.

## Workers

### Cloud Run

Platform *Cloud Run service* or *Cloud Run worker pool*, with the project, region and name, and a Google Cloud credential on the project. Reading needs `run.services.get` and `monitoring.timeSeries.list` (Cloud Run Viewer and Monitoring Viewer); scaling and resizing also need `run.services.update` (Cloud Run Developer). On Google Cloud the credential can be the metadata server, with no key file.

Platform *Cloud Run job* reads the job, its executions and tasks with Cloud Run Viewer (`run.jobs.get`, `run.executions.list`, `run.tasks.list`), the tasks' logs with Logs Viewer, and the Cloud Scheduler triggers with Cloud Scheduler Viewer. Running it with overrides, stopping and deleting executions need Cloud Run Developer (`run.jobs.runWithOverrides`, `run.executions.cancel`, `run.executions.delete`), plus Service Account User on the job's service account if Cloud Run asks for `iam.serviceAccounts.actAs`. Pausing a trigger needs Cloud Scheduler Admin.

### ECS, Lambda, Container Apps and App Service

Choose the platform and enter the name of the service. The region or the subscription comes from the connection when you leave it empty; ECS also takes the name of the cluster, and Azure the resource group. Reading takes the rights of **Show resources**, and scaling, deploying and running jobs those of **Scale, deploy and run**. **Rights it needs** on the cloud's card [writes both](48-clouds.md#the-rights-a-connection-needs). [What each service can do](48-clouds.md#what-each-service-can-do) says what differs between them.

### Kubernetes (GKE or on premises)

A GKE, EKS or AKS cluster can be picked from [its cloud's connection](48-clouds.md#kubernetes-in-a-cloud), without a stored token. The rights inside the cluster are the same either way. Give wizmoni a service account that can read and scale one namespace's workloads and nothing else:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata: { name: wizmoni, namespace: workers }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { name: wizmoni, namespace: workers }
rules:
  - apiGroups: [apps]
    resources: [deployments, statefulsets, deployments/scale, statefulsets/scale]
    verbs: [get, patch]
  - apiGroups: [""]
    resources: [pods]
    verbs: [list]
  - apiGroups: [metrics.k8s.io]
    resources: [pods]
    verbs: [get, list]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: wizmoni, namespace: workers }
subjects: [{ kind: ServiceAccount, name: wizmoni, namespace: workers }]
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: Role, name: wizmoni }
```

For a CronJob worker add these rules to the role, and `get` on `pods/log` to read the jobs' logs:

```yaml
  - apiGroups: [batch]
    resources: [cronjobs]
    verbs: [get, patch]
  - apiGroups: [batch]
    resources: [jobs]
    verbs: [get, list, create, patch, delete]
```

To [block addresses](31-security.md#blocking-addresses) on a proxy in this namespace, add these rules as well. The second one is only for a Traefik that reads its routes from the cluster:

```yaml
  - apiGroups: [""]
    resources: [configmaps]
    verbs: [get, create, patch]
  - apiGroups: [traefik.io]
    resources: [middlewares, ingressroutes]
    verbs: [get, create, patch, delete]
```

- **wizmoni inside the cluster** — run its pod with `serviceAccountName: wizmoni` and leave the worker's API URL empty: the pod's token and CA are used.
- **wizmoni outside the cluster** — the API URL (`kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}'`), a token (`kubectl -n workers create token wizmoni --duration=8760h`, or a long-lived service account token secret) and the cluster CA (`kubectl config view --raw --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d`).

Without `metrics-server` the instance count and limits still show; usage stays empty.

### Docker

- **wizmoni on the same host** — mount `/var/run/docker.sock` (the installers' `--docker-socket`); the container joins the socket's group by itself. The published image includes the docker CLI with compose, so scaling a compose service only needs the compose file mounted at the path set on the worker.
- **Another host** — protect its engine with TLS on port 2376 (Docker's *Protect the Docker daemon socket*), then give the worker the host `tcp://docker-host:2376`, the CA, and the client certificate and key. Never expose the engine without TLS: it is root on that host.

## Endpoints

The URL, plus what the endpoint asks for: headers, basic or bearer authentication, a private CA, a client certificate for mutual TLS. An internal endpoint must be reachable from wizmoni, exactly like a NATS server.

## ClickHouse

- **Same private network** — `http://10.0.0.8:8123` and a read-only user (`GRANT SELECT ON system.*`, plus `SELECT` on the databases you want to explore). Allow the HTTP port only from wizmoni's address.
- **TLS** — `https://clickhouse.internal:8443` with the CA when it is private, and a client certificate when the server checks clients.
- **ClickHouse Cloud or a managed service** — its HTTPS address and a user it gives you; **Runs on** stays *Other*, so logs come from the server's `system.text_log`.
- **Native backups** need a backup disk in the server's configuration (`backups.allowed_disk`); the portable export needs nothing on the server. See [Watching ClickHouse](20-clickhouse.md).

## PostgreSQL

- **Same private network** — the server's address and port 5432 with a monitoring role: `CREATE ROLE wizmoni LOGIN PASSWORD '…'; GRANT pg_monitor TO wizmoni;`, and in `pg_hba.conf` a line that lets it in from wizmoni's address only. SSL mode `prefer` uses TLS when the server offers it.
- **TLS** — `require` encrypts without checking the certificate; `verify-full` checks it against the CA in the TLS section and the host name, the right choice across networks.
- **Cloud SQL, RDS, Aurora or Azure Database for PostgreSQL** — its private address, or the Cloud SQL Auth Proxy's, and a user with `pg_monitor`, which the service's administrator can grant. Choose the service under **Runs on**: its state, size, storage, backups and logs then come from the cloud.
- **Another managed service** — its address and a user it gives you, **Runs on** *Other*. Its logs cannot be read.
- **Backups** run `pg_dump` from the wizmoni server, so its client must be at least the server's major version. See [Watching PostgreSQL](25-postgres.md).

## Logs, the Explorer and certificates

What wizmoni can read beside a server's own protocol depends on **Runs on**, and each place needs its own permission:

| Where it runs | Logs need | Platform questions and revisions need |
|---|---|---|
| Compute Engine, Cloud Run, Cloud SQL, Memorystore | `roles/logging.viewer` on the Google Cloud connection | Compute Viewer, Cloud Run Viewer (Cloud Run Developer to change splits), Cloud SQL Viewer, Memorystore Redis Viewer |
| ECS, Lambda, EC2, RDS, ElastiCache | The **Read logs** rights of the [AWS policy](48-clouds.md#the-rights-a-connection-needs) | **Show resources**; **Scale, deploy and run** to change versions |
| Container Apps, App Service, Azure machines, PostgreSQL and Redis | The **Read logs** rights of the [Azure role](48-clouds.md#the-rights-a-connection-needs), and logs that go to a Log Analytics workspace ([Logs Explorer](23-logs.md)) | **Show resources**; **Scale, deploy and run** to change versions |
| Kubernetes, GKE or on premises | `get` on `pods/log` in the namespace | `get`/`list` on pods, events, the workload and its ReplicaSets or ControllerRevisions; `patch` on deployments for rollouts; `get`/`patch` on cert-manager `certificates/status` to renew |
| Docker | The engine connection (socket or TLS port) | The same connection |

Certificates are read by a TLS handshake from the wizmoni server, so a TLS address must be reachable from it, like any other address. See [Server Query Explorer](22-explorer.md), [Logs Explorer](23-logs.md) and [Revisions, traffic and certificates](24-revisions-certificates.md).

## Costs

- **Google Cloud** — the Cloud Billing export to BigQuery (detailed usage cost), read with `roles/bigquery.jobUser` on the project that runs the queries and `roles/bigquery.dataViewer` on the export dataset; the savings scan needs `roles/compute.viewer` on every project it reads. Google gives spend nowhere else: neither the Budget, Cloud Billing nor Catalog APIs return it.
- **AWS** — Cost Explorer, read once a day with `ce:GetCostAndUsage`, because AWS charges for each request.
- **Azure** — Cost Management, read every six hours with the role *Cost Management Reader* or *Reader* on the subscription.
- **On premises, Docker and Kubernetes** — no bill to read: enter a monthly price per server, connection or resource, and wizmoni spreads it over the resources on it. See [Costs](30-costs.md).

## Security

- **Google Cloud, AWS and Azure** — the [Cloud tab](31-security.md#cloud-security) checks a whole account: roles, keys, firewall rules, storage, databases, clusters and records. It can also repair what it finds. The rights are those of **Check security** and **Fix security problems** in [Rights it needs](48-clouds.md#the-rights-a-connection-needs).
- **Google Cloud** — the open-port scan reads firewall rules and VMs with `roles/compute.viewer` on each project. To check roles, buckets, Cloud SQL and Cloud Run as well, give `roles/iam.securityReviewer`. Blocking addresses in the VPC firewall or in Cloud Armor needs [rights of its own](31-security.md#rights-it-needs). The real creation dates of service account keys come from IAM, with `roles/iam.serviceAccountViewer` on the project that owns the account. Audit export writes to Cloud Storage with `roles/storage.objectCreator` on the bucket, and to BigQuery with `roles/bigquery.dataEditor` on the dataset. Single sign-on with Google Workspace uses an OAuth client of type Web application.
- **On premises, Docker and Kubernetes** — there is no firewall API to read, so a deep [scan](31-security.md#how-deep) tries 46 well-known ports on the public addresses of your own resources instead; settings, versions, certificates, tokens and stored secrets are checked the same way. Addresses are blocked on your proxy, or by a list that a server reads from wizmoni. Audit events can go to a webhook, Splunk or a syslog server over TLS (with your own CA if needed), and single sign-on works with any OpenID Connect provider, such as Keycloak or Authentik, that both wizmoni and the browsers can reach over HTTPS. See [Security](31-security.md).

## Backups, flows and the assistant

- **Backups** — in a cloud, a bucket or a Blob container with versioning; on premises, an SFTP server or a mounted NAS folder; in both, **also copy to** a target in the other place for 3-2-1. See [Backups](09-backups.md).
- **Flows** — schedules and intervals run inside wizmoni anywhere. Cloud Scheduler is an option in Google Cloud when wizmoni's address is reachable for it; on premises a crontab or a Kubernetes CronJob does the same. See [Flows and autoscaling](08-flows.md).
- **Assistant** — the API engine needs outbound HTTPS to `api.anthropic.com` (set `HTTPS_PROXY` where traffic goes through a proxy). Paired machines dial out to wizmoni, so wizmoni itself needs no route to them. See [The Claude assistant](11-assistant.md).
- **Sandbox test runs** — need nothing from the environment they copy: they run in Docker on a person's paired machine, which pulls the images the spec names from their registries (a private registry needs `docker login` there) and sends test requests only to its own containers on `127.0.0.1`. See [Tests](37-tests.md#in-a-sandbox-on-your-machine).

## Status page and the on-call app

- **Status page** — customers' browsers load `/status/<address>`, `/api/status/<address>` with its `/feed`, and the page's scripts and styles under `/_next/`, all under the base path if there is one. When the console itself is private (behind a VPN or an internal load balancer), publish only those paths through your reverse proxy and keep everything else internal. Set `WIZMONI_URL` to the public address, so the settings show the link customers use and the feed's links work. A page with its own domain needs none of this on the console's address: point the domain's reverse proxy at wizmoni with the `Host` header kept, and only the status page answers there. See [Status page and mobile on-call](33-status-page-oncall.md#your-own-domain).
- **Help center** — visitors' browsers load `/help/<address>` with its pages and search, and the same scripts and styles under `/_next/`. On a private console, publish these paths through the reverse proxy as well, or give the help center its own domain, where it answers at the root and serves nothing of the console. Support bots read the help center inside wizmoni and need no route. See [Help center](39-help-center.md#custom-domain).
- **On-call app** — installing needs HTTPS (see [Running on a server](15-docker.md)), and phones reach the console the same way people's browsers do: on a console reachable only through a VPN, the phone needs the VPN too. Nothing is pushed to phones; the view polls the console every 20 seconds while it is open, and pages keep reaching people through email, PagerDuty and Opsgenie.

## Watching a production system safely

Start read-only and widen step by step:

1. Add the NATS server with its **monitoring URL only**. Collections read four HTTP endpoints; nothing is written to NATS.
2. Leave the **client URL** empty until you want subjects, peeking or backups, and then use a user that can only read.
3. For workers, start with platform *None* or with a credential that can read but not update: Cloud Run Viewer and Monitoring Viewer, the **Show resources** rights on AWS or Azure, or a Kubernetes role with `get` and `list` only. Scaling fails with the platform's own refusal until you grant more.
4. New flows start disabled and in dry run; keep them so until their recorded reasons look right.

<!-- foot -->
← Previous: [Troubleshooting](17-troubleshooting.md) · [Documentation](README.md) · Next: [Building and publishing images](19-images.md) →
<!-- /foot -->
