<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/35-executions.md)
<!-- /nav -->

# Job executions: cloud jobs and Kubernetes CronJobs

A worker that runs to completion gets an **Executions** tab: every run with its tasks, result and logs, a way to run it now with overrides, to stop or delete a run, and to pause its schedule, each checked first and written to the audit log. It can be a Cloud Run job, an Amazon ECS scheduled task, an Azure Container Apps job or a Kubernetes CronJob.

## What you can do here

- See every run of the job: when it started, how long it took, how many tasks finished or failed, who or what started it.
- Open a run to see its tasks (Cloud Run), containers (ECS) or pods (Kubernetes) with exit codes, retries and messages, and read their logs. A run at Azure shows its logs.
- Run the job now, with the job's own settings or with overrides for that run only: arguments and environment variables, and on Cloud Run and Kubernetes also the task count and timeout.
- Stop a run that has not finished. On Cloud Run and Kubernetes, delete one that has.
- Pause or resume the schedule: a Cloud Scheduler trigger for a Cloud Run job, an EventBridge rule or schedule for an ECS task, `suspend` for a CronJob.
- Get a finding when the last finished run failed, and a notification for every change made here.

## Setting it up

| Where the job runs | How to add it | What wizmoni needs |
|---|---|---|
| Cloud Run job | A worker with platform **Cloud Run job**, the project, region and job name, and a Google Cloud credential | Reading: Cloud Run Viewer, Logs Viewer, Cloud Scheduler Viewer. Changing: Cloud Run Developer, Cloud Scheduler Admin for pausing triggers |
| Amazon ECS scheduled task | A worker with platform **Amazon ECS scheduled task**, the region, the cluster and the task definition's name (its *family*), and an AWS connection | **Rights it needs → Show resources** to read; **Scale, deploy and run** to change |
| Azure Container Apps job | A worker with platform **Azure Container Apps job**, the resource group and the job's name, and an Azure connection | The same two areas |
| Kubernetes CronJob | A worker with platform **Kubernetes**, workload **CronJob**, the namespace and name, and the container if there are several | `get` and `patch` on the CronJob; `get`, `list`, `create`, `patch` and `delete` on jobs; `list` on pods and `get` on `pods/log` |

