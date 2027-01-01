<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/41-environments-secrets.md)
<!-- /nav -->

# Environments and secrets

Keep the settings and secrets of every environment (production, staging, test and so on) in one place, see how they differ, and send them where they are needed: GitHub, GitLab, Cloud Run, AWS, Azure, Kubernetes, Docker or a `.env` file on a server. Secrets stay encrypted in wizmoni or in a store your team already uses, every change keeps its history, and nothing leaves wizmoni before you have seen what would change.

The page is under **Operate → Environments** in a project.

## How it works

| Word | What it is |
|---|---|
| Environment | A named set of values, such as *Production*, with a kind: development, test, preview, staging or production |
| Value | A name and what it holds: a plain **variable** or a **secret** |
| Target | A place that receives the values of one environment |
| Delivery | One sending of values to one target: what was added, changed and removed |
| Secret store | Where the secrets themselves are kept: in wizmoni, in the secret store of a cloud or in Vault |

1. **Create an environment** and check its kind, which wizmoni reads from the name. It starts empty or with the values of another one.
2. **Add its values**: one by one, from a `.env` file, from another environment, or from a place that already has them.
3. **Add a target** and choose which values it gets. Adding a target sends nothing.
4. **Preview and send.** wizmoni reads what the target has now, shows the difference and sends only that.

## Values

Every value has a kind. wizmoni guesses it from the name and the value while you type, and the form explains the kind: where such a value should live and how to change it without an outage.

| Kind | For | How it is treated | Reminder |
|---|---|---|---|
| Setting | A port, a log level, a public address | A plain variable. Everyone who can open the page sees it | — |
| Password | The password of a database, a cache or an account your own systems check | A secret everywhere | 90 days |
| Connection address | An address that carries its own user and password, such as `postgres://user:password@host/db` | The whole address is a secret; the list shows only the scheme, the server and the database name | 90 days |
| API key | A key from another company | A secret; give each environment its own | 90 days |
| Signing key | A random key that signs sessions, cookies or tokens | A secret; send it to all targets together | 180 days |
| Certificate or key file | A certificate, a private key or a service account file | A secret with several lines, kept line for line; a file variable at GitLab | Its end date, which wizmoni reads from the certificate |
| Pipelines only | A key that only build and deploy pipelines need | A secret for GitHub or GitLab; wizmoni warns when it would reach a running service | 90 days |

The reminder is a suggestion you can change or turn off; when it is due, the value is marked **Time for a new value**. **Generate** makes a random password or key in your browser.

### What wizmoni points out

Each value is checked when it is saved, and the list marks what needs a look (**To check**):

- a name that has no value yet (**Waits for a value**);
- a secret stored as a plain setting;
- a test key in production, or a live key anywhere else;
- the same secret in production and in another environment;
- an example value such as `changeme`, or a secret with fewer than 16 characters;
- an address that points to `localhost` in staging or production;
- a space at the start or end, quotes around the value, or nothing in it;
- a value that has expired, ends within 14 days or is due for a new value.

Keys of well-known providers (Stripe, GitHub, GitLab, Slack, AWS, Google, Anthropic, OpenAI, SendGrid, npm, Docker Hub and Vault) are recognised by their format. No provider is contacted.

### Importing a `.env` file

**Import** takes a pasted text or a file. It is read in your browser: you see every name with the kind wizmoni suggests and what importing it would do here, choose what to take, and only then is anything saved. Values that already exist stay as they are unless you tick **Also replace values that already exist**; a replaced value takes the kind you chose in the list.

The download button beside the filters goes the other way: a `.env.example` for your repository, with every name and note, the plain settings with their values and the secrets left empty.

### Starting from another environment

Choose another environment under **Values to start with** when you create one, or later under **Import → Another environment**. Settings arrive with their values. Of the secrets only the names arrive, marked **Waits for a value**, so that each environment gets passwords and keys of its own. A name that waits is not sent to any target.

Tick **Copy the secrets with their values too** when both environments really share them. When the other environment asks for approval, only someone who may change its protection can do that.

### Comparing environments

**Compare** puts the environments side by side: which names are missing where, and which values differ. Secrets are compared by a fingerprint, so you see that two environments share a secret without seeing the secret. The **+** at a missing name opens the form with the kind, the note and, for a plain setting, the value from the other environment.

### History

Every saved value is a version with who changed it and when. **Bring back** makes an earlier version the current one again, and **Erase this version** removes what an old version held. A deleted value goes away with its history; **Choose** above the list marks several to delete them together. An environment holds up to 500 values of up to 48 KB each.

## Seeing a secret

Secrets are never shown on the page, not even to owners. If your team needs it, **Allow showing secrets** in the environment's settings turns it on for that environment:

