<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/43-onprem.md)
<!-- /nav -->

# On-premises customers

Some customers run your product on their own servers, where you cannot reach it. wizmoni manages those installations: it issues their licences, offers each customer the right version, tells them about it and shows what runs where. It never opens a connection to a customer's server: the servers connect to it. When a customer also wants you to see and operate their server, they can open [remote access](44-remote-access.md).

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/onprem-en-dark.gif"><img alt="Releases, the installations of four customers, one customer's licence and upgrades, and remote access" src="../assets/onprem-en.gif"></picture>

The pages are **Operate → On-prem** in a project whose type is on-premises or hybrid, and **Products** in the console menu.

## How it works

| Word | What it is |
|---|---|
| Product | What you deliver: its releases, licence plans and signing keys. All its customers share it |
| Installation | The product at one customer: one project, with one server or several that work as one system |
| Licence | A signed file that says who may use the product, until when and within which limits |
| Release | One version of the product: its images, files and upgrade steps, signed in your CI |
| Script on the servers | One shell script that does the work on the customer's servers. You choose its name; the examples here use `onprem.sh` |

1. **Add the product** under **Products**. Create its licence key, add your release key and define the plans.
2. **Create a project for each customer** with the type on-premises or hybrid, and set up the installation in it.
3. **Issue the licence.**
4. **Connect the servers** with a one-time code, or prepare them with a file when their network is closed.
5. **Publish a release** from your CI, open it to pilot customers first and then to everyone.
6. **The customer upgrades** with one command, or approves a time at which the servers do it by themselves.

The servers ask and wizmoni answers. Every five minutes a connected server opens an HTTPS connection to your address, says which version it runs and how it is, and gets back a renewed licence, the version it may install and any upgrade the customer has approved. No port is opened at the customer, and wizmoni holds no password of their servers. If the connection is down for a while, nothing stops: each server checks its licence by itself.

## What the customer's servers can reach

Customers differ in what they allow. Choose it in the installation's settings; the pages then show only what works there.

| | Reach wizmoni | Reach only the image registry | Closed network |
|---|---|---|---|
| Outbound access to allow (HTTPS) | Your wizmoni address and the image registry | The image registry | None |
| Version and health | Reported every five minutes | A report file, or entered by hand | A report file, or entered by hand |
| Licence renewal | Taken by the servers | A file you send | A file you send |
| New versions | Downloaded by the servers | A signed package | A signed package with the images in it |
| Upgrades started from here | In a window the customer approved | Not possible | Not possible |
| [Remote access](44-remote-access.md) | When the customer opens it | Not possible | Not possible |

The licence, the signatures and the upgrade command are the same in all three, and none of them needs an incoming port.

## Setting up a product

**Products → New product** asks for the name customers see and how many release lines you support. With 2, the two newest lines (such as 1.6.x and 1.7.x) count as supported, and installations on an older one are marked **Not supported**.

### Keys

