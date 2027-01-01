<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/48-clouds.md)
<!-- /nav -->

# Google Cloud, AWS and Azure

Connect an account of Google Cloud, AWS or Azure once, and wizmoni works with what runs there the way it does with your own servers: metrics, logs, scaling, new versions, backups, costs, secrets and security. This page says how to connect each cloud, which rights that takes, what each service can do and what reading it costs.

## What runs where

| In wizmoni | Google Cloud | AWS | Azure |
|---|---|---|---|
| Worker | Cloud Run service or worker pool | ECS service, Lambda function | Container App, App Service |
| Worker that runs and ends | Cloud Run job | ECS scheduled task | Container Apps job |
| API, web app | Cloud Run service | ECS service, Lambda function | Container App, App Service |
| PostgreSQL | Cloud SQL | RDS, Aurora | Azure Database for PostgreSQL |
| Redis | Memorystore | ElastiCache | Azure Cache for Redis, Azure Managed Redis |
| Machine | Compute Engine | EC2 | Virtual machine |
| Kubernetes | GKE | EKS | AKS |
| Metrics and logs | Cloud Monitoring, Cloud Logging | CloudWatch | Azure Monitor, Log Analytics |
| [Costs](30-costs.md) | Billing export in BigQuery | Cost Explorer | Cost Management |
| [Backup target](09-backups.md#targets) | Cloud Storage | S3 | Blob Storage |
| [Secret store](41-environments-secrets.md#secret-stores) | Secret Manager | Secrets Manager, SSM Parameter Store | Key Vault |
| [Security findings](31-security.md#cloud-security) | Security Command Center | GuardDuty, Security Hub | Defender for Cloud |
| [Blocking addresses](31-security.md#blocking-addresses) | VPC firewall, Cloud Armor | AWS WAF, network ACL | WAF policy, network security group |
| Who changed what | Cloud Audit Logs | CloudTrail | Activity log |
| [Copy of the audit log](31-security.md#audit-log-export) | Cloud Storage, BigQuery | S3 | Blob Storage |
| [Image registry of a product](43-onprem.md#image-registry) | Artifact Registry | ECR | Container Registry |

Servers you install yourself, such as NATS, ClickHouse, a proxy or ZITADEL, can run on a machine of any of the three, on their Kubernetes, and on ECS or Container Apps. Say so under **Runs on**, and the server's page also shows its instances, logs and events.

AWS App Runner is left out on purpose: AWS no longer accepts new customers for it. Use ECS for the same job.

## Connecting a cloud

Open **Project settings → Providers and connections**, choose the cloud and add a connection. **Test** checks it without changing anything. A project can have several connections to one cloud, one for each account.

### Google Cloud

Sign in with a service account's key file, with application default credentials, or with the metadata server of the machine wizmoni runs on. The last two store nothing.

### AWS

| Sign in with | When |
|---|---|
| **Access key** | wizmoni runs outside AWS. Make an IAM user for it and enter the key's ID and secret |
| **What this machine may do** | wizmoni runs in AWS. It uses the role of its machine, container or pod, or the AWS keys in its environment, and stores nothing |

- **Region** is where most of your resources are. A resource can name another one.
- **Role to take on** is optional. wizmoni takes that role on for an hour at a time. Use it to read another account, or to keep the key itself without rights. Fill in **External ID** only when the role's trust policy asks for one.

### Azure

| Sign in with | When |
|---|---|
| **Application** | wizmoni runs outside Azure. Register an app in Microsoft Entra ID and enter its tenant ID, client ID and a secret or a certificate |
| **Managed identity** | wizmoni runs in Azure. It uses the identity of its machine, app or pod, and stores nothing |

Azure Government and Azure China are supported as well. Choose them under **Azure cloud**. The **Subscription ID** is where resources belong unless they name another one.

### Kubernetes in a cloud

A GKE, EKS or AKS cluster needs no stored token. Add a **Kubernetes** connection, choose **A cluster of a cloud account** and pick the cluster from the list. wizmoni makes short-lived tokens with the cloud connection.

The connection's identity needs access inside the cluster too: an [access entry](https://docs.aws.amazon.com/eks/latest/userguide/access-entries.html) on EKS, a role binding or an Azure role on AKS, a role binding or an IAM role on GKE. [The role for Kubernetes](18-environments.md#kubernetes-gke-or-on-premises) lists what it has to allow.

## The rights a connection needs

Each cloud's card has a **Rights it needs** button. Choose what wizmoni should do with this cloud, and it writes the rights for exactly that:

- **Google Cloud** — the `gcloud` commands that give the roles.
- **AWS** — an IAM policy, `policy.json`, and the commands that attach it.
- **Azure** — a custom role, `role.json`, and the commands that create and assign it.

Start with the first two rows. Add the others when you want them.

| What wizmoni does | Google Cloud roles | On AWS and Azure |
|---|---|---|
| **Show resources** | Viewer roles of Cloud Run, Compute, Cloud SQL, Memorystore, Cloud Scheduler, Monitoring and Logging, and `roles/container.clusterViewer` | Read only: `List…`, `Describe…` and `Get…` on AWS, `*/read` on Azure |
| **Read logs** | `roles/logging.viewer` | CloudWatch Logs, RDS log files, the console output of machines; Log Analytics queries and container logs |
| **Show costs** | `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`, `roles/compute.viewer`, `roles/monitoring.viewer` | Cost Explorer; Cost Management |
| **Scale, deploy and run** | `roles/run.developer`, `roles/iam.serviceAccountUser`, `roles/cloudscheduler.admin` | ECS, Lambda, EventBridge and `iam:PassRole` for tasks and schedules; Container Apps and App Service |
| **Back up** | `roles/compute.storageAdmin`, `roles/cloudsql.admin`, `roles/redis.editor`, `roles/storage.objectAdmin` | Snapshots, and the files in one bucket or container |
| **Keep secrets** | `roles/secretmanager.admin` | Secrets Manager and SSM; Key Vault secrets |
| **Check security** | `roles/iam.securityReviewer`, `roles/securitycenter.findingsViewer`, `roles/recommender.iamViewer`, `roles/orgpolicy.policyViewer`, `roles/logging.viewer` | IAM, firewalls, storage, databases, clusters and the findings of the cloud |
| **Fix security problems** | One role for each kind of repair ([Cloud security](31-security.md#rights-for-the-cloud-tab)) | The changes behind each repair |
| **Block addresses** | `roles/compute.securityAdmin` | WAF and network ACL; WAF policies and network security groups |

A missing right never breaks the rest. The part that needs it says what is missing, and everything else keeps working.

## Finding resources

You do not have to add resources one by one. **Resources → Find resources**, or **Find resources** on a connection in the settings, lists what runs behind a Google Cloud, AWS, Azure, Docker or Kubernetes connection.

wizmoni recognizes each thing by its image, name and ports: a PostgreSQL container is offered as PostgreSQL, a function as a worker. Correct the kind if it guessed wrong, choose the ones you want and add them together. What is already a resource is listed apart, so you can look again after every deploy. Looking only reads.

- **Google Cloud** lists one project in all its regions.
- **AWS** lists one region at a time. Leave the field empty for the connection's own region.
- **Azure** lists one subscription.
- **Kubernetes** lists the whole cluster, or one namespace when the token may read only that.

## What each service can do

| Service | Requests and latency | Number of instances | Size | Versions |
|---|---|---|---|---|
| Cloud Run service | By status, p50 to p99 | Minimum, or the manual count | CPU and memory | Split traffic, go back |
| ECS service | By status, p50 to p99, from its Application Load Balancer | Desired count | CPU and memory, as a new task definition | Go back to a task definition |
| Lambda function | Calls, errors and throttles, p50 to p99 | AWS starts one for every call | Memory; AWS ties the CPU to it | Split between two versions and go back, through an alias |
| Container App | By status, average latency | Minimum replicas | CPU and memory | Split traffic, go back |
| App Service | By status, average latency | Instances of its plan | Size of its plan | Share between slots, swap slots |

- **ECS** — ECS itself counts no requests. A service behind a Network Load Balancer, or behind none, shows no request figures. If the number you set lies outside the limits of its automatic scaling, the limit moves with it, and the dialog says so first.
- **Lambda** — name the function as `name:alias` to split traffic or go back. `$LATEST` cannot share traffic.
- **Container Apps** — traffic can be split only in the revision mode *Multiple*. In *Single* mode, going back starts a copy of the old revision.
- **App Service** — a plan can carry several apps, and its number of instances and its size change for all of them. The dialog names the plan and how many apps it carries.
- **Jobs** — an ECS scheduled task and a Container Apps job have runs instead: start one, stop it and read its logs ([Job executions](35-executions.md)).

[Revisions, traffic and certificates](24-revisions-certificates.md) covers versions, and [Logs Explorer](23-logs.md) says what each cloud needs before its logs can be read.

## Databases, caches and machines

- **PostgreSQL** — wizmoni reads the database itself with SQL, and its managed service beside it: state, size, storage, replicas, automatic backups and the maintenance window. When the database does not answer, the page still shows what the cloud says about it.
- **Redis** — memory, clients, commands, hit ratio and evictions come from the cloud's metrics when wizmoni cannot reach the Redis itself, which is usual for a private address.
- **Machines** — a virtual machine needs no script. Its cloud reports the state, the size and the CPU. EC2 and Compute Engine see memory and disks only with the CloudWatch agent or the Ops Agent on the machine. Azure reports memory by itself, but not how full the disks are.

## How fresh it is, and what reading costs

wizmoni keeps what it read for a while and asks again only after that:

| | Google Cloud | AWS | Azure |
|---|---|---|---|
| Metrics | About a minute | About two minutes | About a minute |
| Costs | Every 6 hours | Once a day | Every 6 hours |
| [Cloud security](31-security.md#cloud-security) | 10 minutes | 10 minutes | 10 minutes |

Most reads are free. These are not:

- **CloudWatch metrics** — AWS bills every metric read, $0.01 per 1,000 ([prices](https://aws.amazon.com/cloudwatch/pricing/)). One reading asks for 11 to 15 metrics for an API on ECS behind a load balancer, 8 for an API on Lambda, 13 for ElastiCache, up to 6 for EC2 and 3 for RDS. There are about 720 readings a day, so an API on ECS costs about 3 dollars a month and an RDS database less than one. A longer interval in the resource's settings makes it cheaper.
- **Cost Explorer** — $0.01 for each request ([prices](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/)). That is why AWS costs are read once a day.
- **Google Cloud metrics** — the first million time series a month are free, then $0.50 per million ([prices](https://cloud.google.com/products/observability/pricing)).
- **Azure metrics** — the first million calls a month are free ([prices](https://azure.microsoft.com/pricing/details/monitor/)).
- **AWS WAF and Secrets Manager** — a blocking rule and every stored secret have a monthly price of their own. The pages where you switch them on say so.

<!-- foot -->
← Previous: [API and SDK](47-api-sdk.md) · [Documentation](README.md) · Next: [The SDK in the console](49-sdk.md) →
<!-- /foot -->
