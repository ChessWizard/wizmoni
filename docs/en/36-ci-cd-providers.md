<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/36-ci-cd-providers.md)
<!-- /nav -->

# CI/CD providers: GitLab CI, Cloud Build and Argo CD

**Operate → Delivery** works with GitLab CI, Google Cloud Build and Argo CD as well as GitHub Actions. With each of them you connect a source, follow its runs and logs live, start a run from a typed form, approve, re-run and cancel, record deploys and roll back. Pull requests, the workflow editor and conflict resolution stay GitHub only.

The pipelines, deploys and rollbacks themselves work as described in [Delivery](34-delivery.md). This page covers what differs per provider: connecting, the permissions to grant, and how each provider's concepts map onto runs, jobs and steps.

## Connecting

Open **Delivery → Repositories**, press **Connect a provider** and pick the provider at the top of the dialog. Every connection is checked with the provider before it is saved, and its secret is stored encrypted and never shown again. **Test** checks a connection again, and **Replace token** swaps the token without touching repositories and links. Cloud Build has no token of its own: it uses a credential of the project.

After connecting, **Add repository** adds what the provider deploys from, and **Link a server** ties it to the servers it deploys, as with GitHub. Connections and repositories carry a provider badge. Runs carry one for providers other than GitHub, and every run does when the project uses more than one provider.

### GitLab CI

| Field | What to enter |
|---|---|
| **Name** | A name for the connection, such as `GitLab` |
| **Token** | A personal, project or group access token |
| **Self-managed GitLab** | Tick it and enter the address, such as `https://gitlab.example.com`, for your own GitLab. Leave it unticked for gitlab.com. |

**Token scopes.**

- `api` lets wizmoni create, retry, cancel and play pipelines and approve deployments.
- `read_api` is enough to follow pipelines and read job logs only.

**Roles.** The token's user needs at least the Developer role on the projects. Pipelines on protected branches also need permission to merge or push to the branch, and deployments to protected environments need access to the environment. Sending the values of an environment as CI/CD variables needs the `api` scope and the Maintainer role ([Environments and secrets](41-environments-secrets.md)). A project can restrict who may cancel pipelines in its CI/CD settings. A project or group access token limited to the projects you deploy from is the safest choice.

**Repositories.** Add a project by its path, such as `platform/payments-api`; subgroups work too. wizmoni reads the project's default branch and the path of its CI/CD configuration file, `.gitlab-ci.yml` unless the project sets another one.

**Links.**

- **Pipeline file** is the project's CI/CD configuration file.
- **Branch** is the branch whose successful pipelines are recorded as deploys.
- **Environment** is optional. When it is set, the successful GitLab deployments to that environment are recorded instead, each with its deployment job. Rollback needs it.

### Google Cloud Build

Cloud Build uses a Google Cloud credential that the project already has, added under **Project settings → Credentials**: a service account key, Application Default Credentials or the metadata server. No new secret is stored.

| Field | What to enter |
|---|---|
| **Name** | A name for the connection, such as `Cloud Build` |
| **Google Cloud credential** | One of the project's Google Cloud credentials |
| **Google Cloud project** | The project whose builds to follow. Leave it empty to use the credential's own project. |

**Roles** on that project:

| Role | What it allows |
|---|---|
| Cloud Build Viewer (`roles/cloudbuild.builds.viewer`) | Follow builds and triggers only |
| Cloud Build Editor (`roles/cloudbuild.builds.editor`) | Run triggers, retry and cancel builds |
| Cloud Build Approver (`roles/cloudbuild.builds.approver`) | Approve or reject builds that wait for an approval |
| Logs Viewer (`roles/logging.viewer`) | Read step logs from Cloud Logging |
| Service Account User (`roles/iam.serviceAccountUser`) | On the service account of a trigger that runs as its own service account, to run that trigger |

wizmoni names the chosen project as the quota project of its calls. If the credential's service account belongs to another project, Google can also ask for Service Usage Consumer (`roles/serviceusage.serviceUsageConsumer`) on the chosen project.

**Repositories.** Add the builds of a project and region as `project/region`, such as `example-project/global` or `example-project/europe-west1`. Builds of every trigger in that region show up, and builds started without a trigger too.

**Links.**

- **Trigger** is the trigger that deploys the server. **Deploy** runs it.
- **Branch** is the branch whose successful builds of that trigger are recorded as deploys.

### Argo CD

| Field | What to enter |
|---|---|
| **Name** | A name for the connection, such as `Argo CD` |
| **Argo CD URL** | The server's address, such as `https://argocd.example.com` |
| **Token** | The token of an Argo CD account (see below) |
| **CA certificate (PEM)** | The certificate authority of the server when it uses a private CA |
| **Skip TLS certificate verification** | Only when there is no other way. Prefer the CA certificate. |

**The account.** Create a local account with the `apiKey` capability in `argocd-cm`:

```yaml
data:
  accounts.delivery: apiKey
```

Give it `get` and `sync` on the applications in `argocd-rbac-cm`:

```yaml
data:
  policy.csv: |
    p, role:delivery, applications, get, */*, allow
    p, role:delivery, applications, sync, */*, allow
    g, delivery, role:delivery
```

- Add `rollback` when `server.rbac.rollback.enforce.enable` is on; otherwise a rollback needs only `sync`.
- Add `override` when `application.sync.requireOverridePrivilegeForRevisionSync` is on and you deploy revisions other than the application's target revision.
- Narrow `*/*` to the projects and applications you deploy, such as `payments/*`.

Then create the token with `argocd account generate-token --account delivery`. When the token has an expiry, the connection shows it.

