<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/43-onprem.md)
<!-- /nav -->

# On-premises customers

Some customers run your product on their own servers, where you cannot reach it. wizmoni manages those installations: it issues their licences, offers each customer the right version, tells them about it and shows what runs where. It never opens a connection to a customer's server.

The pages are **Operate → On-prem** in a project whose type is on-premises or hybrid, and **Products** in the console menu.

## How it works

| Word | What it is |
|---|---|
| Product | What you deliver: its releases, licence plans and signing keys. All its customers share it |
| Installation | The product at one customer: one project, with one server or several that work as one system |
| Licence | A signed file that says who may use the product, until when and within which limits |
| Release | One version of the product: its images, files and upgrade steps, signed in your CI |
| Server tool | `wizmoni-onprem.sh`, one shell script on the customer's servers |

1. **Add the product** under **Products**. Create its licence key, add your release key and define the plans.
2. **Create a project for each customer** with the type on-premises or hybrid, and set up the installation in it.
3. **Issue the licence.**
4. **Connect the servers** with a one-time code, or prepare them with a file when their network is closed.
5. **Publish a release** from your CI, open it to pilot customers first and then to everyone.
6. **The customer upgrades** with one command, or approves a time at which the servers do it by themselves.

The servers ask and wizmoni answers. Every five minutes a connected server opens an HTTPS connection to your address, says which version it runs and how it is, and gets back a renewed licence, the version it may install and any upgrade the customer has approved. No port is opened at the customer, and wizmoni holds no password or key of their servers. If the connection is down for a while, nothing stops: each server checks its licence by itself.

## What the customer's servers can reach

Customers differ in what they allow. Choose it in the installation's settings; the pages then show only what works there.

| | Reach wizmoni | Reach only the image registry | Closed network |
|---|---|---|---|
| Outbound access to allow (HTTPS) | Your wizmoni address and the image registry | The image registry | None |
| Version and health | Reported every five minutes | A report file, or entered by hand | A report file, or entered by hand |
| Licence renewal | Taken by the servers | A file you send | A file you send |
| New versions | Downloaded by the servers | A signed package | A signed package with the images in it |
| Upgrades started from here | In a window the customer approved | Not possible | Not possible |

The licence, the signatures and the upgrade command are the same in all three, and none of them needs an incoming port.

## Setting up a product

**Products → New product** asks for the name customers see and how many release lines you support. With 2, the two newest lines (such as 1.6.x and 1.7.x) count as supported, and installations on an older one are marked **Not supported**.

### Keys