[Environments](18-environments.md) has the exact permissions and a Kubernetes role to copy; the rights of an AWS or Azure connection are written out for you in its **Rights it needs** window ([Google Cloud, AWS and Azure](48-clouds.md#the-rights-a-connection-needs)).

## The page

| Part | Cloud Run job | Kubernetes CronJob |
|---|---|---|
| **Job** | Image, command and arguments, variable names (never values), tasks per execution, parallelism, retries per task, timeout, service account, execution count, success rate of the last 20 finished runs | The same from the job template: completions, parallelism, backoff limit, `activeDeadlineSeconds` |
| **Schedule** | The Cloud Scheduler jobs in the job's region whose target is this job, with their cron expression, time zone, last and next run | The CronJob's own schedule, time zone and last scheduled time |
| **Executions** | Up to 200 executions, newest first, filtered by all, running or failed | The CronJob's own jobs (those whose owner is the CronJob), newest first |
| **Details** of a run | Its tasks with index, state, start, duration, exit code, retries and message; logs of a task or of the whole run from Cloud Logging, and a link to Cloud Logging | Its pods with node, state, exit code, restarts and message; the last 1000 lines of a pod's log, or of the previous attempt after a restart |
| **Run now** | Starts an execution; overrides go in the run request and do not change the job | Creates a Job from the template, as `kubectl create job --from=cronjob` does; overrides change that Job only |

The same page for the other two:

| Part | Amazon ECS scheduled task | Azure Container Apps job |
|---|---|---|
| **Job** | From the newest task definition: image, command, variable names, role | From the job: image, command, variable names, replicas, parallelism, retries and time limit |
| **Schedule** | Rules of EventBridge and schedules of EventBridge Scheduler that start this task, with their expression and time zone | The job's own cron expression, in UTC. A job started by events or by hand has none |
| **Executions** | Up to 200 running and up to 200 stopped tasks. ECS forgets a task about an hour after it stopped | The newest 100 runs that Azure still knows |
| **Details** of a run | Its containers with exit code and reason; their lines from CloudWatch | The lines it wrote, from the environment's Log Analytics workspace. Its replicas are not listed |
| **Run now** | Starts one task, with the network and launch type its schedule uses. Without a schedule they come from a task that is running | Starts the job. With overrides the whole template goes along, only for that run |

- **Started by** is *Schedule* when the run came from the CronJob, from EventBridge or from a Cloud Scheduler trigger's service account, *By hand* when someone else started it (Cloud Run and ECS show who), *Unknown* otherwise. Azure does not say what started a run of a scheduled job.
- While a run is still going the page refreshes itself every 10 seconds.
- On the worker's overview a job shows running tasks, tasks per execution, the latest and the last finished run and its result instead of instance counts and a scale control.

## Changing things

| Action | Cloud Run job | Kubernetes CronJob |
|---|---|---|
| Run now | `jobs.run` with the overrides; checked with `validateOnly` first | `POST` of a Job; checked with `dryRun=All` first |
| Stop | `executions.cancel`: running tasks stop, the run stays as *Stopped* | The Job gets `suspend: true` and an annotation with who stopped it: its pods are deleted, the Job stays as *Stopped* |
| Delete | `executions.delete`; the logs stay in Cloud Logging | `DELETE` with background propagation: the Job and its pods go, and their logs in the cluster with them |
| Pause or resume the schedule | Cloud Scheduler `pause` or `resume` of a trigger that targets this job; nothing else can be paused from here | `spec.suspend` on the CronJob |

| Action | Amazon ECS scheduled task | Azure Container Apps job |
|---|---|---|
| Run now | `RunTask` for one task; the network, definition and schedule are read first | `start` of the job; its template is read first |
| Stop | `StopTask`, with who stopped it as the reason | `stop` of the execution |
| Delete | Not possible: ECS removes a stopped task by itself | Not possible: Azure keeps the last runs by itself |
| Pause or resume the schedule | The rule or schedule is disabled or enabled; nothing else in it changes | Not possible: the cron expression belongs to the job. Change it in Azure |

- Every change needs the **operate** permission on the project, asks for confirmation, is first checked without being made, and is written to the audit log with what it replaced.
- Environment values given as overrides are sent to the platform but never written to the audit log or a notification; only their names are.
- The notification kind is **Job execution change**, in the *Changes* group of a channel.
- wizmoni deletes only runs of this job: a Job owned by another CronJob, or a pod of another job, is refused.

## Findings

`worker.job_failed` opens when the last finished run of the job failed, and closes when a later run succeeds. The rules that judge a service that should always be running stay quiet for a job, since having no instances between runs is normal: no instances, not ready, at the maximum, restarts, silent output, capacity and over-provisioning.

## Limits

- Cloud Scheduler triggers are looked up in the job's own region; a trigger kept in another region still starts the job but is not listed or paused here.
- ECS rules and schedules are looked up in the task's own region, on the default event bus. Because ECS forgets stopped tasks after about an hour, the success rate of an ECS task covers only what it still knows; its logs stay in CloudWatch.
- An ECS task with a network of its own (`awsvpc`) can be started here only when a schedule or a running task tells its subnets.
- A plain Kubernetes Job with no CronJob is not a worker platform; give the CronJob instead.
- Docker has no job of its own, so a Docker worker has no Executions tab.
- Cloud Run keeps a limited history of executions, and a CronJob keeps as many finished jobs as its `successfulJobsHistoryLimit` and `failedJobsHistoryLimit` allow; older runs are not shown.

## Example

The nightly report runs as the Cloud Run job `nightly-report`, started at 02:00 by a Cloud Scheduler trigger. One morning the worker shows a *Job execution failed* finding.

1. Open the worker, then **Executions**. The last run is *Failed*: 3 of 4 tasks done, 1 failed.
2. Open **Details**. Task 2 ended with exit code 1 after 3 retries.
3. Press **Logs** on that task: the report query timed out against the database.
4. After the database is fixed, go to **Run now**, tick **Replace the arguments for this run**, enter `--date` and `2026-12-13` on two lines, and press **Check**: Cloud Run accepts it.
5. Press **Run now** and confirm. The new execution appears within seconds and the page refreshes until it finishes.
6. It succeeds, and the finding closes at the next collection.

<!-- foot -->
← Previous: [Delivery: GitHub, pipelines, pull requests and deploys](34-delivery.md) · [Documentation](README.md) · Next: [CI/CD providers: GitLab CI, Cloud Build and Argo CD](36-ci-cd-providers.md) →
<!-- /foot -->