- only people with **Configure** on Secrets can do it, one value at a time, after typing their own password;
- the value is hidden again after 30 seconds;
- every look and every wrong password is written to the audit log, and five wrong passwords lock it for 15 minutes.

Someone who signs in only with single sign-on has no password in wizmoni, so they cannot show a value until an admin sets one for them.

## Targets

| Target | What it receives | What wizmoni does | What it needs |
|---|---|---|---|
| GitHub | Secrets and variables for GitHub Actions, in one GitHub environment (recommended) or for the whole repository | Seals each secret with GitHub's public key before it leaves wizmoni; creates the GitHub environment at the first delivery when it is missing | A connected repository ([Delivery](34-delivery.md)) whose token has the permissions below |
| GitLab | CI/CD variables with an environment scope | Masks secrets in job logs where GitLab allows it; can give them only to protected branches and tags | A connected GitLab project whose token has the `api` scope and the Maintainer role |
| Cloud Run | The variables of a service, a job or a worker pool | Changes only the variables of the container; secrets go through Secret Manager and the service gets a reference | A Cloud Run resource whose Google Cloud connection may deploy the service and has `roles/secretmanager.admin` |
| Amazon ECS | The variables of a service or a scheduled task | Registers a new revision of the task definition; a service rolls to it at once. Secrets go through Secrets Manager or Parameter Store and the definition gets their address | An ECS resource whose AWS connection has the rights of **Scale, deploy and run**, and those of **Keep secrets** for the secrets |
| AWS Lambda | The variables of a function | Changes the function's variables, and publishes a new version for an alias when you want that | A Lambda resource whose AWS connection has the rights of **Scale, deploy and run** |
| Azure Container Apps | The variables of an app or a job | Creates a new revision; a secret becomes a secret of the app, or a link to Key Vault | A Container Apps resource whose Azure connection has the rights of **Scale, deploy and run** |
| Azure App Service | The app settings of an app, a function app or a slot | Changes only the settings you send; Azure restarts the app | An App Service resource whose Azure connection has the rights of **Scale, deploy and run** |
| Kubernetes | A Secret and a ConfigMap of its own for a workload | Connects both to the workload (`envFrom`) and restarts its pods one after another | A Kubernetes resource whose account may `get`, `create` and `patch` secrets and config maps, and `get` and `patch` the workload |
| Docker | The variables of a container | Starts a new container with the same settings and stops the old one, because a running container's variables cannot change | A Docker resource |
| `.env` file on a server | Lines in a file, for Docker Compose, systemd or a shell script | Changes only its own lines over SSH and replaces the file in one step | An SSH key and a user that may write the file |
| Customer's server | The settings of your product on a server with [remote access](44-remote-access.md#settings) | The script on the server writes them, restarts what changed and returns to the old settings when a service does not come back healthy | The server added as a resource, and the customer's `settings` permission |

A target gets everything in the environment, including values you add later, or only the ones you choose. **Send secrets too** can be turned off, so that a target gets plain variables only. **Remove what is deleted here** takes a value away from the target after you delete it in wizmoni; only values that wizmoni sent are ever removed.

### What happens when you send

1. **Preview and send** reads the target and lists what will be added, changed or removed and why. Values are never shown there, only names.
2. Cloud Run and Kubernetes check the change themselves first, so a mistake shows before anything changes. For AWS and Azure, wizmoni checks it against what is there now. Secrets that are not in Secret Manager or Secrets Manager yet are the exception: nobody can check them beforehand, and the preview says so.
3. **Send** writes only the differences. A running service restarts to read them.
4. **Deliveries** keeps who sent what, when and with which result, again without values.

Values at the target that are not managed here are left alone. **Manage them here** brings them into the environment without changing the target, after an approval if the environment asks for one; GitHub's secrets and hidden GitLab variables cannot be read back, so add those by hand.

wizmoni compares every target with what it sent once an hour. When someone changed a value by hand, the target shows **Changed outside** with the names, and the project gets the notification *Values changed outside wizmoni* ([Notifications](10-notifications.md)).

### Notes for each target

**GitHub.** A fine-grained token needs these repository permissions for the values:

| Permission | Access | Used for |
|---|---|---|
| Environments | Read and write | Secrets and variables of a GitHub environment |
| Secrets, Variables | Read and write | Secrets and variables of the whole repository |
| Actions | Read | Listing the repository's environments |
| Administration | Read and write | Creating an environment and saving its protection rules |

**Protection rules** on a GitHub target shows and changes the rules of its GitHub environment: how long a deploy waits, whether people may approve their own deploys and which branches may deploy. The people who approve are chosen at GitHub and stay as they are.