| Key | Signs | Private key | Public key |
|---|---|---|---|
| Licence key | Licences, in wizmoni | In wizmoni (encrypted), Google Secret Manager or Vault, as you choose ([Secret stores](41-environments-secrets.md#secret-stores)) | On the servers and in your product |
| Release key | Releases, in your CI | Only in your CI. wizmoni never asks for it | On the servers and in wizmoni |

The two are separate on purpose. Someone who gets into wizmoni still cannot make a customer's server install anything, because servers refuse a release your CI did not sign.

Make the release key on your own computer with the release tool, which **Products → Keys** lets you download:

```bash
sh wizmoni-release.sh keygen --out release-key.pem
```

Store `release-key.pem` as `WIZMONI_RELEASE_KEY` in the secrets of your CI, and add `release-key.pub.pem` under **Release keys**.

**A new licence key.** **New key** creates the next one, which waits while the servers learn its public half. **Activate** makes it sign new licences; the old one stays accepted. Retire the old one when no active licence is signed with it any more. Add the new public key to your product before you activate it.

**A new release key.** Add it in wizmoni and publish a release that is still signed with the old key and carries the new one: `prepare … --add-key new-key.pub.pem`. Sign with the new key once every customer has installed that release, then retire the old one. A server keeps trusting a key it has learned, so if a private key leaks, also remove that key's file from `.wizmoni-onprem/keys/release` on every server.

### Licence plans

A plan fills in a licence for you: its length, the right to updates, the number of servers, the limits and the features. Changing a plan does not change licences that were already issued.

### Image registry

This decides how servers sign in to download your images:

| Choice | What a server gets | What it needs |
|---|---|---|
| wizmoni gives no login | Nothing | Public images, or a login the customer already has |
| Google Artifact Registry | A login that lasts one hour, made when the server needs it | A service account with `roles/artifactregistry.reader`, and a Google Cloud connection that has `roles/iam.serviceAccountTokenCreator` on that account |
| Fixed user name and password | The same login for every server | An account that can only read |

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
| `images` | Every image, downloaded by its digest. `roles` keeps it to servers with that role |
| `env` | Lines to write into the `.env` file of the application. `{version}` becomes the version; other lines of the file stay as they are |
| `steps` | What happens, in order. `do` is `files` (put the files of the package in place), `stop` (stop the containers) or `up` (start the new version); `run` names a script in the package. `roles` keeps a step to some servers, and `once` to the first of them. `"changes": false` marks a script that changes no data, such as a backup |
| `start` | A script that starts the application, when `docker compose up -d` is not enough. It also runs on the way back, and always finds the version to start in `WIZMONI_TO` |
| `health` | The containers have to be healthy within `seconds`, and `url`, when given, has to answer on the server |
| `notes` | What is new. The customer reads it in their own language |

Scripts find the versions in `WIZMONI_FROM` and `WIZMONI_TO`, the server's role in `WIZMONI_ROLE`, the application's folder in `WIZMONI_APP`, the files of the release in `WIZMONI_BUNDLE`, and in `WIZMONI_BACKUP` a folder for their own backup that is kept until the next upgrade.

Mark the backup with `"changes": false`. A version that cannot be undone then still leaves the previous one running when the backup fails, and trying the upgrade again keeps the backup of the first try instead of writing over it. An upgrade can be tried again after it stopped halfway, so a script that moves data has to continue where it stopped.

### From your CI

Create a publishing token under **Keys → Publishing from CI**, store it as `WIZMONI_RELEASE_TOKEN`, and run these steps after your images are pushed:

```bash
curl -fsSLO https://updates.example.com/api/onprem/tool/wizmoni-release.sh
sh wizmoni-release.sh prepare release.json --version 1.6.0 --files deploy
sh wizmoni-release.sh sign
sh wizmoni-release.sh publish --to https://updates.example.com
```

`prepare` fills in the version and the digest of every image, and packs the folder you name with `--files`: your compose file and scripts. It stops when a script that the release runs is missing there. It needs `jq` and `docker buildx`. If your signing key stays in a key management service, sign `dist/release.json` there and hand over the result with `sign --signature <file>`.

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

A server that cannot connect takes the licence from a file. The e-mail carries its text; the customer saves it as `licence.jwt` and runs `sudo sh wizmoni-onprem.sh licence install licence.jwt`.

### Reading the licence in your product

On the server the licence is in `licence/licence.jwt`, below the application's folder. Give your containers that folder read-only:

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

Add each server on the **Servers** tab with a name and, when there are several, a role and an order: upgrades go from the lowest number to the highest, and a server starts when the one before it has finished. **Connect** makes a code that works once and shows the commands to run in the application's folder:

```bash
curl -fsSLO https://updates.example.com/api/onprem/tool/wizmoni-onprem.sh
sudo sh wizmoni-onprem.sh enroll https://updates.example.com ABCD-EFGH-JKLM
sudo sh wizmoni-onprem.sh timer on
```

The server needs Docker with Compose, `curl`, `openssl`, `awk` and `tar`, and outbound HTTPS to that address and to your image registry. `HTTPS_PROXY`, and `CURL_CA_BUNDLE` for a private certificate authority, are remembered when they are set during `enroll`; Docker downloads the images with its own proxy setting. The command prints the fingerprint of the release key: the customer can compare it with the one you give them, or pass it with `--key` to trust no other.

If the customer allows your address but not the image registry, upgrade with a package that holds the images, as [in a closed network](#in-a-closed-network). Licences and reports still travel over the connection, and wizmoni learns the new version at the next check.

| A server sends | It never sends |
|---|---|
| Its version, its licence number and a hash that identifies the machine | Messages, customer data or files |
| The system, the Docker version, memory and free disk space | Logs, or the values in `.env` |
| The names and states of the application's own containers | Other containers on the same server |

The tool is one readable script, so the customer can check all of this. It runs a fixed set of operations and accepts no command from wizmoni. **Disconnect** ends the server's access at once.

## Upgrading

The customer runs one command:

```bash
sudo sh wizmoni-onprem.sh upgrade
```

1. **Check.** The signature, the licence, the path from the installed version, Docker, the free space and the health of the running system. If anything is wrong, it stops here and nothing has changed.
2. **Download.** The images are downloaded by their digests while the old version keeps running.
3. **Steps.** The steps of the release run in order.
4. **Health.** The new version has to become healthy in time.
5. **Back, if needed.** When something fails and the release can be undone, the previous files, settings and images come back and the previous version starts again. Ctrl+C does the same.

wizmoni shows each step as it happens and which one failed. The details, with the last log lines of the containers, stay on the customer's server under `.wizmoni-onprem/log`.

A version that is a required stop cannot be skipped: the server is offered that one first and the newer one afterwards.

An upgrade goes on when the connection to the server is lost. If the server itself goes down in the middle, the next check puts the previous version back; in a closed network, `rollback` does. `status` says what did not finish. A version that cannot be undone stays as it is once its data has begun to change: remove the cause and run `upgrade` again, or restore the backup the release took.

### Going back later

If the release allows it, `rollback` returns to the previous version:

```bash
sudo sh wizmoni-onprem.sh rollback
```

The data stays as the newer version left it. Images that are no longer on the server are taken from the registry again before anything changes. A server that cannot reach the registry needs the package of the previous version with its images: `rollback --bundle orders-suite-1.5.0-images.tar`. If the previous version does not start, the newer one comes back.

**On-prem → Upgrades** shows this under **Go back to 1.5.0**, with a button that plans it as a maintenance window or, in a closed network, one that downloads the package.

### Upgrades you start

1. The customer allows it once on each server: `sudo sh wizmoni-onprem.sh allow-managed yes`. They can take it back at any time.
2. **Plan a window** takes a start, a length and a note. The contact gets a link and approves or declines without an account. If they agreed by phone or in the contract, you record who approved instead.
3. When the window opens, the servers start by themselves, in order.

Nothing starts without an approval. Work that has begun is finished even if the window closes, and a window in which no server started is marked **Missed**. The customer can also run `upgrade` before the window opens.

### In a closed network

1. **Download the package** gives one file with the licence, the signed release and the tool.
2. If the servers cannot reach the image registry, add the images on a computer that can. This writes a second file whose name ends in `-images.tar`:

   ```bash
   sh wizmoni-onprem.sh pack orders-suite-1.6.0.tar
   ```

3. Carry the file to the server. The first time, prepare the server with it; after that, only upgrade:

   ```bash
   sudo sh wizmoni-onprem.sh setup orders-suite-1.6.0-images.tar --app /opt/orders-suite
   sudo sh wizmoni-onprem.sh upgrade --bundle orders-suite-1.6.0-images.tar
   ```

4. `sudo sh wizmoni-onprem.sh report` writes a report file. Import it on the **Servers** tab, and the version and the health are known here as well.

On an empty server, write `install` instead of `upgrade`; to go back to the version in the package, write `rollback`. The checks are the same as in a connected installation: a changed file, a swapped image or the package of another customer is refused.

### Commands of the server tool

| Command | Does |
|---|---|
| `status` | Shows the installed version, the licence, the next version and a planned window |
| `check` | Takes a renewed licence and reports now, without waiting for the timer |
| `upgrade`, `install` | Install the next version, or the first one on an empty server |
| `rollback` | Goes back to the previous version, or starts it again when an upgrade did not finish |
| `licence install <file>`, `licence show` | Install a licence from a file, or show the current one |
| `report` | Writes a report file for a server that is not connected |
| `set-version <version>` | Says which version runs, when neither you nor the server knows |
| `timer on`, `timer off` | Turn the check every five minutes on or off |
| `allow-managed yes`, `allow-managed no` | Allow upgrades that you start, or take it back |

It speaks the customer's language. Commands run in the application's folder, or anywhere with `--app <folder>`; `--yes` answers the question before an upgrade.

A server keeps the tool it was connected with. To update it, put the newer `wizmoni-onprem.sh` into the files of a release. A server takes it only from a signed release, and only when it is newer.

## Who may do what

Two areas decide it ([Roles](12-settings-security.md#roles)): **On-prem** in each project, and **Products** for the whole console.

| Level | On-prem | Products |
|---|---|---|
| View | See the licence, versions, servers and history | See products, releases and the installations in projects they may open |
| Operate | Connect servers, plan upgrades, send e-mails, download packages, import reports | Add releases, roll them out and tell customers |
| Configure | Issue, renew and withdraw licences; change or remove the installation | Create products; plans, keys, registry, publishing token and address |

Owners and admins start with everything, developers operate both areas, viewers see both, support sees On-prem and editors see neither. Every change is written to the audit log, and so is every upgrade a server reports.

The inbox tells you when a licence is about to end, a version is waiting for a customer, a customer answered a maintenance window, an upgrade finished or failed, or a server stopped reporting ([Notifications](10-notifications.md)). The assistant can answer questions such as "which version does this customer run?" or "when does their licence end?" within the person's access; it never sees a licence file or a key.

## If something goes wrong

| What you see | What to do |
|---|---|
| **No reports** on a server | The system may well be running. On the server, `sudo sh wizmoni-onprem.sh check` says why wizmoni cannot be reached |
| *The signature of this release is not valid* | The file was changed on the way, or the server does not know the key. Download it again; for a new key, see [Keys](#keys) |
| *Version 1.8.0 can be installed from 1.6.0 onwards* | Install the version in between first; `upgrade` without a version does that by itself |
| *The system is not healthy now, so the upgrade was not started* | Repair the running version first. `--force` skips this check |
| *The upgrade to 1.6.0 did not finish* | Run `upgrade` again, or `rollback` to start the previous version |
| *The images of 1.5.0 are no longer on this server and could not be taken* | Nothing was changed. Run `rollback --bundle` with the package of that version that holds its images ([Going back later](#going-back-later)) |
| *The image registry refused the login* | Check the registry settings of the product, and that the reader account may read the repository |
| *This package holds no images* | The server cannot reach the registry. Use the package that `pack` writes, ending in `-images.tar` |
| Two servers show the same machine ID | They were cloned from one template. Give the copy its own `/etc/machine-id` and connect it again |

## Example: a new customer with two servers

1. Under **Projects**, create *Acme* with the type on-premises. Under **On-prem**, enter the customer and Ada as the contact, turn on automatic e-mails, and issue a licence for twelve months.
2. Add `app-1` with the role `app` and the order 0, and `worker-1` with the role `worker` and the order 1. Send Ada the commands that **Connect** shows for each of them.
3. Ada runs them, then `sudo sh wizmoni-onprem.sh install` on `app-1` and on `worker-1`. Both servers now show as healthy on version 1.5.0.
4. Two months later your CI publishes 1.6.0. You open it to the pilots, and a week later to everyone. Ada gets an e-mail with what is new and how long it takes.
5. She runs `upgrade` on `app-1`, then on `worker-1`. If the new version does not become healthy, 1.5.0 is back within minutes and you see which step failed.
6. Sixty days before the licence ends, you both get a reminder. **Renew** it, and the servers take the new licence by themselves.

<!-- foot -->
← Previous: [WhatsApp flows](42-whatsapp-flows.md) · [Documentation](README.md)
<!-- /foot -->