**Repositories.** Add an application as `namespace/name`, such as `argocd/payments-api`, or by its name alone when it lives in Argo CD's own namespace.

**Links.** Every successful sync of the application is recorded as a deploy of the server. There is no workflow, branch, environment or code path to set.

## How the concepts map

| | GitHub Actions | GitLab CI | Cloud Build | Argo CD |
|---|---|---|---|---|
| **A run** | Workflow run | Pipeline | Build | Sync operation |
| **Jobs** | Jobs, ordered by `needs` | Jobs, grouped by stage and ordered by `needs` | Build steps, ordered by `waitFor` | Sync phases and waves |
| **Steps of a job** | The job's steps | The job's log sections | The step itself | The resources synced in that wave |
| **Live log** | Job log | Job trace | Step log from Cloud Logging | Operation and resource messages |
| **Start form** | `workflow_dispatch` inputs | `spec: inputs` of the configuration file, and variables that have a `description` | The trigger's substitutions that start with `_` | Revision, prune and dry run |
| **Approve and reject** | Environment reviewers | Manual jobs and deployment approvals | Builds that wait for an approval | None |
| **Re-run** | Re-runs all jobs, or only the failed ones | Retries the failed jobs of the pipeline, or starts a new pipeline on the same branch | Retries the build as a new build | Syncs the same revision again |
| **Cancel** | Cancels the run | Cancels the pipeline | Cancels the build | Terminates the operation |
| **Deploy recorded** | A successful run of the linked workflow on the link's branch or tag | A successful pipeline on the link's branch or tag, or a successful deployment to the link's environment | A successful build of the linked trigger on the link's branch or tag | Every successful sync, dry runs excluded |
| **Roll back** | Re-runs the previous deploy's run, within 30 days | Retries the previous deployment's job | Retries the previous deploy's build | Rolls back to the previous deploy's history entry |

The graph of a run uses the same order: GitLab jobs line up by stage and `needs`; a Cloud Build step without `waitFor` waits for all the steps before it, and `waitFor: ['-']` starts at once; Argo CD phases (PreSync, Sync, PostSync) and their waves follow each other.

### Starting runs

**Run a pipeline** and **Deploy** build the form from the provider:

- **GitLab:** the `spec: inputs` header of the configuration file gives typed inputs with their types, defaults and options. Top-level variables that have a `description` become fields too, with their `options` as choices. Inputs are sent as pipeline inputs, variables as pipeline variables.
- **Cloud Build:** the trigger's user-defined substitutions, those starting with `_`, become fields with the trigger's values as defaults. The ref is free text: a branch, a tag or a full commit SHA.
- **Argo CD:** **Revision** is free text, with the repository's branches and tags as suggestions when Argo CD can list them; empty syncs to the application's target revision. **prune** and **dryRun** are switches. A dry run is shown as a run but never recorded as a deploy.

### Approvals

- **GitLab:** a pipeline that waits on a manual job shows as waiting. **Approve** approves the deployment when the job deploys to an environment that needs approval, and plays the job. **Reject** works only on deployments that need approval; a plain manual job can only be played, or left alone and the pipeline cancelled.
- **Cloud Build:** a build that waits for an approval shows as waiting, and **Approve** and **Reject** answer it with your comment.
- **Argo CD** has no approvals.

### Rollbacks

- **GitLab** retries the deployment job of the previous deploy, so the link needs its environment. Without one, wizmoni says so before anything is sent.
- **Cloud Build** retries the previous deploy's build: the same source revision and the same substitutions, as a new build.
- **Argo CD** rolls the application back to the history entry of the previous deploy. Argo CD refuses this while automated sync is on; turn automated sync off first.

The rollback window of GitHub, 30 days, does not apply to the other providers.

## Limits

- Pull requests, Claude's impact analysis and code review, the workflow editor, conflict resolution and turning Claude's fix of a failed run into a pull request are GitHub only. Claude can still explain why a run failed with any provider.
- wizmoni polls each provider instead of receiving webhooks, at the same pace as GitHub: every 20 seconds while a run is in progress and every 2 minutes otherwise.
- Cloud Build step logs are read from Cloud Logging. A build that writes its logs only to a Cloud Storage bucket shows no step log here; open it in the console.
- Argo CD keeps resource results only for the current operation. Older history entries show a single *Sync* job, and their log is the history entry itself. Argo CD logs are operation messages, not pod logs.
- GitLab child pipelines and merge request pipelines show up as their own runs, but they are never recorded as deploys.
- GitLab takes pipeline inputs through its API from version 17.10. On older versions, leave the inputs empty or use variables.

## Example

1. **GitLab.** The project `platform/payments-api` deploys with a `deploy` job to the `production` environment. You connect GitLab with a project access token that has the `api` scope and the Developer role, add the project and link it to *payments-prod* with branch `main` and environment `production`.
2. **The deploy.** **Deploy** shows the `spec: inputs` of `.gitlab-ci.yml` as a form. The new pipeline waits on the manual `deploy` job; **Approve** plays it, and the successful deployment is recorded on *payments-prod*.
3. **Argo CD.** The application `argocd/orders-api` syncs *orders-prod*. A sync that GitOps started is recorded as a deploy by itself, and the regression watch checks it like any other deploy.
4. **The rollback.** The regression watch flags the sync. **Roll back** shows the previous history entry, and Argo CD returns the application to it once automated sync is turned off.

<!-- foot -->
← Previous: [Job executions: Cloud Run jobs and Kubernetes CronJobs](35-executions.md) · [Documentation](README.md) · Next: [Tests](37-tests.md) →
<!-- /foot -->