**Cloud Run.** **Through Secret Manager** is the default. When the environment keeps its secrets in Google Secret Manager, the service refers to those; otherwise wizmoni writes them into Secret Manager in the service's own project. The service account the service runs as must be allowed to read them (`roles/secretmanager.secretAccessor`). **As plain text** needs no Secret Manager, but everyone who can open the service in Google Cloud can read the values. A delivery creates a new revision; if traffic is fixed to an older one, the preview says so.

**ECS.** **Through Secrets Manager** is the default. The task's *execution role* must be allowed to read the secrets: `secretsmanager:GetSecretValue` or `ssm:GetParameters`, and `kms:Decrypt` with a key of your own. A schedule that names a fixed revision of the task keeps starting the old one, and the preview says so.

**Lambda.** Lambda cannot refer to a secret kept elsewhere: whoever may open the function's settings can read its variables. All of them together may take up to 4 KB. A published version keeps the variables it was published with. If the resource names an alias, wizmoni can publish a new version and point the alias at it.

**Container Apps and App Service.** When the environment keeps its secrets in Azure Key Vault, the app can get a link instead of the value. Its managed identity then needs the role *Key Vault Secrets User* on the vault.

**Docker.** The new container keeps the image, ports, volumes, networks and every other setting. If it does not stay up or its health check fails, wizmoni removes it and starts the old one again. By default the old container is kept, stopped, so you can go back by hand; one that Docker Compose manages is removed instead. For such a container, change the compose or `.env` file as well, or use the `.env` file target instead: the next `docker compose up` brings the compose file's values back. wizmoni cannot replace the container it runs in.

**`.env` file.** wizmoni asks the server for its host key and you confirm it; after that it accepts no other key. Use an SSH key without a passphrase for a user that may write this file and little else. The file keeps its owner and its rights, and a new file can be read only by its owner. Comments and lines that wizmoni did not write stay. The service reads the file the next time it starts.

## Approvals

Turn on **Ask for approval** for the environments that matter, usually production. Every change and every delivery then waits until another person with **Configure** on Secrets approves it under **Approvals**:

- The request shows who asks, which names it touches, every plain setting with its current and its new value, whether existing values are replaced, and the note they wrote. The secrets in it are kept encrypted and erased once the request is decided.
- You cannot approve your own change, unless you are the only person in the project who may approve.
- Approving applies the change at once.
- An owner can skip the approval by writing a reason, which goes to the audit log.

A waiting request sends the notification *Secret change waits for approval*.

## Secret stores

Plain variables always stay in wizmoni. Secrets stay there too unless you connect a store and choose it in the environment's settings:

