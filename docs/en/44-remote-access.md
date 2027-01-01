<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/44-remote-access.md)
<!-- /nav -->

# Remote access

With the customer's permission you see and operate their server in wizmoni like one of your own: its metrics, logs, data, settings and services. The customer opens the access on their server, decides what it allows and until when, can read everything that was done, and can end it at any moment.

It needs an installation whose access is **Connected** and a server that is connected to wizmoni ([Connecting the servers](43-onprem.md#connecting-the-servers)). Until the customer opens it, nothing on their server can be read or changed from here. The page is **Operate → On-prem → Remote access**.

The commands on this page belong to [the script on the server](43-onprem.md#the-script-on-the-servers). It is called `onprem.sh` here; yours may have another name.

## How it works

A small program, the agent, runs on the customer's server: in a container, or as a systemd service where there is no Docker or the product has systemd services itself. It opens an HTTPS connection to wizmoni and takes requests from there, so the customer opens no port. The agent checks every request against what the customer allows, passes it on to the database, the service, Docker or systemd beside it, and writes it to a log on the server.

1. **The customer opens it.** They run one command on the server and choose the permissions and an end date:

   ```bash
   sudo sh onprem.sh access enable
   ```

2. **You compare the code.** The server shows a check code such as `K7QM-4XWT-92HD-RB6N`. Ask the customer to read it to you, for example on the phone, and confirm it under **Remote access**. Until then the server answers nothing. If the codes differ, do not confirm: someone may be between you and the server.
3. **You add the services as resources.** From then on they have metrics, logs, findings and queries like the other resources of the project.

## What the customer can allow

| Permission | You can | Good to know |
|---|---|---|
| `observe` | See the services, the processor, memory and disks of the server, database sizes, connections, locks and statistics | Always included; taking it back takes back everything. The text of running and slow queries is part of it, and can contain values |
| `logs` | Read what the product's services print | Lines are passed on as they are |
| `config` | Read the configuration of the web server in front of the product, which its page and its security checks use | Passwords, keys and tokens are taken out on the customer's server, before anything leaves it. An access that was opened with an older script does not have this permission until the customer allows it |
| `data` | Ask PostgreSQL, ClickHouse, Redis and NATS questions that can only read | Nothing can be written. The tables in which a database keeps its own users and passwords stay closed |
| `export` | Take backups and database dumps | The copy leaves the customer's server |
| `operate` | Restart, stop and start the product's services | Nothing can be created or removed. The services of a Docker stack can only be restarted |
| `settings` | Change the product's settings | Values can be written, never read back |
| `commands` | Run the commands that come with your product | Only those, with the values they accept |
| `assistant` | Let Claude read what the other permissions allow | What it reads goes to Anthropic. It can only read: no restart, setting, command or copy |

The customer can also hide single services. A hidden service appears nowhere, whatever else is allowed.

### The console

For a problem that needs more, the customer can open the console for a limited time, at most eight hours:

```bash
sudo sh onprem.sh access console 2h
```

While it is open, a person who may configure **On-prem** can run any command inside the product's containers. That includes changing data and seeing the values a container runs with, so the server asks the customer once more before it opens. Each command is written to the log on the server and to wizmoni's audit log. Claude cannot use the console, and a systemd service has none.

## On the customer's server

`sudo sh onprem.sh access` shows what is allowed now and how to change it. A change counts within seconds.

| Command | Does |
|---|---|
| `access` | Shows the connection, the permissions, the end date and the check code |
| `access enable --allow observe,logs --until 90d` | Opens the access; without the options it asks |
| `access allow data`, `access deny data` | One permission more or less |
| `access until 2027-03-31` | Changes the end. `30d` and `never` work too |
| `access hide orders-db`, `access show orders-db` | Hides a service, or shows it again |
| `access console 2h`, `access console off` | Opens the console for a while, or closes it |
| `access pause`, `access resume` | Cuts the connection, and opens it again with the same permissions |
| `access disable` | Ends the access and removes the agent |
| `access log 50` | Shows the last 50 entries of the log |

The agent uses the HTTPS connection the server already has, through the same proxy if there is one. It also needs:

| | What the server needs |
|---|---|
| The agent in a container | The official `node` image from Docker Hub. If it cannot be downloaded, an image of your product with Node.js 20 or newer does; your product can also name one ([Preparing your product](#preparing-your-product)) |
| The agent as a systemd service | Node.js 20 or newer, installed or as the file `access/node` in the product's folder |
| Settings and commands | systemd or cron |

### The log

The log is `.onprem/access/out/access.log` below the product's folder. It says when, who, which service and exactly what was asked, and what was refused.

- What people and Claude ask is written in full, up to 8,000 characters for one statement.
- The readings that wizmoni makes by itself are counted by the hour. What they ask for is written once a day.
- The log keeps the last 100 MB. When more than 20 MB would be written in one day, the agent answers nothing more until the next day (UTC), so nobody can push older entries out of it.
- When the access is closed, the log moves to `.onprem/log/access-<date>.log` and stays there for two years.

You see the same log under **Activity log**. It is read from the server at that moment and not kept in wizmoni.

## Working with a customer's server

**Add resources** lists what runs on the server:

| On the server | Becomes |
|---|---|
| The server itself | A machine: its processor, memory, disks and the product's services |
| PostgreSQL, ClickHouse, Redis, NATS | A resource of that kind |
| nginx, Traefik, Caddy, HAProxy, Envoy, Apache | A web server / proxy; its traffic is read from its access log |
| A website, such as a Next.js or React app | A web app |
| ZITADEL | A ZITADEL server; enter the address people sign in on, if it is not found |
| A service that answers requests | An API |
| Any other service | A worker |

wizmoni recognises them by image, settings, name and ports, says why, and lets you change the kind before adding ([Recognising and changing a kind](03-projects-resources.md#recognising-and-changing-a-kind)). Containers that only prepare or check others are marked as helpers and are not selected. The images and ports come from the agent. An agent from before 0.1.0-beta.19 does not report them, so wizmoni goes by the names until the script on the server is updated.

The page of the server lists every container or systemd service with its state, processor and memory beside its own limits, ports, restarts, and why it stopped: the exit code, too little memory, or the error Docker gave. The **Remote access** tab says how many copies of a service run, for example *2 of 3 copies run*. Limits, ports and reasons need version 1.2.0 of the agent; with an older one the tab says so, and [the script on the server](43-onprem.md#keeping-the-script-current) has to be replaced.

They have the same pages, findings, queries, logs, checks and backups as your own resources. What is different:

- **No password is entered.** The agent signs in to the databases on the server and wizmoni never sees how.
- **You restart, but do not scale.** How many instances run is decided on the customer's server. Restart, stop and start are on the **Remote access** tab.
- **What is not allowed is explained.** Where a permission is missing, the page says so.
- **Response times include the way through the agent.**
- **No connection is not an outage.** While the server is not connected, its resources show their last known state and count as unknown, on the status page too. You get one notification after 15 minutes instead of a finding for each resource.

A backup policy works as usual once `export` is allowed; the copy goes to your backup target.

### Settings

Add a target of the kind **Customer's server** to an environment under **Operate → Environments** ([Targets](41-environments-secrets.md#targets)). Sending works in these steps:

1. wizmoni sends only the names and values that change. It cannot read the others; it learns their names, and whether a value is still the one it sent.
2. The script on the server checks that nothing but the environment, the limits, the published ports and the number of instances of the services would change. A setting that would change an image, a command, a folder or a privilege is refused. Only Docker Compose makes this comparison possible; for other products, `settings.fixed` in [your profile](#preparing-your-product) says what stays closed.
3. It keeps the old settings, writes the new ones and restarts what changed.
4. If a service is not healthy after three minutes or says for a minute that it is not, or if the product's health address stops answering, the old settings come back by themselves.

### Commands

**Run a command** shows the commands of your product, asks for their values and shows the output. A command goes on when you close the window.

## What Claude sees

Without `assistant`, nothing about the resources of this server is sent to Claude: they are missing from its context, and its tools cannot reach them. With it, Claude reads what the customer allows, in conversations and in automatic analyses, and the log shows its requests as **AI assistant**.

## How the server is protected

- **The connection.** The agent and wizmoni encrypt what they exchange with keys of their own (Noise KK), inside HTTPS. A proxy that opens HTTPS on the way can neither read nor change it. The check code belongs to exactly these two keys.
- **The agent takes no code.** Nothing sent through the connection can change it. The script on the server starts it only when its file has the hash that the script knows. The script itself changes only with a signed release, or when somebody replaces it on the server.
- **It can do little on the server.** Its container is read-only and has no privileges, no open port and at most 384 MB of memory. As a systemd service it has the same limits: it can only read the server's files and has no capabilities. It writes only its log and the tasks for settings and commands.
- **Passwords stay.** In PostgreSQL the agent makes two users of its own that can only read, `onprem_access` and `onprem_access_data`. Pausing, ending or running out of time removes them. For the other databases it uses the login the service already has and lets only reading requests through. wizmoni receives none of these passwords.
- **Every statement is checked** by the agent, not by wizmoni: only statements that read, no functions that reach files or other servers, only known commands of Redis and NATS, and of Docker and systemd only the product's own services. Environment values and command lines are masked in what they say. Of a container's files only the configuration folders of the known web servers can be read, with `config`; private keys and password files in them are never sent.
- **Settings and commands** are carried out by the script on the server, which checks the permission again. New values wait for it in the server's memory (`/run`), not on the disk; where they are kept afterwards is up to your product.

wizmoni keeps its key of the connection (encrypted), the names of the services and what is allowed. Metrics are stored as for other resources; data, log lines and the activity log are not.

### What it does not promise

- The agent has to use Docker's socket or systemd, and whoever controls these controls the server. That is why it takes no code, starts nothing by itself and is checked by its hash.
- The log is written on the server, so what was done is certain. Who did it is what wizmoni says.
- `assistant` keeps Claude away from the server's resources. It cannot stop a person who may read data from copying it elsewhere.
- Logs can contain personal data when your product prints it.

## Preparing your product

The access works without preparation: the script knows [what belongs to the product](43-onprem.md#how-the-product-runs), and databases are recognised by their images or the names of their systemd services. A file in your release, `access/profile.json`, gives the services proper names and adds health addresses, commands and rules for settings:

```json
{
  "services": [
    { "name": "orders-db", "title": "Orders database", "type": "postgres" },
    { "name": "cache", "title": "Cache", "type": "redis", "password": "${CACHE_PASSWORD}" },
    { "name": "orders-api", "title": "Orders API", "type": "app", "http": [{ "port": 8080, "paths": ["/health"] }] },
    { "name": "mailer", "hidden": true }
  ],
  "commands": [
    {
      "name": "reindex",
      "title": "Rebuild the search index",
      "note": "Takes about five minutes.",
      "run": "scripts/reindex.sh",
      "seconds": 900,
      "args": [{ "name": "customer", "pattern": "[0-9]{1,8}", "hint": "Customer number" }]
    }
  ],
  "settings": { "fixed": ["IMAGE_TAG"] },
  "imageOf": "orders-api"
}
```

| Field | Meaning |
|---|---|
| `services` | `name` is the service as **Remote access** shows it: a service of the Compose file or the stack, a container, or a systemd service without `.service`. With another `name`, the service itself goes into `container`. `type` is `postgres`, `clickhouse`, `redis`, `nats` or `app` |
| `port`, `monitor`, `host` | Another port than usual, the monitoring port of NATS, and an address for a service that does not run in Docker |
| `http` | Ports and addresses of an `app` that may be asked with GET. An address that ends in `*` covers everything below it. The service is asked as `localhost`; `hostname` beside `port` gives another name |
| `open` | Ports that are passed through unchecked, such as `[443]` for a web page people sign in to anyway |
| `hidden` | Never shown to you, whatever the customer allows |
| `data` | `false` keeps what the service holds on the server, whatever the customer allows. You see its state; its contents are neither read nor copied. The console does not follow this |
| `user`, `password`, `database`, `token` | How the agent signs in, when it does not find out by itself. `${NAME}` is taken from the environment of the container, or of the service named in `from` |
| `role` | `"given"` uses the PostgreSQL user as it is and creates none |
| `commands` | A script of the release, how long it may run, and for each value a pattern it must match completely |
| `settings.fixed` | Names that can be changed only on the server |
| `settings.structural` | Names that may change more than the environment, for example a password that is given on a command line |
| `settings.compose` | `false` when the product runs in Docker but not with Compose. Settings are then written without the comparison, so name in `settings.fixed` what must not change |
| `settings.script`, `settings.restart` | Your own scripts, when the settings are not in `.env`: the first prints them with `read` and takes the complete new text with `write`; the second starts the services again. When `write` refuses, the first line it prints is the reason you see |
| `image`, `imageOf` | An image with Node.js 20 or newer for the agent, or the service whose image to use. Then nothing has to be downloaded |

Services that are not named still appear, as far as the customer allows.

When a release brings a newer [script](43-onprem.md#keeping-the-script-current), put the agent that belongs to it beside it. The script accepts only the agent it was made with, and then the two always fit, also after wizmoni itself was updated:

```bash
curl -fsSL https://updates.example.com/api/onprem/tool/server/onprem.sh --create-dirs -o deploy/onprem.sh
curl -fsSL https://updates.example.com/api/onprem/tool/onprem-access.mjs --create-dirs -o deploy/access/agent.mjs
```

Without that file the server downloads the agent from wizmoni.

## Who may do what

| Level on On-prem | Remote access |
|---|---|
| View | See the services, what is allowed and the activity log |
| Operate | Restart, stop and start services, run commands; add resources, together with **Configure** on Resources |
| Configure | Confirm the check code, end the access, use the console |

What you do with a resource follows its usual area ([Roles](12-settings-security.md#roles-and-permissions)): Resources for metrics, logs and queries, Backups for copies, Environments and Secrets for settings. Everything that changes the server is in the audit log.

You can end the access as well: **End the access** cuts it at once, and only the customer can open a new one. Resources you added stay with their history.

## If something goes wrong

| What you see | What to do |
|---|---|
| **Waiting for the check** | Compare the code with the customer and confirm it |
| **Does not answer** | On the server, `access` says why the agent is not connected; `access resume` starts it again |
| **Time is over** | The customer extends it with `access until 90d` |
| *Reading the data is not allowed, only the state of the server.* | The customer has not allowed `data`. They can, with `access allow data` |
| *Reading the configuration is not allowed on this server.* | The customer has not allowed `config`. They can, with `access allow config` |
| *Only the environment, the limits and the ports of the services can be changed from outside.* | The setting is also used elsewhere in the Compose file. Change it on the server, or name it in `settings.structural` of your product |
| *These settings can be changed only on the customer's server.* | Your product fixed them in `settings.fixed`, or they would affect more than the product |
| *The services were not healthy with the new settings, so the server went back to the former ones.* | Look at the service named beside it and at the value you sent. The log of the attempt is on the server under `.onprem/log` |
| *The product is not run by Docker Compose here, so this server cannot tell what a setting changes* | Add `"settings": { "compose": false }` to the profile of your product |
| *The server was interrupted while it applied the settings.* | It went down or restarted in the middle. Compare and send again; the services are then started with the new values, even if those had been written already |
| *The agent is not the one this script knows* | The script on the server is older than your wizmoni. Put the current one there ([Keeping the script current](43-onprem.md#keeping-the-script-current)) |
| *Node.js 20 or newer is not on this server* | Install it, or put the program at `access/node` in the product's folder |
| *this server has no systemd* | Without Docker and without systemd there is no remote access. Licences and versions work all the same |
| *full for today, because unusually much was asked for* | See with `access log` what asked for so much. Answers continue the next day |
| *There is no systemd or cron here* | Settings and commands do not work on this server; everything else does |

<!-- foot -->
← Previous: [On-premises customers](43-onprem.md) · [Documentation](README.md) · Next: [Watching web servers and web apps](45-web.md) →
<!-- /foot -->
