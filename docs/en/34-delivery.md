<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/34-delivery.md)
<!-- /nav -->

# Delivery: GitHub, pipelines, pull requests and deploys

**Operate → Delivery** follows a change from its pull request to the servers it runs on. You connect GitHub, link each repository to the servers it deploys, and manage the whole path from one place.

What you can do here:

- see every CI/CD run and follow its logs live;
- ask Claude why a run failed, and turn its fix into a pull request;
- write and change GitHub Actions workflows, with templates or with Claude;
- start a deploy;
- approve deployments that wait for a reviewer;
- review and merge pull requests with Claude's impact analysis, including the closed and merged ones;
- resolve merge conflicts step by step, or let Claude propose the resolution;
- watch every deploy for regressions.

wizmoni does not build or deploy anything itself. It starts the GitHub Actions workflows you already have, and the secrets and deploy rights stay in GitHub.

## How the pieces fit

| Piece | What it is |
|---|---|
| **Connection** | A GitHub token, checked with GitHub and stored encrypted |
| **Repository** | A repository the token can see, added to the project |
| **Link** | A repository paired with a server. The link says which workflow deploys the server, from which branch and in which GitHub environment. For a monorepo, it also says which folders reach the server. |
| **Run** | A GitHub Actions workflow run, read from GitHub every 20 seconds to 2 minutes |
| **Deploy** | A successful run of a link's workflow on the link's branch, other than a pull request run. wizmoni writes it as a deploy marker on the server, with the source *GitHub Actions*. |
| **Regression check** | 32 minutes after a deploy, wizmoni compares the server's metrics after the deploy with those before it |

A change takes this path, and Delivery shows each step:

1. pull request
2. review
3. merge
4. workflow run on the deploy branch
5. deploy marker
6. regression check

The deploy marker also appears on the server's charts, as markers from other sources do.

## Connecting GitHub

Open **Delivery → Repositories → Connect GitHub**; only admins can do this. Give the connection a name you will recognize, such as the organization or the team that owns the token, and paste the token.

For GitHub Enterprise Server, turn on **GitHub Enterprise Server** and enter the API address of your server, usually `https://HOST/api/v3`.

### The token

A fine-grained token is the safer choice. When you create it, select only the repositories you deploy from and give it these repository permissions:

| Permission | Access | Used for |
|---|---|---|
| Actions | Read and write | Reading runs and jobs; starting, re-running and cancelling workflows |
| Deployments | Read and write | Approving or rejecting deployments that wait on an environment |
| Contents | Read; read and write if you merge, save workflows or resolve conflicts from wizmoni | Reading branches, files and changes; merging pull requests; committing workflow files and merge commits |
| Workflows | Read and write, if you save workflows from wizmoni | Committing files under `.github/workflows`; GitHub refuses such commits without it |
| Pull requests | Read and write | Listing pull requests and their reviews; reviewing and commenting |
| Checks | Read | The check runs of a pull request's head commit |
| Commit statuses | Read | The statuses that other CI systems report on a pull request |
| Metadata | Read | GitHub adds it by itself |

A classic token also works with the `repo` scope, and `workflow` to save workflow files, but it reaches every repository of its account.

Tokens for an organization's repositories:

- **Fine-grained:** choose the organization as the token's **Resource owner**. If the organization requires approval for fine-grained tokens, the token works only after an owner approves it.
- **Classic with SAML single sign-on:** authorize the token for the organization under **Configure SSO**. Until then, GitHub answers 403 or 404 for the organization's repositories.

Approvals, reviews and comments are made in the name of the token's account:

- **Approvals:** the account must be a required reviewer of the environment it approves.
- **Comments and reviews:** each one ends with *Sent from wizmoni by <your name>*, so readers on GitHub see who sent it.

What happens to the token:

- **Saving:** wizmoni checks the token with GitHub first. It stores the token encrypted with `AUTH_SECRET` and never shows it again.
- **Test:** checks the token again and says which account GitHub answered as. The connection row shows the account, the scopes and the expiry date, and warns when the token expires within 14 days.
- **Replace token:** swaps the token and leaves the repositories and links as they are.
- **Remove:** removes the connection together with its repositories, links and runs. Deploy markers stay on the servers' charts.

### Repositories and links

**Add repository** lists the repositories the token can see, most recently pushed first. Type to narrow the list.

After adding a repository, use **Link a server** once for each server it deploys:

| Field | Meaning |
|---|---|
| **Server / service** | The server or service of this project that the repository deploys to. One repository can deploy to many servers. |
| **Workflow** | The workflow that deploys the server, such as `deploy.yml`. Its successful runs on the branch below become deploys of the server, and **Deploy** starts it. Empty means the runs are only followed, not recorded as deploys. |
| **Branch** | The branch that deploys the server. Runs on other branches are shown but are not deploys of it. Empty means the repository's default branch, or no branch at all when a tag pattern is set. |
| **Tag pattern** | For a workflow started by pushing a tag, such as `on: push: tags: ['v*']`: a successful run on a matching tag is a deploy of the server, and **Deploy** offers the matching tags. `*` matches any text and `?` one character. With both a branch and a pattern, runs on either count. |
| **GitHub environment** | The environment the deploy job uses, such as `production`, so you can tell which approvals belong to this server |
| **Code paths** | For monorepos: the folders whose changes reach this server, one per line. Pull request pages use them to say which servers a change touches. |
| **Workflow inputs** | The values **Deploy** starts with for the workflow's inputs. Write one `key=value` per line. |

Path rules:

- `**` matches any number of folders.
- `*` matches within one folder.
- A line that starts with `!` excludes files.
- A plain folder name, such as `services/api`, covers everything below it.
- Empty means the whole repository.

For example, `services/api/**` and `!services/api/**/*_test.go` together mean "the API service, without its tests".

### What a link gives you

A repository with no links is only followed: its runs and pull requests are listed. Linking it to a server adds the following:

- **Deploys on the server's timeline:** every successful run of the linked workflow on the linked branch or tag becomes a deploy of the server. It shows on the server's timeline and as a marker on its charts, with the commit, the author and the pull request.
- **Deploy from wizmoni:** **Deploy** starts the workflow with the branch or tag you pick, and approvals of protected environments can be given here.
- **Regression watch:** after each deploy, wizmoni compares the server's latency, error rate, CPU, memory and restarts in the 30 minutes after it with the 30 minutes before, and flags a regression.
- **Pull requests that name their servers:** a pull request shows which servers merging it deploys, and the code paths narrow that down to the files that reach each server.
- **Claude knows the servers:** the impact analysis of a pull request reads the live load and the busiest endpoints of the linked servers the change reaches.

## Pipelines

The **Pipelines** tab is the CI/CD view of the project:

- **Tiles:** for the last 7 days, the number of runs, the success rate with the median duration, the deploys and failed deploys, and the runs that wait for approval.
- **Waiting for approval:** runs paused on a GitHub environment with required reviewers. **Review** opens the run. **Approve** or **Reject** sends the decision with an optional comment, for the environments that the token's account may approve.
- **Servers and their pipelines:** every link with its last deploy and last run. **Deploy** starts the link's workflow through `workflow_dispatch`. You choose the branch, adjust the inputs and confirm before it starts.
- **Regression watch:** see [Regression watch](#regression-watch).
- **Workflow runs:** filter by **All**, **In progress**, **Deploys** or **Failed**, and by repository and server. Click a run to see its jobs and steps. There, **Cancel run** stops it, **Re-run failed jobs** runs only the failed jobs again, and **Re-run** runs every job again.

### Live logs

A run's page shows its jobs and steps with the time each has taken so far, and refreshes every 4 seconds while the run is going. **Show the log** opens a job's log on the page; failed and running jobs open theirs by themselves.

- **Steps:** the log is split into the job's steps. Failed steps and steps with errors are open, the others are folded.
- **Live:** while the job runs, the log reloads every 5 seconds. With **Follow** on, the view stays at the newest line.
- **Finding things:** **Search the log** filters the lines, **Errors and warnings only** keeps the lines marked as problems, and **Open on GitHub** opens the same log there.
- **Not there yet, or gone:** GitHub publishes a job's log a little after the job starts and deletes it when the repository's log retention ends. The page says which one it is.

Very large logs are cut. wizmoni reads the last 4 MB of a job's log. A step longer than 4,000 lines keeps its first 1,000 and last 3,000 lines and up to 200 errors and warnings from between them, with a note of how many lines were left out. GitHub hands out a log through a short-lived download address, and wizmoni opens that address without sending your token to it.

### Asking Claude why a run failed

A run that failed, was cancelled or has a failed job offers **Ask Claude why it failed**. Claude reads:

- the run: repository, workflow, number, attempt, event, branch, commit, actor and result;
- the logs of up to three failed jobs: the last lines of the failing step and the errors and warnings before them;
- the workflow file as it was at the run's commit;
- the files changed since the last successful run of the same workflow.

The answer gives:

- the cause;
- a category: code, tests, build, dependency, configuration, secret, permission, infrastructure, workflow, flaky or unknown;
- how confident Claude is;
- the log lines that show it;
- the fixes, in order;
- whether a re-run is likely to pass.

When the workflow file itself is wrong, Claude also writes the corrected file. **Review the fix and open a pull request** opens it in the [workflow editor](#workflows) next to the current file, where you check the change and send it as a pull request.

**Discuss with Claude** opens a conversation on the Assistant page that already carries the run, its logs and the latest diagnosis, so you can ask follow-up questions. That material is captured when the conversation starts; for a newer run, start a new conversation.

Pick the model and effort next to the button, or for the whole project under **Pipeline failures** in [Claude in this project](11-assistant.md#claude-in-this-project). Every diagnosis is kept: the run's page lists the earlier ones, and **Insights → Analyses** shows them as *Pipeline run diagnosis*. Diagnosing and the conversation need the operate role; viewers see the diagnoses already made.

### How fresh the runs are

wizmoni asks GitHub about each repository on its own schedule:

- every 20 seconds while a run is active;
- every 2 minutes otherwise;
- every 5 minutes while GitHub answers with errors.

It uses ETags, so an unchanged answer does not count against GitHub's rate limit. When you save a link, wizmoni reads the repository's latest 30 runs again and records their matching successful runs of the last 7 days as deploys, so the server's charts show its recent deploys right away.

### Notifications

Delivery sends four notifications. Choose them per channel under **Notifications**:

- *Deploy waiting for approval* (warning)
- *Deploy pipeline failed* (warning)
- *Deploy finished* (info)
- *Deploy regression* (warning)

### Starting a deploy from wizmoni

For **Deploy** to start a workflow, the workflow must declare `workflow_dispatch`. Inputs are optional:

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      image_tag:
        description: Image to deploy
        required: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - run: ./deploy.sh "${{ inputs.image_tag }}"
```

The `environment: production` line means GitHub waits for a required reviewer, if the environment has one. The run then shows under **Waiting for approval**.

### Releases deployed by tags

Many production workflows start when a version tag is pushed, not when a branch moves:

```yaml
on:
  push:
    tags: ['v*']
  workflow_dispatch:
```

GitHub records such a run under the tag's name (`v1.4.0`), not under a branch, so a link with only a branch never counts it as a deploy. Give the link a **Tag pattern** of `v*` and leave **Branch** empty:

- every successful run on a tag that matches is a deploy of the server, with its marker on the charts and its regression check 32 minutes later;
- **Deploy** lists the matching tags, newest version first, above the branches, and starts the workflow on the tag you pick, so `github.ref_name` is the tag exactly as after a push;
- choosing a branch that is neither the link's branch nor a matching tag still starts the run, but wizmoni warns that it will not be a deploy of the server;
- a merged pull request does not deploy a tag-only server: its row under **Where it lands** says so, and the deploy comes with the next tag.

**Deploy** starts the workflow on an existing tag; it does not create one. Push the tag first (`git tag v1.4.1 && git push origin v1.4.1`), which starts the workflow by itself, or use **Deploy** to run a tag again.

## Workflows

**Workflows**, on a repository card or in the **Servers and their pipelines** panel, opens the workflow editor. There you write a new GitHub Actions workflow or change an existing one, and send it to GitHub.

1. **Start from:** pick the repository, then an existing file under `.github/workflows` or a new file. A new file can start from a template made for the server it will deploy:
   - a Cloud Run service, worker pool or job, through `gcloud` and Workload Identity Federation;
   - GKE, or any Kubernetes cluster through a kubeconfig;
   - Docker Compose, or a plain command, on a server over SSH;
   - a container image pushed to GitHub Container Registry;
   - an empty workflow.

   Every template runs on pushes to the branch you name and has `workflow_dispatch`, so **Deploy** can start it.
2. **Edit:** the editor numbers the lines, indents with two spaces and keeps the indentation when you press Enter. **Changes** shows your edit against the file as you opened it. The file is checked as you type:
   - **Errors, which stop the save:** tabs in the indentation, no top-level `on:` or `jobs:`, a Google Cloud login through Workload Identity without `id-token: write`, and conflict markers.
   - **Warnings:** no `runs-on`, no `workflow_dispatch`, actions not pinned to a released version, and secrets passed to `echo`.
3. **Secrets and variables to create:** the template or Claude's draft lists the secrets and variables the file needs, with links to the repository's settings pages where you create them. wizmoni never sees or stores their values.
4. **Let Claude write it:** describe what the workflow should do. Claude reads the repository's top-level files, its existing workflows and the chosen server, and writes a complete file, with the secrets it needs and the setup steps. With a file open, describe a change instead: Claude edits the file, and the previous text is one click away. Pick the model and effort next to the button or under **Writing workflows** in [Claude in this project](11-assistant.md#claude-in-this-project).
5. **Send to GitHub:**
   - **Pull request**, the default: a new branch `wizmoni/<name>-<id>` is created from the target branch, the file is committed there, and a pull request opens for review.
   - **Direct commit:** the file is committed straight to the branch. If the file changed on the default branch after you opened it, saving stops instead of overwriting that change.
   - **Link to a server:** with a server chosen, saving also links the repository to it with this workflow, so its runs count as the server's deploys.

Sending workflows needs the configure role, and the token needs the **Workflows** permission (`workflow` scope on a classic token). Without it GitHub refuses the commit, and the page says so. Branch protection applies as usual: a protected branch takes the change only through a pull request.

## Pull requests

The **Pull requests** tab lists the pull requests of the linked repositories, read live from GitHub. **Open** shows the open ones. **Merged**, **Closed** and **All** go back through the history 30 per repository at a time, and **Older** and **Newer** turn the pages. Each row shows:

- the title and the author;
- the branches;
- the servers that deploy from the target branch;
- the risk from Claude's latest analysis, marked `*` when the analysis was made for an older commit;
- the time of the last update, or of the merge or the close for older ones.

Open a pull request to work on it. A merged or closed pull request opens read-only.

### The pull request page

| Section | What you see and do |
|---|---|
| **Merge readiness** | The checks on the head commit (Actions runs and commit statuses), each reviewer's latest review, and the requested reviewers. It also lists what blocks the merge: a draft, conflicts, failing checks, checks still running, changes requested, branch protection, or a branch behind its target. |
| **Where it lands** | Every linked server, whether a changed file reaches it through its code paths, and whether merging deploys it |
| **Impact analysis** | Claude's analysis of what the change does to the running system (see below) |
| **Your review** | Comment, Approve or Request changes, with inline comments |
| **Merge** | The merge method, a confirmation, and the merge itself |
| **After the merge** | The runs started by the merge commit, the deploys they made and each deploy's regression check, with **Deploy** buttons for the servers the change reached |
| **Conversation** | The description, reviews and comments, and a box for a new comment |
| **Files changed** | The diff of every file, with chips for the servers it reaches. Click a line number on the new side to start an inline comment. |

Viewers can see everything. Operators and above can comment, review, analyze and merge. Every comment, review and merge is written to the audit log.

### Claude's impact analysis

**Analyze with Claude** sends Claude:

- **The pull request:** its title, description, branches and size.
- **The diffs:** the files that reach servers come first. Each file is sent up to 12,000 characters, and all files together up to about 120,000. Files left out are listed by name, so Claude knows what it did not see.
- **The linked servers:** their branch, workflow, environment and code paths, which of them the change reaches, and which deploy on merge.
- **The traced endpoints:** the 60 busiest operations of the last 30 minutes from [Traces](28-traces.md), with calls per minute, p95 and error rate.
- **The current load:** the last hour's averages of the watched metrics of the servers the change reaches.
- **The live context:** the project's live context, as in every other analysis.

The analysis judges the effect on the running system, not code style. Its answer has these parts:

| Part | What it says |
|---|---|
| **Summary and risk** | What the change does at run time and where it lands, with an overall risk and the evidence behind it |
| **Servers** | The effect on each server the change reaches. Only servers of this project are kept. |
| **Endpoints** | Routes, RPC methods, queue subjects or jobs that are new, changed, removed, behave differently or cost more |
| **Possible slowdowns** | Concrete risks with the file and the evidence, such as a query inside a loop, a filter without an index, a bigger payload, a new synchronous call on a hot path, or lost caching |
| **Breaking or changed behaviour** | Contract changes that callers will notice, and which callers |
| **Deploy steps** | New environment variables, migrations and their order, rollback concerns |
| **Check before merging** | Tests or measurements that would prove the change safe |
| **Watch after the deploy** | Signals to look at in the first hour, and what normal looks like |
| **Draft review** | A suggested verdict, a review text and up to 10 inline comments. Comments on lines outside the diff are dropped. |

The analysis runs on the engine chosen in **Settings → Assistant**: the API key, your machine through the agent, or Claude Code. Every analysis is kept under **Insights → Analyses** as *Pull request impact*. When new commits arrive, the page marks the analysis as made for an older commit; press **Analyze again** to cover them.

**Use in my review** fills the review form with the draft:

- the suggested verdict becomes the review type;
- the text and the inline comments are copied.

Nothing is sent until you press the button. Change what you want first. The footer of the review then says *drafted with Claude*.

### Reviewing and commenting

- **Comment** leaves feedback, **Approve** approves the merge, and **Request changes** blocks it when branch protection requires reviews. GitHub does not let an account approve its own pull request, and GitHub's reason is shown when it refuses.
- **An inline comment** goes on one line of the new version of a file. GitHub accepts it only on lines that appear in the diff. The form warns about other lines and leaves them out when sending.
- **The box under Conversation** adds a plain comment to the pull request. Its button is **Comment**.

### Merging

- **Method:** **Squash and merge**, **Create a merge commit** or **Rebase and merge**.
- **What cannot be merged:** a draft, a closed or a conflicting pull request.
- **Other blockers:** failing or running checks, changes requested, branch protection, or a branch behind its target. Merging despite them needs an extra tick, and GitHub may still refuse. In that case the page shows GitHub's reason.
- **Head commit:** the merge names the head commit you saw. If someone pushed in the meantime, GitHub refuses the merge, and you review the new commit first.
- **Deploys:** before you confirm, the page names the servers whose deploy workflows will start, because the merge lands on their deploy branch. After the merge, **After the merge** follows the runs, the deploys and their regression checks.

### Resolving conflicts

When a pull request conflicts with its target branch, its **Merge** panel offers **Resolve the conflicts here**. The page does what `git merge <target>` would do on the pull request branch, but it shows each decision to you instead of leaving conflict markers in the files:

- **What it compares:** the common ancestor of the two branches, the pull request's side and the target's side. Files only one side changed are taken as they are, and files both sides changed in different places merge by themselves. What remains are your conflicts.
- **Step by step:** each conflict shows the pull request's lines and the target's lines side by side, with the unchanged lines around them. **Keep this** takes one side. **Keep both** puts both sides in, in the order you choose. **Write it myself** opens an editor with both sides to combine by hand. **Show the ancestor** shows the lines as they were before either change.
- **Whole file:** if you prefer, the file with Git's `<<<<<<<`, `=======` and `>>>>>>>` markers opens in the same editor. Saving waits until no marker is left.
- **Let Claude resolve:** Claude sees each conflict with the ancestor, both sides, a few lines around it and the pull request's description. For every conflict it proposes a resolution with its reasoning and confidence. Nothing is applied until you press **Use the suggestion** or **Apply every suggestion to the open conflicts**, and you can still change any choice afterwards. Pick the model and effort next to the button or under **Merge conflicts** in [Claude in this project](11-assistant.md#claude-in-this-project).
- **Saving:** **Commit the merge to the pull request** pushes one merge commit to the pull request branch, with the pull request's head and the target's head as its parents. Nothing is force-pushed, the target branch is not touched, and the checks run again on the new commit. If either branch moved while you were working, GitHub refuses the commit and the page asks you to reload.

Resolving conflicts needs the operate role, and the token needs **Contents: read and write**. Some cases stay with Git on your machine or GitHub's own editor, and the page names their files:

- a pull request from a fork, because the token cannot write to the fork;
- 300 changed files or more on either branch, or more than 40 files changed on both;
- binary files, files over 400 KB, submodules and symbolic links;
- a file renamed on one side, or deleted on one side and changed on the other.

## Regression watch

wizmoni watches every deploy on a server, whether it came from GitHub, the deploy API, the platform or a person:

1. It waits 2 minutes for the new version to settle.
2. It compares the next 30 minutes with the 30 minutes before the deploy.
3. The check runs 32 minutes after the deploy. Deploys up to 6 hours old are checked.

A metric counts as regressed only when it moves the wrong way by both margins below:

| Metric | Regressed when it |
|---|---|
| API p95 latency | rises 25% and at least 20 ms |
| API p99 latency | rises 30% and at least 40 ms |
| API mean latency | rises 25% and at least 10 ms |
| API error rate (5xx) | rises 50% and at least 0.5 points |
| API 4xx rate | rises 50% and at least 2 points |
| API traffic | drops 60% and at least 1 request per second |
| Health check or endpoint check: up | drops 2% and at least 0.02 |
| Health check or endpoint check: latency and p95 | rises 30% and at least 50 ms |
| CPU (platform or server) | rises 30% and at least 10 points |
| Memory (platform or server) | rises 25% and at least 10 points |
| Restarts | rise 50% and at least 0.5 |
| Worker backlog | rises 50% and at least 100 messages |
| Worker ack rate | drops 50% and at least 1 per second |
| PostgreSQL or Redis latency | rises 50% and at least 5 ms |

Each side of the deploy needs at least five data points. Metrics with fewer points are left out.

A check ends in one of these states:

| State | Meaning |
|---|---|
| **Clean** | No watched metric moved the wrong way beyond both margins |
| **Regressed** | At least one did |
| **No data** | No metric had enough points on both sides |
| **Superseded** | Another deploy reached the server within 32 minutes, so that deploy is checked instead |

A regression sends the *Deploy regression* notification with the metrics that changed. Its link opens the check on the Pipelines tab, with every metric before and after. The pull request page shows the checks of the deploys its merge made.

Treat a regression as a signal to look, not as a verdict. Traffic falling at the end of the working day, or a planned migration, can look like one.

## Safety

- **Changes only as commits:** wizmoni never touches secrets or environment rules. It writes files only when someone saves a workflow or commits a conflict resolution, and then as an ordinary commit: on a new branch with a pull request by default, never force-pushed, and refused by GitHub if the branch moved in the meantime.
- **Writes only on a button press:** wizmoni writes to GitHub only when someone presses Deploy, Approve, Reject, Cancel, Re-run, Comment, Review, Merge, Send to GitHub or Commit the merge. On its own, it only reads runs, logs and pull requests.
- **GitHub's rules still apply:** branch protection, required reviewers and environment rules work as before, and wizmoni cannot get around them.
- **Traceable:** every write goes to the audit log with the user's name. Every comment and review on GitHub ends with *Sent from wizmoni by <name>*.
- **The token:** it is encrypted at rest. If `AUTH_SECRET` changes, the token can no longer be read; replace it.
- **Roles:**
  - Viewers only read.
  - Operators also deploy, approve, review, analyze, merge, resolve conflicts and ask Claude about failed runs.
  - Admins also manage connections, repositories and links, and send workflows to GitHub.

## Limits

- Only GitHub is supported for now. The provider layer is ready for GitLab and Azure DevOps.
- wizmoni polls GitHub instead of receiving webhooks, so a new run shows up within 20 seconds to 2 minutes.
- **Open** shows the 50 most recently updated open pull requests of each repository. **Merged**, **Closed** and **All** read 30 per repository on each page.
- The workflow editor takes files up to 200 KB. Conflict resolution reads files up to 400 KB, and sends Claude up to about 120,000 characters of conflicts at a time; the page names the files left out.
- A pull request page reads up to 300 changed files and 100 reviews and comments of each kind.
- Claude sees only what is sent to it. Large pull requests are cut to the budget above, and the analysis says when a left-out file could matter.

## Example

1. **Linking.** The `acme/shop` monorepo deploys two servers:
   - **api-prod:** `services/api/**`, workflow `deploy.yml`, branch `main`, environment `production`
   - **worker-prod:** `services/worker/**`, same workflow, branch `release`
2. **A pull request.** A pull request into `main` changes `services/api/handlers/pay.go`. Its page shows that it reaches *api-prod* and deploys it on merge, and that *worker-prod* is not touched.
3. **The analysis.** **Analyze with Claude** returns *medium* risk:
   - `POST /pay` now calls the fraud service synchronously.
   - The endpoint's p95 is 180 ms today, and the call adds about 100 ms.
   - Claude suggests a timeout and a load test of `POST /pay` before merging.
   - Its draft review requests changes, with an inline comment on the new call.
4. **The review.** **Use in my review** fills the form. You shorten the text and send **Request changes**.
5. **The merge.** The author adds a timeout and a test. You analyze again, get *low*, approve, and **Squash and merge**.
6. **The deploy.** The *Deploy* workflow runs on `main` and waits for the `production` approval. You approve it under **Waiting for approval**, and a deploy marker lands on *api-prod*.
7. **The check.** 32 minutes later, **After the merge** shows the regression check:
   - *Clean*: p95 rose 8%, within range;
   - or *Regressed*, with the metric that moved, the notification already sent, and a rollback to decide on.

<!-- foot -->
← Previous: [Status page and mobile on-call](33-status-page-oncall.md) · [Documentation](README.md) · Next: [Job executions: Cloud Run jobs and Kubernetes CronJobs](35-executions.md) →
<!-- /foot -->