| Store | Where a secret lives | What it needs |
|---|---|---|
| wizmoni (built in) | In wizmoni's database, encrypted with AES-256-GCM and `AUTH_SECRET` | Nothing |
| Google Secret Manager | One secret per value, named `<prefix><environment>-<NAME>`, with a version for every change | A Google Cloud connection with `roles/secretmanager.admin` in the project |
| AWS Secrets Manager | One secret per value, named `<prefix><environment>/<NAME>`, with a version for every change | An AWS connection with the rights of **Keep secrets** ([The rights a connection needs](48-clouds.md#the-rights-a-connection-needs)). AWS bills each secret by the month |
| AWS Parameter Store | One encrypted parameter per value (*SecureString*) | The same rights. Free up to 4 KB; a longer value becomes an advanced parameter, which AWS bills |
| Azure Key Vault | One secret per value, with a version for every change | An Azure connection with the role *Key Vault Secrets Officer* on the vault, and a vault that uses Azure role-based access control |
| HashiCorp Vault, OpenBao | One document per environment, `<path>/<environment>`, in a key/value engine of version 2 | A token or an AppRole that may create, read and update below the path |

For Vault, a policy like this is enough for the mount `secret` and the path `wizmoni`:

```hcl
path "secret/data/wizmoni/*" {
  capabilities = ["create", "read", "update"]
}
```

With an encryption key of your own in AWS, the connection also needs `kms:Decrypt` and `kms:GenerateDataKey`. What wizmoni deletes in Secrets Manager can be brought back for 30 days, in Key Vault for as long as the vault keeps deleted secrets.

wizmoni checks a store before it saves the connection. Choosing another store copies the current value of every secret into it; older versions stay where they were written. When someone changes a secret in the store itself, wizmoni takes the new value over the next time it reads it, as a new version.

## Servers that fetch values themselves

Instead of sending values to a server, you can let the server fetch them when it starts. Under **Store and keys**, **New key** makes a key that opens one environment, only for reading. It can be limited to some values, to the addresses it may be used from and to a number of days, and it can be revoked at any time. wizmoni keeps only its fingerprint, so copy it when it is shown.

```bash
umask 077 && curl -fsS -H "Authorization: Bearer $WIZMONI_ENV_KEY" "https://wizmoni.example.com/api/env/pull?format=dotenv" -o .env
```

The page writes this command with your address: the one in `WIZMONI_URL`, or the one you opened wizmoni with. **Try the address** asks it the way a server does and says whether wizmoni answers there, or a web server or a sign-in page in front of it.

| `format` | Gives |
|---|---|
| `dotenv` | A `.env` file for Docker Compose, systemd and most frameworks |
| `docker` | A file for `docker run --env-file`; values with several lines do not fit in it |
| `shell` | `export` lines to load at the top of a start script |
| `json` | One JSON object of names and values |

The answer carries an `ETag`: sent back as `If-None-Match`, it returns 304 while nothing has changed. If wizmoni cannot be reached, the command fails and the earlier file stays. Every fetch that returns values is written to the audit log with the key and the address. A revoked, expired or misplaced key that is refused is noted there too, at most once every ten minutes per address.

## Who may do what

Two areas decide it ([Roles](12-settings-security.md#roles-and-permissions)): **Environments** for plain variables and targets, and **Secrets** for everything secret.

| Level | Environments | Secrets |
|---|---|---|
| View | Open the page: plain variables, targets, deliveries and requests | See the names of secrets, their age, warnings and versions, never the values |
| Operate | Add, change and delete plain variables; send to targets | Add, renew, import and bring back secrets; send them to targets |
| Configure | Create, change and delete environments and targets; GitHub protection rules | Show a value, delete secrets and erase versions, connect a store, make keys for servers, approve requests, and change an environment's approval, showing and store settings |

Sending to Cloud Run, Kubernetes, Docker or a customer's server restarts a service, so it also needs **Operate** on Resources. Owners and admins start with everything, developers operate both areas, and editors, support and viewers do not see the page.

The assistant can answer questions such as "which secrets are missing in staging?" or "what is due for a new value?". It sees names, warnings, targets and waiting requests within the person's access, and never a value, not even a plain one.

## If something goes wrong

| What you see | What to do |
|---|---|
| *The target does not accept some of the names* | GitHub refuses names that start with `GITHUB_`; Cloud Run sets `PORT` and the `K_…` names itself. Rename the value, or leave it out of the target |
| *The new container did not stay up, so the old one is running again* | Nothing changed. Read the container's logs, correct the value and send again |
| *The workload also sets these names itself* | A Kubernetes workload's own `env` wins over the Secret and the ConfigMap. Remove the name from the workload |
| Google refuses a new revision because of a secret | Give the service's own service account the role `roles/secretmanager.secretAccessor` |
| New ECS tasks stop with `ResourceInitializationError` | The execution role may not read the secret. Give it the rights above |
| An Azure app does not start, or shows `@Microsoft.KeyVault(…)` as the value | Its managed identity may not read the vault. Give it the role *Key Vault Secrets User* |
| GitHub answers 403 | The token lacks one of the permissions above |
| *Something in front of wizmoni answered instead of it* | A server that fetches its values gets the page of nginx or of a sign-in service. Pass every address under wizmoni's path on to it ([Under a path, behind nginx](15-docker.md#under-a-path-behind-nginx)), and leave `/api/env/pull` out of an extra sign-in: it accepts nobody without a key |
| *No answer came from the server* | The connection broke, or something in front of wizmoni answered in its place. What you entered stays in the form: check the connection, or sign in again in another tab, and press the button once more |
| *The saved value cannot be read* | `AUTH_SECRET` has changed since the value was saved. Bring the earlier one back, or enter the values again |

## Example: production and staging of a shop

1. Create **Staging** and **Production**. For Production, turn on **Ask for approval**.
2. In Staging, choose **Import a .env file** and paste the file the team uses today. wizmoni tells secrets and settings apart; correct a kind where it guessed wrong.
3. Repeat it for Production. **Compare** now shows the names Production lacks and warns that both environments use the same `SESSION_SECRET`. Generate a new one for Staging.
4. Add a **GitHub** target for each environment, so that only jobs that name it get its values, and a **Cloud Run** target for the API.
5. **Preview and send.** Staging goes out at once; Production waits in **Approvals** until a colleague approves it.
6. Ninety days later the payment key is marked **Time for a new value**. Create a second key at the provider, save it here, send it, and delete the old key once requests succeed.

<!-- foot -->
← Previous: [Semantic search](40-semantic-search.md) · [Documentation](README.md) · Next: [WhatsApp flows](42-whatsapp-flows.md) →
<!-- /foot -->
