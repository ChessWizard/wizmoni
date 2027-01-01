<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/34-delivery.md)
<!-- /nav -->

# Delivery: GitHub, pipelines, pull requests and deploys

**Operate → Delivery** follows a change from its pull request to the servers it runs on. You connect GitHub, link each repository to the servers it deploys, and manage the whole path from one place.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/delivery-en-dark.gif"><img alt="Pipelines, a deploy flow waiting for approval and environments compared side by side" src="../assets/delivery-en.gif"></picture>

What you can do here:

- see every CI/CD run and follow its logs live;
- ask Claude why a run failed, and turn its fix into a pull request;
- write and change GitHub Actions workflows, with templates or with Claude;
- start any workflow, such as a deploy, tests, a migration or a release, from a form built from its inputs, and follow it live as a pipeline graph;
- roll a server back to its previous deploy with one click, or let a flow do it when a deploy regresses;
- approve deployments that wait for a reviewer;
- review and merge pull requests with Claude's impact analysis, including the closed and merged ones;
- resolve merge conflicts step by step, or let Claude propose the resolution;
- watch every deploy for regressions;
- ship a release across several repositories and servers as one [release flow](#release-flows), in order or in parallel, with tests, checks and approvals between the deploys.

wizmoni does not build or deploy anything itself. It starts the GitHub Actions workflows you already have, and the secrets and deploy rights stay in GitHub.

## How the pieces fit

| Piece | What it is |
|---|---|
| **Connection** | A GitHub token, checked with GitHub and stored encrypted |
| **Repository** | A repository the token can see, added to the project |
| **Link** | A repository paired with a server. The link says which workflow deploys the server, from which branch and in which GitHub environment. For a monorepo, it also says which folders reach the server. |
| **Run** | A GitHub Actions workflow run, read from GitHub every 20 seconds to 2 minutes |
| **Deploy** | A successful run of a link's workflow on the link's branch, other than a pull request run. wizmoni writes it as a deploy marker on the server, with the source *GitHub Actions*. |
| **Regression check** | After a deploy and a warm-up, wizmoni compares the server's metrics after the deploy with those before it, and measures a suspected regression again before reporting it |

A change takes this path, and Delivery shows each step:

1. pull request
2. review
3. merge
4. workflow run on the deploy branch
5. deploy marker
6. regression check

The deploy marker also appears on the server's charts, as markers from other sources do.

## Connecting GitHub

Open **Delivery → Repositories → Connect a provider** and keep **GitHub** selected; only admins can do this. GitLab CI, Cloud Build and Argo CD connect from the same dialog, as [CI/CD providers](36-ci-cd-providers.md) explains. Give the connection a name you will recognize, such as the organization or the team that owns the token, and paste the token.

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
| Environments | Read and write, if you send values to a GitHub environment | The secrets and variables of a GitHub environment ([Environments and secrets](41-environments-secrets.md)) |
| Secrets, Variables | Read and write, if you send values to a whole repository | The secrets and variables of the repository |
| Administration | Read and write, if wizmoni should create GitHub environments or change their protection rules | Creating an environment and saving its rules |
| Dependabot alerts, Code scanning alerts, Secret scanning alerts | Read, if a [security scan](31-security.md#what-is-checked) should read them | The open security alerts of the repository |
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
- **Servers and their pipelines:** every link with its last deploy and last run. **Deploy** starts the link's workflow through `workflow_dispatch`. You choose the branch, fill in the inputs and confirm before it starts. **Roll back** deploys the version that ran before the current one again; see [Rolling back](#rolling-back).
- **Run a pipeline:** in the same panel, starts any workflow of a connected repository, not only a link's deploy workflow: tests, migrations, releases or anything else that declares `workflow_dispatch`. See [Starting workflows from wizmoni](#starting-workflows-from-wizmoni).
- **Regression watch:** see [Regression watch](#regression-watch).
- **Workflow runs:** filter by **All**, **In progress**, **Deploys** or **Failed**, and by repository and server. Click a run to see its jobs and steps. There, **Cancel run** stops it, **Re-run failed jobs** runs only the failed jobs again, and **Re-run** runs every job again.

### Live logs

A run's page shows its jobs and steps with the time each has taken so far, and refreshes every 4 seconds while the run is going. **Show the log** opens a job's log on the page; failed and running jobs open theirs by themselves.

A run with more than one job also shows **Pipeline flow**, a live graph of its jobs:

- **Order:** each column holds the jobs that can run together. wizmoni reads the `needs:` of every job from the workflow file at the run's commit, so a job sits to the right of the jobs it waits for, and arrows join them. Matrix jobs (`test (node 20)`) and jobs of reusable workflows (`deploy / migrate`) are placed with the job that defines them. A run without `needs:` shows its jobs in the order they started.
- **State:** the colour and icon of a box show the job's state; a running job pulses and the arrows into it move. A bar at the bottom of the box shows how many of its steps are done.
- **Hover** a job, or focus it with the keyboard, for a card with its live steps, their times, its runner and the jobs it waits for. The jobs it does not depend on fade out.
- **Click** a job to open its steps and live log in the list below and scroll to it.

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

### Starting workflows from wizmoni

**Run a pipeline** starts any workflow of a connected repository; **Deploy** starts a link's own workflow. Either way, the workflow must declare `workflow_dispatch`. Inputs are optional:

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

The dialog works in this order:

1. **Repository and workflow:** pick a repository, then one of its workflow files. A workflow that is disabled on GitHub is marked and cannot be started.
2. **Ref:** a branch, or for a link with a tag pattern a matching tag. wizmoni reads the workflow file on that ref, because its inputs can differ between branches. If the file there has no `workflow_dispatch`, the dialog says so and does not start it.
3. **Inputs:** a form built from the `inputs:` of that file. A `choice` input is a list of its options, a `boolean` a true/false switch, an `environment` input a list of the repository's environments, and a `number` a number field. Required inputs are marked and must be filled; the others show the workflow's default and send nothing unless you change them. If the file cannot be read as YAML, the dialog falls back to `key=value` lines and GitHub checks them.
4. **Confirm:** you tick the confirmation that names the workflow and the ref, then **Start**.

wizmoni checks the inputs again on the server before it calls GitHub. When GitHub says which run it started, the run opens at once with its live log and pipeline graph. When GitHub does not say, wizmoni looks for the new run among the workflow's latest runs; until it shows up, the list filtered to **In progress** shows it within a few seconds.

Starting a workflow needs the operate role, and every start goes to the audit log with its inputs.

### Rolling back

**Roll back**, on a link in **Servers and their pipelines**, deploys the version that ran before the current one again. wizmoni looks at the link's deploys, newest first, takes the one running now and finds the latest successful deploy of a different commit before it. The dialog shows both, with their run numbers, commits, authors and times, and **Roll back** re-runs that earlier deploy run on GitHub: the same commit, the same inputs and the same workflow file as then. Its approvals and protection rules apply again. It rolls back exactly the pair the dialog shows: if another deploy lands while the dialog is open, nothing runs, and the dialog shows the new pair to confirm again.

- GitHub re-runs a run only within 30 days of its start. For an older deploy the dialog says so; start the workflow on that version's tag or branch with **Deploy** instead.
- If the earlier run is still running, wait until it ends.
- A rollback needs the operate role and goes to the audit log.
- A flow can roll back on its own when the regression watch confirms a regression; see [Flows](08-flows.md#rolling-back-a-deploy-that-regressed).

### Releases deployed by tags

Many production workflows start when a version tag is pushed, not when a branch moves:

```yaml
on:
  push:
    tags: ['v*']
  workflow_dispatch:
```

GitHub records such a run under the tag's name (`v1.4.0`), not under a branch, so a link with only a branch never counts it as a deploy. Give the link a **Tag pattern** of `v*` and leave **Branch** empty:

- every successful run on a tag that matches is a deploy of the server, with its marker on the charts and its [regression check](#regression-watch);
- **Deploy** lists the matching tags, newest version first, above the branches, and starts the workflow on the tag you pick, so `github.ref_name` is the tag exactly as after a push;
- choosing a branch that is neither the link's branch nor a matching tag still starts the run, but wizmoni warns that it will not be a deploy of the server;
- a merged pull request does not deploy a tag-only server: its row under **Where it lands** says so, and the deploy comes with the next tag.

**Deploy** starts the workflow on an existing tag; it does not create one. Push the tag first (`git tag v1.4.1 && git push origin v1.4.1`), which starts the workflow by itself, or use **Deploy** to run a tag again.

## Workflows

**Workflows**, on a repository card or in the **Servers and their pipelines** panel, opens the workflow editor. There you write a new GitHub Actions workflow or change an existing one, and send it to GitHub.

1. **Start from:** pick the repository, then an existing file under `.github/workflows` or a new file. A new file can start from a template made for the server it will deploy:
   - a Cloud Run service, worker pool or job, through `gcloud` and Workload Identity Federation;
   - an ECS service or task definition, or a Lambda function, through a role in AWS that GitHub takes on without a stored key;
   - Azure Container Apps, a Container Apps job or App Service, through a federated sign-in to Azure without a stored secret;
   - GKE, EKS or AKS with the same sign-ins, or any Kubernetes cluster through a kubeconfig;
   - Docker Compose, or a plain command, on a server over SSH;
   - a container image pushed to GitHub Container Registry;
   - an empty workflow.

   Every template runs on pushes to the branch you name and has `workflow_dispatch`, so **Deploy** can start it.
2. **Edit:** the editor numbers the lines, indents with two spaces and keeps the indentation when you press Enter. **Changes** shows your edit against the file as you opened it. The file is checked as you type:
   - **Errors, which stop the save:** tabs in the indentation, no top-level `on:` or `jobs:`, a sign-in to Google Cloud, AWS or Azure without a stored key that lacks `id-token: write`, and conflict markers.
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
| **Your review** | Your line comments wait in a pending review, counted in a bar at the bottom of the page. **Finish review** there, or **Review** next to the tabs, sends it as a comment, an approval or a change request (see *Reviewing and commenting*). |
| **Merge** | The merge method, a confirmation, and the merge itself |
| **After the merge** | The runs started by the merge commit, the deploys they made and each deploy's regression check, with **Deploy** buttons for the servers the change reached |
| **Conversation** | The description, reviews and comments, and a box for a new comment |
| **Files changed** | A tab with the diff of every file, a file tree, chips for the servers each file reaches and the review threads. Click a line number, or the **+** beside a line, to comment on it. |
| **Code review** | A tab with Claude's review of the change for correctness (see *Claude's code review*) |

Viewers can see everything. Developers and above can comment, review, analyze and merge. Every comment, review and merge is written to the audit log.

### Claude's impact analysis

**Analyze with Claude** sends Claude:

- **The pull request:** its title, description, branches and size.
- **The diffs:** the files that reach servers come first. Each file is sent up to 60,000 characters, and all files together up to about 400,000; for a model with a smaller window wizmoni sends less. Files left out are listed by name, so Claude knows what it did not see.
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

**Use in my review** puts the draft into your pending review and opens the review dialog:

- the suggested verdict becomes the review type;
- the text becomes the summary;
- the inline comments become pending line comments, replacing those of an earlier draft.

Nothing is sent until you press the button in the dialog. Change what you want first. The footer of the review then says *drafted with Claude*.

### Reviewing and commenting

The pull request page has three tabs: **Overview** (readiness, where it lands, the impact analysis, merging and the conversation), **Files changed** and **Code review**. The address keeps the open tab, so a copied link opens the same view.

**Commenting on lines.** In **Files changed**:

- Click a line number, or the **+** that shows beside a line, and a comment box opens right under that line. Added and unchanged lines take the comment on the new version; a removed line takes it on the old version.
- To comment on several lines, click the first one and Shift-click the last. Both must be in the same hunk.
- **Write** and **Preview** switch between the text and its Markdown rendering. Ctrl+Enter (⌘+Enter on a Mac) adds the comment to your review, and Esc closes an empty box.
- **Add single comment** posts the comment to GitHub at once. **Start a review**, and then **Add review comment**, keeps it as a pending comment of your review instead. A pending comment stays under its line, where you can edit or remove it until you send the review.

**Sending your review.**

- Pending comments and the summary are kept in this browser until you send them. They survive a reload, but nothing reaches GitHub, and nobody else sees them, before you send.
- While a review is pending, a bar at the bottom of the page counts its comments. **Finish review** there, or **Review** next to the tabs, opens the dialog. There you choose **Comment**, **Approve** or **Request changes**, write the summary, check the line comments (click one to see it in the diff, or remove it) and send. **Request changes** needs a summary, and so does a comment without line comments. **Discard review** deletes the pending review from this browser.
- GitHub accepts line comments only on lines of the current diff. If new commits arrived after you started, the dialog says so, comments whose lines left the diff are left out when sending, and the result says how many.
- GitHub does not let an account approve its own pull request, and GitHub's reason is shown when it refuses.
- Every comment and review sent from wizmoni ends with a line naming you. A review that used Claude's text also says *drafted with Claude*.

**Threads.** Review comments already on the pull request appear under their lines as threads. **Reply** answers in the thread. **Resolve conversation** and **Reopen conversation** appear when GitHub lets the connected account do it. Resolved threads are folded. Outdated threads, written on lines that are no longer in the diff, are listed at the top of their file.

**Finding your way.**

- The file tree on the left shows each file's status, its open comments and whether you viewed it; click a file to go to it. On a phone, the **Files** button opens the tree.
- **All**, **Not viewed** and **With comments** filter the files, and the box next to them filters by path.
- **Viewed** folds a file and remembers its diff in this browser. If the file changes later, it opens again, marked *Changed since you viewed it*.
- Generated files, such as lock files, minified or built files and snapshots, start folded, and so do diffs of more than 400 changed lines; **Show the diff** opens them. A long diff shows its first 600 lines until you ask for the whole diff.
- The arrows in the toolbar, or n and p, step through open threads, pending comments and Claude's problems. j and k move to the next and the previous file, and v marks the file at the top as viewed. The keys work while no text box has the focus.

**Conversation.** The box under **Conversation** on the Overview tab adds a plain comment to the pull request; its button is **Comment**. A review comment listed there links to its line.

#### Claude's code review

**Review with Claude** on the **Code review** tab checks the change for correctness. It uses the model and effort set for *Pull request impact* under **Project settings → Claude**, unless you pick another one next to the button. Claude reads:

- **The pull request:** its title, description, branches and size.
- **The branches:** where the target branch is now, where this branch was cut from it, how many commits the target branch has gained since, and which files those commits changed.
- **The diff:** every changed file with old and new line numbers. Generated files are named but not sent.
- **The full new version** of up to 15 changed files.
- **The target branch's version** of up to 6 changed files that the target branch also changed after the cut.
- **Who still uses what was removed:** when the change deletes a function, class, type or constant, GitHub code search looks for other files that still use the name, and the lines around each use are sent. GitHub code search covers the default branch.

The answer is proportionate to the change; a small, clean change gets a short review. It has these parts:

| Part | What it says |
|---|---|
| **Summary** | What the pull request does and why, in a few plain sentences |
| **What changed** | Each part of the change, its files, what changed and what it is for |
| **Problems** | Only what breaks the build or produces an error: code that does not compile, a call that no longer fits, a runtime error on a normal path, data loss, a failing migration, a security hole, or a change that breaks a caller. Each comes with the line, the evidence from the code and a fix. |
| **Worth checking** | Up to 8 points that are not known to break anything but deserve a look, such as a behaviour change or a risky path without a test |

Style, naming and formatting are never reported.

- A problem on a changed line also shows as a marker on that line in **Files changed**.
- **Add as review comment** turns a problem or a point to check into a pending comment on its line, which you can edit before sending. **Add all problems to my review** does it for every problem. A problem that is not on a changed line cannot be a line comment; mention it in the summary.
- **Use as review summary** puts the summary, the changes, the problems and the points to check into the summary of your pending review.
- Nothing is posted until you send the review.
- When new commits arrive, the review is marked as made for an older commit, and its markers leave the diff; **Review again** covers the new commits. If a try cannot finish, wizmoni retries on its own with a lower effort or a shorter context, and says so.

The review runs on the engine chosen in **Settings → Assistant**. Every review is kept under **Insights → Analyses** as *Pull request code review*. Viewers can read the reviews; developers and above can run them.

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

wizmoni watches every deploy on a server, whether it came from GitHub, the deploy API, the platform or a person. With the default settings:

1. **Warm-up:** it skips the first 10 minutes after the deploy, while caches, connections and new instances warm up.
2. **Comparison:** it compares the next 30 minutes with the 30 minutes before the deploy, using the median of each metric, so a few outliers do not decide.
3. **Confirmation:** a metric that looks worse is measured again 30 minutes later, and the regression is reported only if it is still there.

The first result comes 40 minutes after the deploy, and a confirmed regression 70 minutes after it. Deploys up to 6 hours old are checked.

A metric counts as regressed only when all of these hold:

- it moves the wrong way by both margins in the table below: the relative change and the absolute change;
- the value after the deploy is outside the normal spread before it: higher than 90% of the values before it, or lower than 90% of them for a metric that is worse when it falls;
- it is still worse in the second half of the window, so a spike that settles while the new version warms up does not count;
- for latency, CPU, memory and worker backlog: traffic did not change by more than 50% across the deploy. These metrics follow the load, so when traffic doubles, a slower p95 says more about the traffic than about the code. Error rates, restarts and health checks are always compared.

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
| **Clean** | No watched metric regressed |
| **Confirming** | Some metrics looked worse; they are measured again at the time shown |
| **Regressed** | They were still worse in the confirmation window. The *Deploy regression* notification is sent now |
| **Recovered** | They looked worse at first but were back within the margins in the confirmation window. Nothing is sent |
| **Inconclusive** | Traffic changed too much to judge latency and resources fairly; error rates and health checks were clean |
| **No data** | No metric had enough points on both sides |
| **Superseded** | Another deploy reached the server before the check ended, so that deploy is checked instead |

Open a check to see every metric before and after the deploy, the confirmation value, and a note on the metrics that were not counted: *Traffic changed*, *Normal variation*, *Warm-up only* or *Back to normal*. The check also names the windows it compared and how much the traffic changed.

The *Deploy regression* notification links to the check on the Pipelines tab. The pull request page shows the checks of the deploys its merge made.

### Settings

**Settings** on the Regression watch panel sets the watch for every server of the project. Admins change it; others can read it.

- **Watch deploys for regressions:** turns the watch off and on for the project.
- **Warm-up:** 0 to 60 minutes skipped after a deploy. Raise it for services that need long to warm up, such as a JVM or a large cache.
- **Comparison window:** 10 to 120 minutes on each side of the deploy. A longer window hides short noise but reports later.
- **Confirmation delay:** 0 to 120 minutes before a suspected regression is measured again. 0 reports at once, without confirmation.
- **Traffic tolerance:** how much traffic may change, 10% to 500%, before latency and resources are no longer judged.
- **Watched metrics:** turn each metric off, or change its relative and absolute margins.

**Restore defaults** brings back the values above. Each check records the warm-up and window it used, so changing the settings does not rewrite earlier checks.

### Acting on a regression

Treat a regression as a signal to look, not as a verdict. A planned migration or a sudden change in user behaviour can look like one. When it is the code, **Roll back** on the server's link deploys the previous version; see [Rolling back](#rolling-back). To roll back without waiting for a person, create a flow with the trigger *On deploy regression* and the action *Roll back a deploy* set to *The deploy that caused the regression*; see [Flows](08-flows.md#rolling-back-a-deploy-that-regressed). Leave it in dry run until its recorded decisions look right.

## Release flows

The **Flow** tab ships a release that spans several repositories and servers as one run. A flow is a set of steps with an order you choose:

| Step | What it does | It passes when |
|---|---|---|
| Deploy | Starts the deploy workflow of a linked repository, on a branch or tag you set | the pipeline finishes successfully |
| Test | Runs one of the project's test scenarios | the test run passes |
| Check | Watches a resource: either the regression watch for its deploy, or that no new critical finding opens | the watch ends clean, or the minutes you set pass without a critical finding |
| Approval | Waits for a person to approve or reject | someone with the developer role approves |
| Wait | Pauses for the minutes you set | the time is up |

Each step lists the steps it **runs after**. Steps that don't depend on each other run at the same time, up to the flow's **steps at once** limit. The graph in the editor shows the result: one column for every stage, and arrows from each step to the steps that wait for it.

wizmoni starts the existing pipelines and watches them; it never runs a deploy command itself. Rolling back uses the same rerun as the **Roll back** button on a deploy.

### Viewing a flow

Pick a flow from the list on the right of the Flow tab to see it: its graph (or the topology of the servers it deploys to), its steps and its runs. Click a step, in the graph or in the step list, to open its details: what it deploys, tests or watches, the steps it waits for and the steps waiting for it, whether a failure stops the flow, and its time limit. **Previous** and **Next** move through the steps, and **Edit this step** opens the editor on that step.

### Designing a flow

Open **Delivery → Flow → New flow**. Add steps with the buttons above the step list. Each step is one row with its kind, stage, target and the steps it runs after; click it, or its box in the graph, to change it in its own window, where you also tick the steps it runs after. Changes to a step are kept when you close its window and saved with the flow. For each step you can also choose:

- **If it fails**: stop the flow (the default), or continue, for an optional step whose failure shouldn't stop the release;
- **Time limit**: a step that runs longer fails.

**On failure, roll back the deploys that already succeeded** rolls back every deploy step that finished before the step that stopped the flow.

Instead of building the steps by hand you can describe the release to Claude, for example *"migrate the database first, deploy both APIs in parallel, run the checkout test, wait for approval, then the web app"*. Claude uses only this project's deploy targets, test scenarios and dependencies. Steps it could not tie to something real are left out and listed. With steps already on the page, Claude changes the current flow instead of starting over. Check the result and save it.

### Checks before running

While you edit, and again before every run, wizmoni checks the flow:

- **Blocks the run**: a deploy target, scenario or resource that no longer exists, a link without a deploy workflow, a tag deploy with no tag set.
- **Asks for confirmation**: a service that goes out before something it uses (from the topology's relations), two deploys of the same repository at the same time, the same resource deployed twice, a target with open incidents, critical findings or a regression in the last day, and a pipeline that is already running in the repository.
- **Notes**: a deploy that nothing checks after it.

### What ships, and Claude's breakage analysis

The run dialog lists, for every deploy you selected, what it ships: the revision running now (from the last deploy wizmoni saw) and the one that goes out, the commits between them and the files they change. Files that usually need care are flagged: **Migration**, **API contract** (OpenAPI, protobuf, GraphQL), **Configuration**, **Dependencies**, **Infrastructure** and **Pipeline**. Comparing needs GitHub or GitLab; a service that was never deployed through wizmoni, or whose revision is already running, says so instead.

**Analyse with Claude** sends these changes, with their diffs, the flow's steps and the topology's dependencies between the services, to Claude, which looks for what could break between them: a column one service drops while another still reads it, a contract change shipped before its callers, a migration that has to run first, configuration that has to change with the code. It answers with a verdict (**Looks safe**, **Go with care** or **Risky**), each risk with the steps it concerns, advice on the order and what to check before and after. A risky verdict has to be confirmed before the run starts. The analysis uses the Claude model chosen for release flows in the project's Claude settings, and is kept with the project's analyses.

### Running and partial releases

**Run** opens a dialog listing the steps. Untick steps for a **partial release**: they are skipped, and the steps after them go ahead without them. The dialog shows the checks for exactly the steps you chose; when there are warnings, confirm that you have read them.

The run view updates live. The graph colours each step by its state, the arrows into a running step move, and the list below links each deploy to its pipeline and each test to its run. Approval steps show **Approve** and **Reject** to developers, and wizmoni sends a notification when one is waiting. **Cancel run** stops the steps that have not finished, and can also stop the deploy pipelines that are running at that moment. Deploys that already finished are not rolled back by a cancel. A deploy that was being sent at the moment of the cancel is not started, and one that got out anyway is stopped and noted in the audit log. When a step stops the run, approvals still waiting and waits still counting are closed with it, so the run ends at once.

When a run ends, wizmoni records it in the audit log and notifies the project, as for a deploy.

### Topology view and failure diagnosis

**Steps | Topology** switches a flow, or a run, between the step graph and a topology view: one card per service the release touches, laid out like the project's topology map when every service has a saved position there, otherwise by dependency, with arrows for which service uses which. Each card shows the steps on that service and takes the colour of the most urgent one, so a running release can be followed service by service. Drag to move around, use Ctrl or ⌘ with the scroll wheel or the buttons to zoom, and click a card to open its step.

When a run fails, **Why did it fail?** on the run asks Claude to read the evidence of every failed step: the deploy pipeline's failed job logs and what changed since the last green run, the test run's result, the regression check and the findings opened during the run. It answers with the step that stopped the release, what kind of failure it was and why, what to do next in order, whether running the flow again is safe, and what to roll back when some services already shipped.

### Scheduled deploys

The **Schedules** panel on the Flow tab runs releases by themselves, for example every night when traffic is low. A schedule runs one of two things:

- **A release flow**, whole or only the steps you leave ticked (a partial release);
- **A project release**: you tick the services to deploy, and wizmoni orders them by the topology's dependencies, so what a service uses goes out first and the rest go in parallel. With **Watch each service for regressions** on, every deploy is followed by a regression check before the services that depend on it go out. The editor shows the order and the checks before you save.

For the time, choose **Repeat** with a cron expression (the presets cover every night at 02:00, weeknights at 22:00, Sundays at 03:00 and every hour) in a time zone, or **Once** at a date and time. The editor lists the next runs. When clocks change, a time that repeats as they go back runs once, and one that is skipped as they go forward runs right after the change. A flow that is still running is never started a second time: a schedule that fires meanwhile is recorded as skipped.

A scheduled run accepts the checks' warnings on its own, because nobody is there to confirm them, but it does not run, and you are notified, when:

- a check blocks it, such as a deploy target that no longer exists;
- **Skip the run when a service it deploys has an open incident** is on and one has;
- the schedule's previous run is still going;
- it would start more than an hour late, for example because wizmoni was stopped at that time.

A one-time schedule turns itself off after it fires. Each schedule shows its next run and the result of its last one, with a link to that run. When you describe a release to Claude with a time in it, such as *"every night at 2 Istanbul time"*, Claude proposes the schedule too, and saving the flow creates it unless you untick it.

### Releases in the assistant and on Slack

The assistant knows the project's release flows: their steps, recent runs with the steps that failed and why, the Claude diagnosis of a failed run, and the deploy schedules with their next run. Ask it what goes out tonight, why yesterday's release failed or which flows touch a service. [Bots](38-bots.md) answer the same when they may read **Release flows** of the project.

## Safety

- **Changes only as commits:** wizmoni never touches secrets or environment rules. It writes files only when someone saves a workflow or commits a conflict resolution, and then as an ordinary commit: on a new branch with a pull request by default, never force-pushed, and refused by GitHub if the branch moved in the meantime.
- **Writes only on a button press or a flow you set up:** wizmoni writes to GitHub only when someone presses Run a pipeline, Deploy, Roll back, Approve, Reject, Cancel, Re-run, Comment, Review, Merge, Send to GitHub or Commit the merge, or when a flow that an admin set up and took out of dry run starts a pipeline or rolls a deploy back. On its own, it only reads runs, logs and pull requests.
- **GitHub's rules still apply:** branch protection, required reviewers and environment rules work as before, and wizmoni cannot get around them.
- **Traceable:** every write goes to the audit log with the user's name. Every comment and review on GitHub ends with *Sent from wizmoni by <name>*.
- **The token:** it is encrypted at rest. If `AUTH_SECRET` changes, the token can no longer be read; replace it.
- **Roles:**
  - Viewers only read.
  - Developers also start workflows, deploy, roll back, approve, review, analyze, merge, resolve conflicts and ask Claude about failed runs.
  - Admins also manage connections, repositories and links, send workflows to GitHub and change the regression watch settings.

## Limits

- Pipelines, deploys and rollbacks also work with GitLab CI, Google Cloud Build and Argo CD; see [CI/CD providers](36-ci-cd-providers.md). Pull requests, the workflow editor and conflict resolution are GitHub only.
- wizmoni polls GitHub instead of receiving webhooks, so a new run shows up within 20 seconds to 2 minutes.
- **Open** shows the 50 most recently updated open pull requests of each repository. **Merged**, **Closed** and **All** read 30 per repository on each page.
- The workflow editor takes files up to 200 KB. Conflict resolution reads files up to 400 KB, and sends Claude up to about 300,000 characters of conflicts at a time; the page names the files left out.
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
4. **The review.** **Use in my review** opens the review dialog with the draft. You shorten the summary and send **Request changes**.
5. **The merge.** The author adds a timeout and a test. You analyze again, get *low*, approve, and **Squash and merge**.
6. **The deploy.** The *Deploy* workflow runs on `main` and waits for the `production` approval. You approve it under **Waiting for approval**, and a deploy marker lands on *api-prod*.
7. **The check.** 40 minutes later, **After the merge** shows the regression check:
   - *Clean*: p95 rose 8%, within range;
   - or *Confirming*: p95 rose 70% with the same traffic. 30 minutes later it is either *Recovered*, because it was only the warm-up, or *Regressed*, with the metric that moved and the notification sent.
8. **The rollback.** On *Regressed*, **Roll back** on *api-prod* re-runs the previous deploy run. With a flow on *On deploy regression* that rolls back *The deploy that caused the regression*, it happens without anyone pressing the button, and the flow's run records why.

<!-- foot -->
← Previous: [Status page and mobile on-call](33-status-page-oncall.md) · [Documentation](README.md) · Next: [Job executions: cloud jobs and Kubernetes CronJobs](35-executions.md) →
<!-- /foot -->