| Key | Signs | Private key | Public key |
|---|---|---|---|
| Licence key | Licences, in wizmoni | In wizmoni (encrypted), Google Secret Manager or Vault, as you choose ([Secret stores](41-environments-secrets.md#secret-stores)) | On the servers and in your product |
| Release key | Releases, in your CI | Only in your CI. wizmoni never asks for it | On the servers and in wizmoni |

The two are separate on purpose. Someone who gets into wizmoni still cannot make a customer's server install anything, because servers refuse a release your CI did not sign.

Make the release key on your own computer with the release script, which **Products → Keys** lets you download:

```bash
sh onprem-release.sh keygen --out release-key.pem
```

Store `release-key.pem` as `RELEASE_KEY` in the secrets of your CI, and add `release-key.pub.pem` under **Release keys**.

**A new licence key.** **New key** creates the next one, which waits while the servers learn its public half. **Activate** makes it sign new licences; the old one stays accepted. Retire the old one when no active licence is signed with it any more. Add the new public key to your product before you activate it.

**A new release key.** Add it in wizmoni and publish a release that is still signed with the old key and carries the new one: `prepare … --add-key new-key.pub.pem`. Sign with the new key once every customer has installed that release, then retire the old one. A server keeps trusting a key it has learned, so if a private key leaks, also remove that key's file from `.onprem/keys/release`, below the product's folder on every server.

### Licence plans

A plan fills in a licence for you: its length, the right to updates, the number of servers, the limits and the features. Changing a plan does not change licences that were already issued.

### Image registry

This decides how servers sign in to download your images:

| Choice | What a server gets | What it needs |
|---|---|---|
| wizmoni gives no login | Nothing | Public images, or a login the customer already has |
| Google Artifact Registry | A login that lasts one hour, made when the server needs it | A service account with `roles/artifactregistry.reader`, and a Google Cloud connection that has `roles/iam.serviceAccountTokenCreator` on that account |
| Amazon ECR | A login that can only read images, made when the server needs it. AWS ends it after 12 hours | A reader role with the policy `AmazonEC2ContainerRegistryPullOnly`, and an AWS connection that may take on that role (`sts:AssumeRole`) |
| Azure Container Registry | A login that lasts three hours, made when the server needs it | An Azure connection that has only the role `AcrPull` on the registry; with one that may also write, wizmoni gives no login |
| Fixed user name and password | The same login for every server | An account that can only read |

In AWS, the reader role also has to trust the user or role of the connection. Its trust policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Principal": { "AWS": "arn:aws:iam::111122223333:user/wizmoni" }, "Action": "sts:AssumeRole" }]
}
```

In Azure, a server gets the rights of the connection itself. Create an application of its own for it, and do not use the one wizmoni manages your resources with.

When you save, wizmoni makes such a login once and tells you if the registry gives none.

Access to the images follows the licence: a server whose licence has ended or was withdrawn gets no login. For servers that reach the registry but not wizmoni, **Registry login** on the **Servers** tab makes a login for you to pass on.

### Address for customer servers

Give the servers a domain that leads only to `/api/onprem/` and keep the console private. With Caddy in front of wizmoni:

```caddyfile
updates.example.com {
	handle /api/onprem/* {
		reverse_proxy 127.0.0.1:3200
	}
	handle {
		respond 404
	}
}
```

Enter `https://updates.example.com` in the product's settings, under **Address for customer servers**. All products share it.

### The script on the servers

One shell script does the work on a customer's server: it connects the server, keeps the licence current, installs versions and opens remote access when the customer allows it. It works under any name. **Script on the servers** in the product's settings says what wizmoni suggests for every customer:

| Setting | Meaning |
|---|---|
| **File name** | Any name, also in a subfolder: `onprem.sh`, `scripts/orders.sh` or `tools/orders` |
| **Folder of the product on the server** | Where the files of the product lie. Left empty, it is `/opt/` and the short name of the product |
| **Services outside this folder** | Only when no Compose file in that folder starts the product ([How the product runs](#how-the-product-runs)) |

Commands, packages and e-mails use these. A customer whose server needs something else gets their own under **On-prem → Settings**, and the name can be changed once more while you connect a server. A connected server reports where its script really lies, and from then on that place counts.

wizmoni shows every command with the full path, such as `sudo sh /opt/orders-suite/onprem.sh status`. The examples on this page leave the folder out.

## Publishing a release

A release is described by a `release.json` that you keep next to your code:

```json
{
  "product": "orders-suite",
  "kind": "feature",
  "reversible": true,
  "downtime": 5,
  "images": [
    { "name": "api", "ref": "registry.example.com/orders/api" },
    { "name": "worker", "ref": "registry.example.com/orders/worker", "roles": ["worker"] }
  ],
  "env": { "IMAGE_TAG": "{version}" },
  "steps": [
    { "name": "Back up", "run": "scripts/backup.sh", "once": true, "changes": false },
    { "name": "Update the files", "do": "files" },
    { "name": "Migrate the data", "run": "scripts/migrate.sh", "once": true },
    { "name": "Start the new version", "do": "up" }
  ],
  "health": { "url": "http://127.0.0.1:8080/health", "seconds": 180 },
  "notes": { "en": "Orders load faster.", "tr": "Siparişler daha hızlı açılır." }
}
```

| Field | Meaning |
|---|---|
| `kind` | `feature`, `patch` or `security`. A security update is marked and announced as urgent |
| `reversible` | `true` when the previous version can work with the data this one leaves behind. With `false` the server returns by itself only until the first step that changes data, so the release has to take its own backup before that |
| `from` | The oldest version it can be installed on |
| `stop` | `true` when no newer version may be installed before this one, for example because of a long migration |
| `needs.diskMb` | The free disk space it needs |
| `images` | Every image, downloaded by its digest. `roles` keeps it to servers with that role. A product without images leaves this out |
| `env` | Lines to write into the `.env` file of the application. `{version}` becomes the version; other lines of the file stay as they are |
| `steps` | What happens, in order. `do` is `files` (put the files of the package in place), `stop` (stop the product's containers and systemd services; what the release leaves as it is starts again after the steps) or `up` (start the new version); `run` names a script in the package. `roles` keeps a step to some servers, and `once` to the first of them. `"changes": false` marks a script that changes no data, such as a backup. `"names": { "tr": "Yedek al" }` gives the step a name in the customer's language |
| `start` | A script that starts the product, when `docker compose up -d` or a restart of its systemd services is not enough. It also runs on the way back, and always finds the version to start in `RELEASE_TO` |
| `formerStart` | The start script for going back to a version that was installed before this script came to the server. It is taken from the product's folder, or from this release when that version had none. Without it, only a product that Compose in its folder or systemd starts can go back to such a version |
| `health` | Containers have to be healthy and systemd services running within `seconds`. One without a health check of its own has to stay up for ten seconds, so that a service that keeps crashing is noticed. `url`, when given, has to answer on the server. For a product that runs in another way, `url` is the only thing the server can judge it by |
| `notes` | What is new. The customer reads it in their own language |

Scripts find the versions in `RELEASE_FROM` and `RELEASE_TO`, the server's role in `RELEASE_ROLE`, the product's folder in `RELEASE_APP`, the files of the release in `RELEASE_BUNDLE`, and in `RELEASE_BACKUP` a folder for their own backup that is kept until the next upgrade.

Mark the backup with `"changes": false`. A version that cannot be undone then still leaves the previous one running when the backup fails, and trying the upgrade again keeps the backup of the first try instead of writing over it. An upgrade can be tried again after it stopped halfway, so a script that moves data has to continue where it stopped.

### From your CI

Create a publishing token under **Keys → Publishing from CI**, store it as `RELEASE_TOKEN`, and run these steps after your images are pushed:

```bash
curl -fsSLO https://updates.example.com/api/onprem/tool/release/onprem-release.sh
sh onprem-release.sh prepare release.json --version 1.6.0 --files deploy
sh onprem-release.sh sign
sh onprem-release.sh publish --to https://updates.example.com
```

The name at the end of the address is yours to choose; the file arrives and works under it.

`prepare` fills in the version and the digest of every image, and packs the folder you name with `--files`: your compose file and scripts. It stops when a script that the release runs is missing there. It needs `jq`, and `docker buildx` to look up the images. If your signing key stays in a key management service, sign `dist/release.json` there and hand over the result with `sign --signature <file>`.

When your CI cannot reach wizmoni, use **Upload a signed release**. **Enter by hand** only keeps a record of a version: servers install signed releases and nothing else.

### Rolling it out

A release arrives as a draft. You decide who gets it, and when:

| State | Offered to |
|---|---|
| Draft | Nobody |
| Pilot | Installations on the pilot channel |
| Released | Every installation whose licence covers it |
| Withdrawn | Nobody. Installations that already run it keep running, and you see which ones |

Before you roll it out, the page warns about a release that cannot be undone and has no backup step, or one that is not marked with `"changes": false`, a required version in between, a missing health check and a release without images.

Customers with automatic e-mails hear about it at once. For the others, **Customers on an older version** lists who runs what and sends the e-mail to those you choose. A security update can carry a date to **install before**, which the customer sees too.

## Setting up an installation

Open **Operate → On-prem** in the customer's project and enter the customer, the contacts and their language, what the servers can reach, and who installs a new version:

| Who installs | How |
|---|---|
| The customer | With one command on the server, whenever it suits them. The usual choice |
| You, from here | You plan a maintenance window and the customer approves it. The servers upgrade by themselves in that window |
| The customer, with a package | You give a signed package and the customer installs it with the same command |

An installation on the **Pilot** channel is offered new versions while they are still being tried. The project stays a normal project: you can watch resources in it as in any other. While an installation exists, the project's type cannot change to cloud.

**Products** shows all installations together, with filters for those that have an update waiting, need attention for their licence or miss a security update.

## Licences

**Issue the licence** takes a plan or your own values. Two dates matter: the **last day** of the licence, and the **right to updates**, which decides the versions a customer may install.

| What happens | What it means |
|---|---|
| You renew | The new licence is valid at once and its length counts from the end of the current one, so no day is lost. Connected servers take it within minutes, without a restart |
| The right to updates ends | Versions published until that day can still be installed, newer ones cannot |
| The licence ends | The system keeps running. New versions and image logins wait for the renewal |
| You withdraw it | Nothing is stopped, but no more versions or images are given. A server that is not connected keeps accepting the file until its last day |
| A server runs on other hardware | You get a warning and can accept the change. Nothing is blocked |

wizmoni reminds you 60, 30 and 7 days before the end, and once more when it has ended. With automatic e-mails on, the customer is reminded too.

A server that cannot connect takes the licence from a file. The e-mail carries its text; the customer saves it as `licence.jwt` and runs `sudo sh onprem.sh licence install licence.jwt`.

### Reading the licence in your product

On the server the licence is in `licence/licence.jwt`, below the product's folder. Give your containers that folder read-only; a service without a container reads the file where it lies:

```yaml
services:
  api:
    volumes:
      - ./licence:/licence:ro
```

The file is a JWT signed with ES256. Copy the public key from **Products → Keys** into your product and check the signature there; no connection is needed.

| Claim | Holds |
|---|---|
| `iss`, `sub`, `jti` | The product, the installation and the licence number |
| `customer`, `plan`, `contract` | As you entered them |
| `starts`, `expires`, `updatesUntil` | Dates in ISO format; `null` means no end |
| `servers`, `machines` | How many servers it covers, or the identities of named ones |
| `limits`, `features` | The names and values you entered |

- Accept every public key you have built in, and pick the one named in the token's `kid`. Then changing the key causes no outage.
- Read the file again every few minutes, so that a renewal works without a restart.
- When the licence has ended, show a message and keep working. What happens at a limit is for your product to decide.

`licence/status.json` holds what a banner in your product needs: the running version, the dates of the licence, the next version with its notes, and the planned maintenance window. It is renewed at every check.

```json
{
  "version": "1.5.0",
  "checkedAt": "2027-02-03T09:05:11.000Z",
  "licence": { "serial": "LIC-7K2M-QX4T-9RWD", "expires": "2027-12-31T23:59:59.000Z", "updatesUntil": "2027-12-31T23:59:59.000Z", "withdrawn": false },
  "release": { "version": "1.6.0", "newest": "1.6.0", "kind": "feature", "security": null, "deadline": null, "downtime": 5, "blocked": null, "notes": "Orders load faster." },
  "maintenance": null
}
```

## Connecting the servers

Add each server on the **Servers** tab with a name and, when there are several, a role and an order: upgrades go from the lowest number to the highest, and a server starts when the one before it has finished. **Connect** makes a code that works once and shows what to run on the server.

**1. Put the script there.** Choose how it gets to the server:

| | When |
|---|---|
| **The server downloads it** | The server reaches your address |
| **As a file** | You download it in the browser and copy it to the server, for example with `scp` |
| **Copy and paste** | You have nothing but a terminal on the server. One command carries the whole script |

Each way checks with the SHA-256 that the script arrived unchanged, and `place` puts it under the name you chose:

```bash
curl -fsSL https://updates.example.com/api/onprem/tool/server/onprem.sh -o onprem.sh.new &&
echo "<SHA-256>  onprem.sh.new" | sha256sum -c &&
sudo sh onprem.sh.new place /opt/orders-suite/onprem.sh &&
rm -f onprem.sh.new
```

`place` replaces an older copy of the script and never another file. **Get the script** on the **Servers** tab shows the same without a code, for example to hand the script over beforehand.

**2. Connect the server**, and let it ask every five minutes:

```bash
sudo sh onprem.sh enroll https://updates.example.com ABCD-EFGH-JKLM --app /opt/orders-suite --key <fingerprint>
sudo sh onprem.sh timer on
```

The fingerprint belongs to your release key. With `--key` the server trusts no other; without it, the command prints the fingerprint and the customer can compare it with the one you give them.

The server needs Linux with `curl`, `openssl`, `awk` and `tar`, systemd or cron for the check every five minutes, and outbound HTTPS to that address and to your image registry. It needs Docker only when your product runs in containers. `HTTPS_PROXY`, and `CURL_CA_BUNDLE` for a private certificate authority, are remembered when they are set during `enroll`; Docker downloads the images with its own proxy setting.

If the customer allows your address but not the image registry, upgrade with a package that holds the images, as [in a closed network](#in-a-closed-network). Licences and reports still travel over the connection, and wizmoni learns the new version at the next check.

| A server sends | It never sends |
|---|---|
| Its version, its licence number, where the script lies and a hash that identifies the machine | Messages, customer data or files |
| The system, the Docker version, memory and free disk space | Logs, or the values in `.env` |
| The names and states of the product's own containers and systemd services, and whether the health address answers | What else runs on the same server |

The script is readable text, so the customer can check all of this. It runs a fixed set of operations and accepts no command from wizmoni. More than this is possible only when the customer opens [remote access](44-remote-access.md) on the server. **Disconnect** ends the server's access at once.

### How the product runs

The script has to know what belongs to the product: only that is reported, checked before and after an upgrade, and open to remote access.

| The product runs | Enter |
|---|---|
| With Docker Compose from its folder | Nothing, it is found |
| With Docker Compose from another folder, as a Docker stack or as single containers | The name of the Compose project, the stack or the containers; `orders-*` stands for all that begin this way. The release needs a `start` script |
| As systemd services, without Docker | The names of the services. On Debian and Ubuntu, PostgreSQL itself is `postgresql@16-main`, not `postgresql` |
| In another way, for example on Kubernetes | Nothing. The release needs `health.url` and a `start` script that waits until the new version has taken over, for example with `kubectl rollout status`, and leaves out `images`. Remote access covers the server itself and the commands of your product, not its services |

Enter them in wizmoni under **Services outside this folder**, or on the server:

```bash
sudo sh onprem.sh services
sudo sh onprem.sh services add orders-worker
```

Without a name, `services` shows what belongs to the product and what else runs there. The services of a Docker stack are not stopped by the step `stop`, because the Swarm would start them again; let a script of the release do it.

When a new version drops a service, a script of the release has to remove its container or disable its systemd service. Otherwise the old one stays behind and still counts as part of the product.

## Upgrading

The customer runs one command:

```bash
sudo sh onprem.sh upgrade
```

1. **Check.** The signature, the licence, the path from the installed version, Docker, the free space, and the health of the running system with its health address. If anything is wrong, it stops here and nothing has changed.
2. **Download.** The images, if there are any, are downloaded by their digests while the old version keeps running.
3. **Steps.** The steps of the release run in order.
4. **Health.** The new version has to become healthy in time.
5. **Back, if needed.** When something fails and the release can be undone, the previous files, settings and images come back and the previous version starts again. The command ends when that version is healthy and, if it did so before the upgrade, its health address answers. Ctrl+C does the same.

wizmoni shows each step as it happens and which one failed. The details, with the last log lines of the services, stay on the customer's server under `.onprem/log`.

A version that is a required stop cannot be skipped: the server is offered that one first and the newer one afterwards.

An upgrade goes on when the connection to the server is lost. If the server itself goes down in the middle, the next check puts the previous version back; in a closed network, `rollback` does. `status` says what did not finish. A version that cannot be undone stays as it is once its data has begun to change: remove the cause and run `upgrade` again, or restore the backup the release took.

### Going back later

If the release allows it, `rollback` returns to the previous version:

```bash
sudo sh onprem.sh rollback
```

The data stays as the newer version left it. Images that are no longer on the server are taken from the registry again before anything changes. A server that cannot reach the registry needs the package of the previous version with its images: `rollback --bundle orders-suite-1.5.0-images.tar`. If the previous version does not start, the newer one comes back.

**On-prem → Upgrades** shows this under **Go back to 1.5.0**, with a button that plans it as a maintenance window or, in a closed network, one that downloads the package.

### Upgrades you start

1. The customer allows it once on each server: `sudo sh onprem.sh allow-managed yes`. They can take it back at any time.
2. **Plan a window** takes a start, a length and a note. The contact gets a link and approves or declines without an account. If they agreed by phone or in the contract, you record who approved instead.
3. When the window opens, the servers start by themselves, in order.

Nothing starts without an approval. Work that has begun is finished even if the window closes, and a window in which no server started is marked **Missed**. The customer can also run `upgrade` before the window opens.

### In a closed network

1. **Download the package** gives one file with the licence, the signed release and the script. Its `README.txt` lists the steps below for this customer, in their language.
2. If the release has images and the servers cannot reach the image registry, add the images on a computer that can. This writes a second file whose name ends in `-images.tar`:

   ```bash
   tar -xf orders-suite-1.6.0.tar onprem.sh &&
   sh onprem.sh pack orders-suite-1.6.0.tar
   ```

3. Carry the file to the server. The first time, prepare the server with it:

   ```bash
   tar -xf orders-suite-1.6.0-images.tar onprem.sh &&
   sudo mkdir -p /opt/orders-suite &&
   sudo sh onprem.sh setup orders-suite-1.6.0-images.tar --app /opt/orders-suite
   ```

   The script puts itself in place there. If the product runs on the server already, the version you entered in wizmoni is taken as the installed one.
4. Upgrade, now and every time after:

   ```bash
   sudo sh onprem.sh upgrade --bundle orders-suite-1.6.0-images.tar
   ```

5. `sudo sh onprem.sh report` writes a report file. Import it on the **Servers** tab, and the version and the health are known here as well.

On an empty server, write `install` instead of `upgrade`; to go back to the version in the package, write `rollback`. The checks are the same as in a connected installation: a changed file, a swapped image or the package of another customer is refused.

### Commands of the script

| Command | Does |
|---|---|
| `status` | Shows the installed version, the licence, the next version, a planned window and the state of the services |
| `check` | Takes a renewed licence and reports now, without waiting for the timer |
| `upgrade`, `install` | Install the next version, or the first one on an empty server |
| `rollback` | Goes back to the previous version, or starts it again when an upgrade did not finish |
| `licence install <file>`, `licence show` | Install a licence from a file, or show the current one |
| `services`, `services add <name>`, `services remove <name>` | Show or change what belongs to the product ([How the product runs](#how-the-product-runs)) |
| `place <file>` | Puts this copy of the script where it stays, also over an older one |
| `enroll <address> <code>`, `setup <package>` | Connect the server with a code, or prepare it with a package |
| `pack <package>` | Adds the images to a package, on a computer that reaches the registry |
| `report` | Writes a report file for a server that is not connected |
| `set-version <version>` | Says which version runs, when neither you nor the server knows |
| `timer on`, `timer off` | Turn the check every five minutes on or off |
| `allow-managed yes`, `allow-managed no` | Allow upgrades that you start, or take it back |
| `access` | Shows whether remote access is open and what it allows; `access enable` opens it ([Remote access](44-remote-access.md#on-the-customers-server)) |

It speaks the customer's language and finds the product by the folder it lies in; `--app <folder>` names another one. `--yes` answers the question before an upgrade.

### Keeping the script current

wizmoni never replaces the script on a server by itself. A newer one gets there in two ways:

- **With a release.** Put the new script into the files of a release, under the name it has on your servers. A server takes it only from a signed release, and only when it is newer.
- **By hand.** A server's card on the **Servers** tab says when a newer script exists; **Script** there shows the commands that replace the old one. The connection, the licence and the settings stay.

## Who may do what

Two areas decide it ([Roles](12-settings-security.md#roles-and-permissions)): **On-prem** in each project, and **Products** for the whole console.

| Level | On-prem | Products |
|---|---|---|
| View | See the licence, versions, servers and history | See products, releases and the installations in projects they may open |
| Operate | Connect servers, plan upgrades, send e-mails, download packages, import reports; restart services and run commands through [remote access](44-remote-access.md#who-may-do-what) | Add releases, roll them out and tell customers |
| Configure | Issue, renew and withdraw licences; change or remove the installation; confirm and end remote access | Create products; plans, keys, registry, publishing token and address |

Owners and admins start with everything, developers operate both areas, viewers see both, support sees On-prem and editors see neither. Every change is written to the audit log, and so is every upgrade a server reports.

The inbox tells you when a licence is about to end, a version is waiting for a customer, a customer answered a maintenance window, an upgrade finished or failed, a server stopped reporting, or a customer opened, changed or closed remote access ([Notifications](10-notifications.md)). The assistant can answer questions such as "which version does this customer run?" or "when does their licence end?" within the person's access; it never sees a licence file or a key.

## If something goes wrong

| What you see | What to do |
|---|---|
| **No reports** on a server | The system may well be running. On the server, `sudo sh onprem.sh check` says why wizmoni cannot be reached |
| **The health address does not answer** | The services run, but `health.url` of the installed release does not answer on the server. Look at the logs of the service behind it |
| *The signature of this release is not valid* | The file was changed on the way, or the server does not know the key. Download it again; for a new key, see [Keys](#keys) |
| *Version 1.8.0 can be installed from 1.6.0 onwards* | Install the version in between first; `upgrade` without a version does that by itself |
| *The system is not healthy now, so the upgrade was not started*, or *… does not answer now, so the upgrade was not started* | Repair the running version first. `--force` skips this check |
| *Nothing of the product was found in … yet* | The product runs from another folder or without Compose. Name what belongs to it with `services add` ([How the product runs](#how-the-product-runs)) |
| *Nothing here can start 1.6.0*, or *Docker Compose does not start this product here* | Give the release a `start` script, and `formerStart` for the way back ([Publishing a release](#publishing-a-release)) |
| *… is another file. Nothing was changed* | A file of that name is there already and is not this script. Choose another name |
| *The upgrade to 1.6.0 did not finish* | Run `upgrade` again, or `rollback` to start the previous version |
| *The images of 1.5.0 are no longer on this server and could not be taken* | Nothing was changed. Run `rollback --bundle` with the package of that version that holds its images ([Going back later](#going-back-later)) |
| *The image registry refused the login* | Check the registry settings of the product, and that the reader account, role or connection may read the repository |
| *This package holds no images* | The server cannot reach the registry. Use the package that `pack` writes, ending in `-images.tar` |
| Two servers show the same machine ID | They were cloned from one template. Give the copy its own `/etc/machine-id` and connect it again |

## Example: a new customer with two servers

1. Under **Projects**, create *Acme* with the type on-premises. Under **On-prem**, enter the customer and Wizard as the contact, turn on automatic e-mails, and issue a licence for twelve months.
2. Add `app-1` with the role `app` and the order 0, and `worker-1` with the role `worker` and the order 1. Send Wizard the commands that **Connect** shows for each of them.
3. Wizard runs them, then `sudo sh onprem.sh install` on `app-1` and on `worker-1`. Both servers now show as healthy on version 1.5.0.
4. Two months later your CI publishes 1.6.0. You open it to the pilots, and a week later to everyone. Wizard gets an e-mail with what is new and how long it takes.
5. She runs `upgrade` on `app-1`, then on `worker-1`. If the new version does not become healthy, 1.5.0 is back within minutes and you see which step failed.
6. Sixty days before the licence ends, you both get a reminder. **Renew** it, and the servers take the new licence by themselves.

<!-- foot -->
← Previous: [WhatsApp flows](42-whatsapp-flows.md) · [Documentation](README.md) · Next: [Remote access](44-remote-access.md) →
<!-- /foot -->
