# Changelog

What each release brings, newest first. The image for every version is on Docker Hub as [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni); upgrade with `sh install.sh --version <version>` ([Running on a server](docs/en/15-docker.md#upgrades)).

[Türkçe](CHANGELOG.tr.md)

## 0.1.0-beta.20

### New

- **AWS and Azure** — connect an account and wizmoni watches, scales, deploys and backs up what runs there, as it does on Google Cloud: ECS, Lambda, EC2, EKS, RDS, Aurora and ElastiCache; Container Apps, App Service, virtual machines, AKS, PostgreSQL and Redis. Logs, versions, jobs, costs, secrets and pipelines are part of it ([Google Cloud, AWS and Azure](docs/en/48-clouds.md)).
- **Finding resources** — a connection lists what runs in its cloud account, cluster or Docker engine. You tick what you want, and kind, name and settings are filled in ([Finding resources](docs/en/48-clouds.md#finding-resources)).
- **Rights to paste** — each connection shows which rights wizmoni needs for what, and writes the policy or role with exactly these ([The rights a connection needs](docs/en/48-clouds.md#the-rights-a-connection-needs)).
- **Cloud security** — wizmoni looks through your Google Cloud, AWS and Azure accounts for open doors, public storage, old keys, too many rights and logs that are off, and brings in the findings of Security Command Center, GuardDuty, Security Hub and Defender for Cloud. It repairs many of them itself: you see first what will change, and most repairs can be undone ([Cloud security](docs/en/31-security.md#cloud-security)).
- **Virtual machines** — Compute Engine, EC2 and Azure machines are resources of their own, read from their cloud without a program on them ([Databases, caches and machines](docs/en/48-clouds.md#databases-caches-and-machines)).
- **Web chat** — your bots now talk on your own site too. Choose from twelve themes and six shapes with a live preview, give it your logo, decide who may write and what they can do, and paste a few lines into your page ([Web chat](docs/en/38-bots.md#web-chat)).
- **SDK** — [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk) takes the features of wizmoni into your own software, section by section. Bots are the first: the chat for your pages, a React component and a client for your server, all typed ([API and SDK](docs/en/47-api-sdk.md)).
- **The SDK in the console** — a page for every section of the SDK, where you try it and take the code for your own site, app or server; new sections appear by themselves. Under **Bots**, set the chat up on a sample page, in your own design if you like, try every call to WhatsApp, Slack and Google Meet, and talk to your real bot; then take complete files for HTML, React, Next.js, Vue.js, Angular, WordPress, mobile apps, Python, Go, PHP and more, with the steps ([The SDK in the console](docs/en/49-sdk.md)).
- **The SDK by description** — tell Claude what you want, with your brand guide or a picture of your site. It sets the chat up, writes a design of its own or the program for your server, and hands the whole task over to Claude Code in your project ([Describing it to Claude](docs/en/49-sdk.md#describing-it-to-claude)).
- **Any place on the page** — the chat stands in a corner or wherever you put it. If you let them, visitors drag the button and the window, and change the size of the window; both stay where they leave them ([Any place on the page](docs/en/49-sdk.md#any-place-on-the-page)).
- **Your own logo, also a moving one** — upload a picture, a GIF or a short film for the button and the window, with another one while the bot answers. The button gets its own size, words and movement ([Your own logo](docs/en/49-sdk.md#your-own-logo)).
- **Every version of the SDK** — open, check and compare the published versions. A check does everything the version promises in front of you, step by step and at the pace you choose. Your browser fetches the versions when you open them, so nothing of them fills your server ([Versions](docs/en/49-sdk.md#versions)).
- **A shop to look at** — Acme, a small shop that comes with the SDK, shows all of it at work: the chat for signed-in customers, a help page, and a back office that answers them. One command puts a real bot behind it ([A real shop to look at](docs/en/49-sdk.md#a-real-shop-to-look-at)).
- **API server** — the SDK talks to a program of its own beside the console, on port 3201. A busy site never slows the console down, and it runs in as many copies as you need ([The API server](docs/en/15-docker.md#the-api-server)).
- **API keys** — secret keys for servers, with 15 permissions, networks and an end date, and publishable keys for pages, limited to your sites. They are managed under **Settings → API** by people with the new permission ([Keys](docs/en/47-api-sdk.md#keys)).
- **WhatsApp, Slack and Meet from your code** — send WhatsApp messages and templates and see whether they were read, post notices to Slack, send the bot to a meeting and read its notes, and follow all of it as it happens ([What you can do](docs/en/47-api-sdk.md#what-you-can-do)).
- **Tickets in Slack** — a bot opens a ticket in a Slack channel for what it cannot solve, with buttons to take and resolve it. What the team writes under it reaches the person in the chat ([Slack](docs/en/38-bots.md#slack)).
- **Keeping conversations** — each bot decides whether its conversations stay, for how long and where: in wizmoni, or in a PostgreSQL or ClickHouse of your own that is filled in the background and searched together with it. Card numbers, national ids and passwords can be hidden before anything is stored ([Storage](docs/en/38-bots.md#storage)).
- **Tens of millions of messages** — install ClickHouse from the panel with one click, or with `--conversations clickhouse`. Recent messages stay in PostgreSQL, older ones move there and are still opened, searched and exported from the same place ([Tens of millions of messages](docs/en/38-bots.md#tens-of-millions-of-messages)).
- **Managing conversations** — filter them by day, export them as CSV, JSON or JSON Lines, delete several at once, or delete everything about a person, here and in your own database. Your programs can do the same ([Conversations](docs/en/38-bots.md#conversations)).
- **Approved WhatsApp templates in the panel** — wizmoni reads the templates of your WhatsApp account. Choose one in a flow and only its values are left to fill in; a step that differs from the approved template is marked before you publish it. Claude uses these templates too when it builds a flow ([WhatsApp templates](docs/en/38-bots.md#whatsapp-templates)).
- **Templates from the team** — after WhatsApp's 24 hours the reply box offers your templates with a preview instead of a text WhatsApp would refuse. The team can also write first to a new number ([WhatsApp](docs/en/38-bots.md#whatsapp)).
- **Much deeper security scans** — 118 checks instead of 60, the known vulnerabilities of every installed version, and the pages, containers, proxies, databases, cloud projects, domains and repositories behind your resources. Results name their entries in CWE, OWASP, CIS and MITRE ATT&CK, and a list shows which of the 138 tests of the OWASP guide they answer. The lists come with each release, so no question about your servers leaves them ([What is checked](docs/en/31-security.md#what-is-checked)).
- **Your own checks** — write down what has to hold in your project: a web request, a database query, a container setting, a port, a DNS record or a Nuclei template. Try it at once; from then on every scan looks at it ([Your own checks](docs/en/31-security.md#your-own-checks)).
- **Results of other tools** — bring in the files of ZAP, Burp, Nuclei, Nmap, Nessus, OpenVAS, Trivy, testssl.sh and everything that writes SARIF, or the table of a penetration test. They get the same steps, notifications and reports ([Results of other tools](docs/en/31-security.md#results-of-other-tools)).
- **What to do, in full** — every problem and every attack says why it matters, gives numbered steps with the lines for your nginx, HAProxy, Apache, Traefik or Caddy, warns of what the change can interrupt, and shows how to check that it worked ([Reading the results](docs/en/31-security.md#reading-the-results)).
- **Security reports** — a scan, an attack, a resource or the whole project as PDF, Word, web page, Excel, CSV, Markdown, JSON or SARIF. A scan plan writes them by itself if you like ([Reports](docs/en/31-security.md#reports)).
- **wizmoni blocks attackers itself** — on nginx, HAProxy, Apache, Traefik and Caddy in Docker or Kubernetes, and in the firewalls of Google Cloud, AWS and Azure. It tests the configuration first, loads it without an interruption, looks every five minutes whether it is still there, and takes the address out when its time is over. Servers it does not reach read the list themselves ([Blocking addresses](docs/en/31-security.md#blocking-addresses)).
- **Files of every kind from Claude** — PDF, Word, Excel and PowerPoint files, charts and pictures. Look at them in the panel, and download them as they are or in another format; answers, conversations, analyses and meeting notes can be downloaded too ([Files and downloads](docs/en/11-assistant.md#files-and-downloads)).
- **Claude runs code** — in a closed sandbox at Anthropic it calculates with your numbers and makes files that need a program. You can turn it off ([The sandbox](docs/en/11-assistant.md#the-sandbox)).
- **Boards that change when you say so** — tell Claude what should be different. It works out what to add, change, move or remove, leaves everything else alone, and shows each change before and after, so you can leave some out ([Claude and your boards](docs/en/32-dashboards-views-search.md#claude-and-your-boards)).
- **Ten more widgets** — gauge, ranking, heat map, status history, on call, deploys, pipelines, security, certificates and keys, and costs. Queries have six more views, such as cards and a funnel ([Widgets](docs/en/32-dashboards-views-search.md#widgets)).
- **Tables people can work with** — turn on a search box, filters for the columns you choose, sorting and pages, each only if you want it. Lists such as incidents and deploys have search and pages too ([Searching, filtering and paging a table](docs/en/32-dashboards-views-search.md#searching-filtering-and-paging-a-table)).

### Improved

- **Docker and customers' servers** — a page lists every container with its state, its processor and memory beside its limits, its ports, its restarts and why it stopped, also with Compose, Swarm, Podman and systemd. When a name is not found, it names the ones that look like it ([Remote access](docs/en/44-remote-access.md#working-with-a-customers-server)).
- **Servers that do not answer** — the page of a database, Redis or NATS server now shows what the place it runs in knows: whether it runs there, how many copies do, and why it stopped.
- **The web server of a customer** can be checked too: with the new permission `config` wizmoni reads its configuration, and passwords and keys are taken out on their server ([What the customer can allow](docs/en/44-remote-access.md#what-the-customer-can-allow)).
- **Services of which one copy keeps falling over** show as **Degraded** instead of healthy.
- **Collect now** renews the page at once, and queries offer the containers and pods they know as a list.
- **Costs** have a tab on resources of every kind, and scans, forecasts and rules cover machines too.
- **Environments** start empty or from another one: settings come with their values, secrets as names that wait for a value of their own. Importing says beforehand what happens to each name, and values can be copied, compared and deleted several at a time ([Starting from another environment](docs/en/41-environments-secrets.md#starting-from-another-environment)).
- **Requests for approval** show every plain setting with its current and its new value, also for imports and copies ([Approvals](docs/en/41-environments-secrets.md#approvals)).
- **Servers that fetch their values** get the command with the right address, and **Try the address** says whether wizmoni or something in front of it answers there ([Servers that fetch values themselves](docs/en/41-environments-secrets.md#servers-that-fetch-values-themselves)).
- **The audit log** can also be copied to Amazon S3 and Azure Blob Storage ([Audit log export](docs/en/31-security.md#audit-log-export)).
- **The image registry of a product** can be Amazon ECR or Azure Container Registry, with logins that end by themselves. When you save, wizmoni tries the login ([Image registry](docs/en/43-onprem.md#image-registry)).
- **Room for long questions and many files** — wherever you write to Claude, the limits are now those of Claude itself: texts of about 2,500,000 characters, and 600 pictures and PDF pages or 90 MB of files with one message. When something is too much, the answer says by how much ([Files, charts and drawings](docs/en/11-assistant.md#files-charts-and-drawings)).
- **Bots** hold as much role text and knowledge as their model can read, and you set how many files a message may bring, how large they may be and how much of the conversation Claude reads again ([Identity](docs/en/38-bots.md#identity-a-bot-is-who-you-name-it)).
- **Reviews** of pull requests, releases and conflicts read about three times as much of the change ([Pull requests](docs/en/34-delivery.md)).
- **WhatsApp conversations** show which message, product or ad a person means, their reactions, edits and deletions, a new number, and who no longer wants marketing messages. Claude knows it too, and now answers locations, contact cards, orders and form answers.
- **Reasons from WhatsApp** are written in plain words with what to do, for templates down to the placeholder that is missing, and also for what Gateway passes on.
- **Arranging a board** — a widget goes where you hold it, also into a gap. Only the ones in its way move, and they go back when you drag on. The page scrolls at its edges, Esc puts everything back, and undo covers whatever you did ([Arranging a board](docs/en/32-dashboards-views-search.md#arranging-a-board)).
- **Metric charts** are drawn as areas, lines, stacks or bars, with the time before as dashed lines, warning lines and a table of the values ([Charts and numbers](docs/en/32-dashboards-views-search.md#charts-and-numbers)).
- **Notifications** also say when blocking stops working somewhere, and when it works again ([Notifications](docs/en/31-security.md#notifications)).

### Fixed

- **wizmoni under a path**, such as `example.com/wizmoni`: after you created or chose an environment, nginx could answer with its own 404 page, because the address had lost the path. The environment itself was saved ([nginx answers 404 under a path](docs/en/17-troubleshooting.md#nginx-answers-404-under-a-path)).
- **Environments that ask for approval** took over values from a target without it, and an import let people who may only change settings replace a secret. Both now ask for the approval and the right they need.
- **A lost connection** while you saved in Environments replaced the page with an error, and what you had typed was gone. The form now stays open and says what to do.
- **An import** that replaced a value ignored the kind you had chosen for it.
- **A project** with an environment that keeps its secrets in Vault or in the secret store of a cloud could not be deleted.
- **Docker containers** without a health check, or still starting, were shown as not ready. Their memory counted the file cache, so databases looked almost full, and containers with less than one processor looked idle.
- **Stopped and renamed containers** disappeared from the page without a reason, and a service with several containers could take too long to be read at all.
- **Every run of a job** was taken for a deploy. It filled the list of deploys and held the findings of the job back ([Deploys](docs/en/27-reliability.md#deploys)).
- **A flow that resizes a service** set the same size again at every run when it was written in another way, such as `1000m` and `1`. It now changes nothing and says so.
- **WhatsApp templates** failed through Meta and Gateway although they were set up correctly. Placeholders written as numbers, the way WhatsApp Manager shows them, went out without their values. Placeholders used twice, links with a path, `en` beside `en_US`, and titles with a picture, a place or a product were wrong too.
- **One refused WhatsApp message** marked the whole number as broken, and a greeting that did not go out kept the bot from answering at all.
- **An order** from a template's catalog button did not take the flow further.
- **The answer for the daily limit** went out again for every further message, and those messages were missing in the conversation.
- **Searching a bot's conversations** for `%` or `_` also found conversations without them.
- **Bots with very many conversations** opened slowly, and a search could run for minutes. Lists, pages and searches now take a moment, and a search that would take too long says so and shows what it found.
- **Moving widgets** on a board was not reliable: they slipped from the pointer, landed beside the place you chose, could not go into a gap, and one move rearranged the whole board.
- **Changing a board with Claude** replaced all of it. One setting Claude got wrong lost the rest of its plan, and so did a board name that was already taken.
- **SQL on a board** could be stored by people who may edit boards but not write queries. It now needs the permission for queries.
- **Days** in queries, charts and reports were shown with a time, or as the day before in time zones west of UTC.
- **Charts** cut long amounts and the last labels, let time labels overlap and gave two lines almost the same color. A board shared for a chosen period showed no incidents.
- **Scan results** of a whole project left out details such as the account or the address, some steps named the wrong role or setting, and an attack was listed twice on its resource.
- **A resolved incident** looked like a new alarm among the notifications in the panel.
- **An answer of Claude that could not be read** appeared as raw data. The panel now says what happened.
- **Percent signs** stood on the wrong side of the number on many Turkish pages.
- **Names of audit log destinations** were refused when they held letters such as é or ş.
- **A bot's page** sent more than it showed: people whose role opens Bots, but not every tab of a bot, could find webhook secrets, hints of keys, e-mail addresses and knowledge in the page's data. It now sends only what their tabs show.
- **Flows that start with a deploy** did not start for deploys sent through the API, or noted on a console without background jobs. They now start within seconds, once for each deploy ([Triggers](docs/en/08-flows.md#triggers)).
- **Behind the built-in HTTPS proxy**, a caller could name another address as its own. The proxy now always passes on the real one.
- **An incident address without a number** shows that the page does not exist instead of an error.
- **The mobile on-call view** had no icon in the browser tab.
- **Dialogs** closed when you clicked beside them, and what you had typed was gone. They now stay open until you close them with ×, **Cancel** or Esc, and Esc closes only the one on top.

### Upgrade notes

- Eleven database migrations (`20261231239000_api_and_web_chat` to `20270101000100_large_conversations`), applied when the container starts. They add sixteen tables, several columns and indexes and delete nothing.
- AWS bills what is read from CloudWatch and Cost Explorer: about 3 dollars a month for an API on ECS, less than one for an RDS database, and one cent for each request to Cost Explorer ([What reading costs](docs/en/48-clouds.md#how-fresh-it-is-and-what-reading-costs)).
- Docker containers show less memory than before, because the file cache is no longer counted. Look at the thresholds you set yourself.
- Customers' servers need the current script (agent 1.2.0) to show limits, ports and reasons; everything else goes on working with the former one ([Keeping the script current](docs/en/43-onprem.md#keeping-the-script-current)).
- The Google Cloud firewall or Cloud Armor policy you had chosen for blocking stays in use and is listed as a place under **Security → Settings**. A flow that blocks needs at least one place from now on; until you add one, it records the attack and blocks nothing ([Adding a place](docs/en/31-security.md#adding-a-place)).
- Channels that take only chosen notifications do not get **Blocking not working** and **Blocking works again** until you tick them.
- Deep scans now also try 46 ports on your own public addresses and send test inputs to your own sites. They change nothing, but show up in your logs as `wizmoni-security-check`. Some new checks need further read rights and say which ([What is checked](docs/en/31-security.md#what-is-checked)).
- With the Anthropic API, Claude may run code in Anthropic's sandbox from now on. Files stay there for up to 30 days, and after 1,550 free hours a month an hour costs $0.05. Turn it off under **Settings → Assistant** ([The sandbox](docs/en/11-assistant.md#the-sandbox)).
- A web server in front of wizmoni must accept larger uploads: `client_max_body_size 100m;` in nginx.
- Paired machines need agent 1.4.0 for long texts and more than ten files: `node ~/.wizmoni-agent/wizmoni-agent.mjs update`.
- Developers and viewers see the new **SDK** pages, without your bots. Close it for a role under **Settings → Roles and permissions** if you like.
- The API server is off until you set `WIZMONI_API=on`. Behind your own nginx, add the `/v1/` location ([The API server](docs/en/15-docker.md#the-api-server)).
- If people you do not fully trust could open Bots without seeing its channels, renew the verify tokens and secrets of your WhatsApp and Meet connections.

## 0.1.0-beta.19

### New

- **Security scans** — wizmoni checks every resource for weak spots with 60 checks chosen by its kind: open ports, missing passwords and encryption, security headers, risky container settings, versions without fixes, missing backups. Choose what is scanned, how deep (quick, standard, deep) and how often; every scan is kept with each result and compared with the one before ([Scans](docs/en/31-security.md#scans)).
- **Attacks** — the logs of your sites, databases and ZITADEL are watched for break-in attempts, scanners, password guessing, bots and floods, by the OWASP Top 10. Each attack shows who, what, how far it got and what to do ([Attacks](docs/en/31-security.md#attacks)).
- **Answers to attacks** — block addresses by hand, through the Google Cloud firewall or Cloud Armor, or let a flow do it. Flows start on an attack or a scan result, and Slack, email and the other channels tell you about what is critical ([Automatic answers](docs/en/31-security.md#automatic-answers)).
- **Security with Claude** — an analysis and an action plan for the project, a scan, an attack or a resource. The assistant answers questions about all of it, and proposes scans and blocks for you to approve ([Claude](docs/en/31-security.md#claude)).
- **ZITADEL** — a resource for your sign-in server, self-hosted or Cloud: sign-ins, events, audit log, organizations, users, policies and projections, with its own findings, queries, logs and export ([Watching ZITADEL](docs/en/46-zitadel.md)).
- **Web servers and proxies** — nginx, NGINX Plus, Traefik, Caddy, HAProxy, Envoy and Apache: requests, errors, speed, upstreams, certificates and configuration, read from the status page, the metrics or the access log ([Web server / proxy](docs/en/45-web.md#web-server--proxy)).
- **Web apps** — Next.js, React, Vue, Nuxt, Angular and more: the pages you name with speed, size, headers, compression and broken files, next to the platform the app runs on ([Web app](docs/en/45-web.md#web-app)).
- **Product groups** — the different servers of one product in one place, such as ZITADEL with its PostgreSQL and its proxy, with joint health, an own page and one backup for all of it ([Product group settings](docs/en/03-projects-resources.md#product-group-settings)).
- **The right kind for each resource** — resources added from a server are recognised by image, settings, name and ports, with the reason beside them, instead of ending up as a worker. **Review kinds** corrects the ones you already have and keeps their history ([Recognising and changing a kind](docs/en/03-projects-resources.md#recognising-and-changing-a-kind)).
- **Files for and from Claude** — add pictures, PDFs, Office documents and text wherever you write to Claude. Answers can hold files to preview and download, charts, diagrams and colored code ([Files, charts and drawings](docs/en/11-assistant.md#files-charts-and-drawings)).
- **Claude as advisor for bots and flows** — it knows the bot as it is, says what is missing, explains, and prepares changes as cards that you look at and apply, up to a whole new bot ([Claude as your advisor](docs/en/38-bots.md#claude-as-your-advisor)).
- **Single permissions** — every area opens into a tree of more than 200 permissions, each with an explanation. Keep Resources open and close only its queries, for a role, a person, one project of a person, or everyone in a project ([Single permissions](docs/en/12-settings-security.md#single-permissions)).
- **Real tests of WhatsApp flows** — send a flow, a part of it or several in a row to your own numbers through Meta or Gateway, and watch each conversation in a phone, also in a large window ([Test with real messages](docs/en/42-whatsapp-flows.md#test-with-real-messages)).
- **Schedules for flows** — start and end dates, days and hours, a message while closed, and pause ([Schedule and pause](docs/en/42-whatsapp-flows.md#schedule-and-pause)).
- **Export and import of a bot** — the whole bot in one file, as a backup or for another wizmoni, without its keys ([Backing up and moving a bot](docs/en/38-bots.md#backing-up-and-moving-a-bot)).
- **Backups for the new kinds** — ZITADEL exports, web server configurations and whole product groups, and a **Backups** tab on each resource ([Strategies](docs/en/09-backups.md#strategies)).

### Improved

- **People** get a role per project. A new person sees no project until somebody adds them ([Projects of a person](docs/en/12-settings-security.md#projects-of-a-person)).
- **Bots** can read the photos and documents people send on WhatsApp and Slack ([Files people send](docs/en/38-bots.md#files-people-send)).
- **Answers of Claude** go on when you leave the page, and **Stop** ends one.
- **Workers, APIs, web apps, proxies and ZITADEL** can be changed into one another without losing history or relations.
- **A resource that gives nothing to read** now says so and is shown as unknown, instead of running.
- **Notification channels** explain each kind of notification beside its box ([Notifications](docs/en/10-notifications.md)).
- **Why a collection failed** is shown in your language, on the resource, in its finding and to Claude.

### Upgrade notes

- Seven database migrations (`20261231232000_access_tree` to `20261231238000_bot_tests`), applied when the container starts. They add twelve tables and several columns and delete nothing.
- People, open invitations and sign-ins you have now keep opening all projects. Only people added from now on start without one; give them their projects while you add them. Roles keep their levels, and who could run load tests and chaos experiments still can.
- Each project gets a daily standard scan at 03:20, and logs are looked through for attacks every five minutes. Both only read. Pause the plan under **Security → Scans**, or the watch under **Security → Settings**.
- A web server in front of wizmoni must accept larger uploads: `client_max_body_size 32m;` in nginx. Under a path, let the stream location cover the bot advisor too ([Under a path, behind nginx](docs/en/15-docker.md#under-a-path-behind-nginx)).
- Slack bots read files only with the scope `files:read`: add it to the Slack app and install the app again.
- Machines paired with Claude Code need agent 1.3.0 for files: `node ~/.wizmoni-agent/wizmoni-agent.mjs update`. On customers' servers, the current script brings the agent that reports images and ports.

## 0.1.0-beta.18

### New

- **Remote access to customers' servers** — with the customer's permission you see and operate their server like one of your own: resources with metrics, findings, logs, queries, checks and backups, restarts, settings and the commands of your product. The customer opens it with one command, chooses what it allows and until when, and can pause or end it at any moment ([Remote access](docs/en/44-remote-access.md)).
- **Safe by design** — a small agent on the customer's server opens the connection itself, so no port is opened there. It checks every request against the customer's choices, reads databases with users that can only read, keeps all passwords on the server and writes a log the customer can read. The connection has its own encryption, and nothing is answered before you have compared a check code with the customer ([How the server is protected](docs/en/44-remote-access.md#how-the-server-is-protected)).
- **Machines** — a new kind of resource for a customer's server: processor, memory, disks and the product's containers, with findings for a disk that fills up, memory that runs out and containers that stop or keep restarting ([Projects and resources](docs/en/03-projects-resources.md#resource-kinds)).
- **Settings on a customer's server** — an environment can send its values to it. The server keeps the old settings, restarts what changed and returns to them when a service does not come back healthy ([Settings](docs/en/44-remote-access.md#settings)).
- **Your own name for the script on customers' servers** — `wizmoni-onprem.sh` is no longer a fixed name. A product says what the script is called, also in a subfolder, and where the product lies; a customer can have its own. Commands, packages and e-mails follow, and a server reports where its script really is ([The script on the servers](docs/en/43-onprem.md#the-script-on-the-servers)).
- **Get the script** — hand it over in three ways: the server downloads it, you copy it as a file, or you paste one command into a terminal. Each way checks that it arrived unchanged, puts it in place and never overwrites another file ([Connecting the servers](docs/en/43-onprem.md#connecting-the-servers)).
- **Products of every kind** — besides Docker Compose, the script now watches and upgrades Compose projects in other folders, Docker stacks, single containers and systemd services. Docker is needed only when the product uses it, and a product that runs in yet another way, such as on Kubernetes, is judged by its health address ([How the product runs](docs/en/43-onprem.md#how-the-product-runs)).

### Improved

- **The health address** of a release is now checked before an upgrade, waited for on the way back and shown on the server's card.
- **A service that keeps crashing** no longer passes for healthy after an upgrade: one without a health check of its own has to stay up for ten seconds.
- **The first upgrade with the script** can go back even when the installed version knew nothing of it: a release names the start script for that with `formerStart` ([Publishing a release](docs/en/43-onprem.md#publishing-a-release)).
- **In closed networks** the package's `README.txt` lists the exact commands for each server and leaves the images out when the release has none.
- **Claude** reads a customer's server only when that customer allowed it; otherwise its resources are left out of every question and analysis ([What Claude sees](docs/en/44-remote-access.md#what-claude-sees)).
- **Notifications** tell you when a customer opens, changes or closes remote access, and when their server is not connected ([Notifications](docs/en/10-notifications.md)).

### Upgrade notes

- Three database migrations (`20261231220000_remote_access`, `20261231230000_product_script`, `20261231231000_installation_place`), applied when the container starts. They add one table and four columns and change no data.
- Servers that are connected already keep working: their script, its name `wizmoni-onprem.sh`, their folder `.wizmoni-onprem` and the old download addresses all stay valid. New servers get `onprem.sh` and `.onprem` unless you choose otherwise under **Products → Settings → Script on the servers**.
- Those servers have an older script that cannot do what is new here. Each server's card says so, and **Script** there shows the commands that replace it once ([Keeping the script current](docs/en/43-onprem.md#keeping-the-script-current)).
- Scripts in your releases now find their values in `RELEASE_FROM`, `RELEASE_TO`, `RELEASE_ROLE`, `RELEASE_APP`, `RELEASE_BUNDLE` and `RELEASE_BACKUP`. An older script on a server knows only the former names that begin with `WIZMONI_`, and a new server only the new ones, so write `${RELEASE_TO:-$WIZMONI_TO}` while you have both.
- In your CI, the release script is now called `onprem-release.sh` and reads `RELEASE_KEY` and `RELEASE_TOKEN`. A file still named `wizmoni-release.sh` keeps reading `WIZMONI_RELEASE_KEY` and `WIZMONI_RELEASE_TOKEN`.
- Nothing opens by itself. For remote access, bring the current script to your customers' servers, and add `access/profile.json` to a release if you like ([Preparing your product](docs/en/44-remote-access.md#preparing-your-product)).
- The new addresses are below `/api/onprem/access/`, so a domain that passes on `/api/onprem/` needs no change. A proxy in front of wizmoni must allow a request to wait for 30 seconds.

## 0.1.0-beta.17

### New

- **On-premises customers** — manage the installations of your product at customers whose servers you cannot reach. A project whose type is on-premises or hybrid gets the **On-prem** page: the customer, the licence, the version, the servers and what to do next. The servers ask wizmoni over HTTPS; wizmoni never connects to them ([On-premises customers](docs/en/43-onprem.md)).
- **Licences** — issue a signed licence from a plan or your own values, with a last day, a right to updates, a number of servers, limits and features. Your product verifies it without a connection, a renewal arrives without a restart, reminders go out 60, 30 and 7 days before the end, and an ended licence never stops a running system ([Licences](docs/en/43-onprem.md#licences)).
- **Releases signed in your CI** — a release carries its images by digest, its files, its upgrade steps and what is new. It arrives as a draft; you open it to pilot customers, then to everyone, and can withdraw it. Your signing key stays in your CI, so nobody can make a customer's server install something else through wizmoni ([Publishing a release](docs/en/43-onprem.md#publishing-a-release)).
- **Upgrades that go back by themselves** — the customer runs one command, or approves a maintenance window in which the servers start on their own, one after the other. The tool checks the signature, the licence, the free space and the health before it changes anything, and puts the previous version back when the new one does not become healthy or the upgrade is cut off ([Upgrading](docs/en/43-onprem.md#upgrading)).
- **Closed networks** — one signed file carries the licence, the release and, if needed, the images. The server installs it with the same command and the same checks, and writes a report you can import ([In a closed network](docs/en/43-onprem.md#in-a-closed-network)).
- **Products** — a console page with every customer's version, licence and servers side by side, filters for those that need attention, and e-mails to the customers you choose, in their language ([Setting up a product](docs/en/43-onprem.md#setting-up-a-product)).

### Improved

- **WhatsApp flows** can be exported from the list, one by one or all flows of a bot in a single file, and read back on another bot ([Copy and move flows](docs/en/42-whatsapp-flows.md#copy-and-move-flows)).
- **The assistant** can tell which version a customer runs, when the licence ends and which version comes next, within the person's access ([What the assistant may read](docs/en/11-assistant.md#assistant-access)).
- **Notifications** have a group for installations: a licence about to end, a new version for a customer, the answer to a maintenance window, the result of an upgrade, and a server that stopped reporting ([Notifications](docs/en/10-notifications.md)).
- **Security** lists the connections of customers' servers next to your other tokens ([Keys, certificates and tokens](docs/en/31-security.md#keys-certificates-and-tokens)).

### Upgrade notes

- One database migration (`20261231210000_onprem`), applied when the container starts. It adds ten tables and changes no data. Projects stay as they are; an existing on-premises or hybrid project only gets the new page.
- Two new areas appear under **Settings → Roles and permissions**. Developers can operate **On-prem installations** and **Products**, viewers can see both, and support can see the installations; change this there if you want it otherwise.
- To let customers' servers reach wizmoni, give them a domain that passes on only `/api/onprem/` and keep the console private ([Address for customer servers](docs/en/43-onprem.md#address-for-customer-servers)).
- Licence keys kept in wizmoni are encrypted with `AUTH_SECRET`: keep it the same and back it up with the database, or new licences need a new key that every customer's product has to learn.

## 0.1.0-beta.16

### New

- **WhatsApp flows** — a bot can lead a person through a guided conversation: messages with buttons, lists, pictures and cards to swipe, questions whose answers are checked and saved, forms, approved templates, WhatsApp Flows, waits and reminders, verification codes, requests to your own systems and a hand-over to your team. Flows can open one another and come back, and they work for numbers connected through Meta and through Gateway ([WhatsApp flows](docs/en/42-whatsapp-flows.md)).
- **Start messages next to a general bot** — a message such as `DEMO`, a link or a QR code starts its flow. Outside the flows the bot stays a general assistant: it offers its flows when it introduces itself and starts one when a person asks for it in their own words. Or let a bot only follow its flows; then it needs no Anthropic API key ([How a flow starts](docs/en/42-whatsapp-flows.md#how-a-flow-starts)).
- **Build flows by describing them** — tell Claude what should happen, or attach notes or a PDF, and it returns one or more linked flows as drafts, with questions about what is still open. Changing a flow works the same way, and every changed step is marked before you apply it ([Describe it to Claude](docs/en/42-whatsapp-flows.md#describe-it-to-claude)).
- **A map, a trial and checks** — build a flow on a map or as a list, starting from one of six ready-made flows, and play it in the console as the person would see it. The checks name everything WhatsApp would refuse, and nobody sees a change before you publish it. A page per flow shows how many people started it, how far they got and what they answered ([Try, check and publish](docs/en/42-whatsapp-flows.md#try-check-and-publish)).
- **Templates and WhatsApp Flows ready to paste** — for everything a flow needs in WhatsApp Manager, wizmoni writes the name, category, texts, samples and JSON ([Templates and WhatsApp Flows](docs/en/42-whatsapp-flows.md#templates-and-whatsapp-flows)).

### Improved

- **WhatsApp conversations** show buttons, lists, cards, templates and the flow and step each message came from, not only its text.
- **Tabs on small screens** scroll to the one you are on.

### Upgrade notes

- One database migration (`20261231200000_bot_flows`), applied when the container starts. It adds four tables and changes no data. Your bots answer as before until you publish a flow.
- If a separate domain in front of wizmoni passes on only `/api/bots/whatsapp/`, let it pass on everything under `/api/bots/` before you use flows ([What it needs](docs/en/42-whatsapp-flows.md#what-it-needs)).
- The keys of request steps are encrypted with `AUTH_SECRET`: keep it the same, or they cannot be read any more. Requests to private addresses need `WIZMONI_SOURCES_ALLOW_PRIVATE=true`, as for the sources of bots ([Private networks](docs/en/38-bots.md#private-networks)).

## 0.1.0-beta.15

### New

- **Environments and secrets** — keep the variables and secrets of every environment in one place under **Operate → Environments**, compare environments side by side, and send the values to GitHub, GitLab, Cloud Run, Kubernetes, Docker or a `.env` file on a server. wizmoni reads the target first and shows what would be added, changed or removed; once an hour it checks whether someone changed a value by hand ([Environments and secrets](docs/en/41-environments-secrets.md)).
- **A guide for each kind of secret** — passwords, connection addresses, API keys, signing keys, certificates and pipeline keys each say where such a value should live and how to change it without an outage. wizmoni points out a test key in production, a secret shared between environments, a secret stored as a plain setting, a certificate about to end and a value that is due for renewal, and keeps every version so you can bring one back ([Values](docs/en/41-environments-secrets.md#values)).
- **Your own secret store** — secrets are kept encrypted in wizmoni, or in Google Secret Manager, HashiCorp Vault or OpenBao, chosen per environment. Servers can also fetch their values themselves with a read-only key for one environment ([Secret stores](docs/en/41-environments-secrets.md#secret-stores)).
- **Approvals and controlled access to secrets** — a protected environment changes only after a second person approves. Secrets are never shown unless the environment allows it, and then one at a time, to people who may configure secrets, after they type their password ([Approvals](docs/en/41-environments-secrets.md#approvals)).
- **Each person's access on one screen** — **Settings → People** lists everyone and opens a page per person: role, permissions by area, assistant data and projects, with what differs from the role marked, a preview of the pages the person sees, their access history and a copy from another person. The owner can change everyone, admins only people below them, and an owner can now narrow a single admin ([One person's access](docs/en/12-settings-security.md#one-persons-access)).
- **Seven themes for the whole console** — an owner picks one under **Settings → Appearance** and every open console changes within seconds, without a new installation. The themes differ in where the menu is, type, density and shapes, not only in color, and each has a dark and a light version: Observatory, Control room, Classic console, Report, Terminal, Glass and High contrast ([Themes](docs/en/12-settings-security.md#themes)).
- **Create a bot by describing it** — tell Claude what the bot is for and it fills in every setting, asks about what is missing and changes the draft as you ask. You review and edit it; no bot exists until you create it. Filling in the form yourself still works ([Creating a bot](docs/en/38-bots.md#creating-a-bot)).

### Improved

- **Sidebar and small screens** — the icons of the narrowed sidebar keep their size. Pages share one header, one set of tabs and one way back, and tables, forms and dialogs fit phones and tablets.
- **Clearer pages when something goes wrong** — a page that does not exist or cannot load keeps the menu, says what happened and offers to try again.

### Upgrade notes

- Two database migrations (`20261231180000_environments`, `20261231190000_admin_exceptions`), applied when the container starts. The first adds tables and changes no data. The second removes permission exceptions left over from before someone became an admin; they had no effect, and without this they would now narrow that admin.
- **Admins can no longer make someone an admin or change another admin**; only an owner can.
- Environments and Secrets are two new areas. Owners and admins may configure them, developers may operate them, and the other roles do not see them until you allow it, also when you had changed the role ([Who may do what](docs/en/41-environments-secrets.md#who-may-do-what)).
- Secrets kept in wizmoni are encrypted with `AUTH_SECRET`: keep it the same, or they cannot be read any more.
- Sending values to GitHub needs more permissions on the connected token, and sending to GitLab needs the Maintainer role ([Notes for each target](docs/en/41-environments-secrets.md#notes-for-each-target)).

## 0.1.0-beta.14

### New

- **Several help centers per project** — a project can run up to twenty help centers, each for one purpose (customers, API developers, partners), with its own pages, languages and design. Create one blank or let Claude build it from a description, duplicate, reorder or delete it ([Help centers of a project](docs/en/39-help-center.md#help-centers-of-a-project)).
- **Domains and your own address layout** — each help center can have up to ten domains, each optionally bound to a language, and none has to live under `/help`: choose how languages appear (a prefix, a prefix for every language, or a domain per language), whether pages sit flat or under their section, the search address, a base path and your own redirects. Claude can set up the routing from a description too ([Domains and routing](docs/en/39-help-center.md#domains-and-routing)).
- **Multilingual content, translated by Claude** — each page has a status per language (missing, draft, published, outdated when the source changed after translating), a side-by-side view of the source, and its own address per language. The **Languages** tab shows every page × language, and Claude translates many pages into many languages at once, as drafts or published, following your glossary ([Languages](docs/en/39-help-center.md#languages)).
- **Semantic search** — help centers and bot sources are searched by meaning as well as by words, so a question finds the right page even when it shares no word with it, across languages. Embeddings come from a local multilingual model (default, nothing leaves the server), Voyage AI or OpenAI, and are kept in PostgreSQL, with `pgvector` when available ([Semantic search](docs/en/40-semantic-search.md)).
- **External sources and MCP for bots** — besides the help center, a bot can answer from documentation pages and whole sites you add (indexed and kept in sync, and read live when needed) and from remote MCP servers. Every answer records which help pages, passages and MCP tools it used, shown under each answer and in the **Sources** tab ([External sources](docs/en/38-bots.md#external-sources)).
- **Prompt caching for bots and the assistant** — the stable parts of every request (instructions, tools and the conversation so far) are cached at Anthropic, so follow-up questions cost less and answer faster; cache reads and writes are shown with each answer's tokens.
- **Editor and Support roles with editable permissions** — permissions are now set per area (resources, logs, dashboards, help center, bots and more) on four levels: none, view, operate and configure. Developer (which replaces Operator), Editor, Support and Viewer start from defaults that owners and admins can change, every person can get their own exceptions, and Claude can suggest a person's role and permissions from a description of what they do ([Roles](docs/en/12-settings-security.md#roles-and-permissions)).
- **An assistant that reads everything it is allowed to** — the assistant now runs read-only SQL on ClickHouse and PostgreSQL, reads Redis values and NATS message contents, reads logs with their full payloads and request and response bodies, traces, the audit log, notifications, the security inventory, flows and backups and bot conversations, instead of saying it cannot reach them. Every read is recorded in the audit log ([Reading any data](docs/en/11-assistant.md#reading-any-data-sql-payloads-traces-and-the-audit-log)).
- **Assistant access per role and per person** — owners and admins always have full access; for everyone else owners and admins choose which of twenty kinds of data the assistant may read, per role and per person ([Assistant access](docs/en/11-assistant.md#assistant-access)).

### Upgrade notes

- Six database migrations (`20261231120000_roles_claims`, `20261231130000_help_centers`, `20261231140000_knowledge`, `20261231150000_assistant_access`, `20261231160000_help_design`, `20261231170000_developer_role`), applied when the container starts. Each help center's domain moves to the new domains table and keeps working.
- **The Operator role is now Developer.** Every operator, invitation, project role and SSO role mapping becomes developer; `OPERATOR` is still accepted in SSO role maps. Developers can also set up resources, flows and tests. A customized operator role is not carried over ([Roles](docs/en/12-settings-security.md#roles-and-permissions)).
- The image now ships `pgvector` for its embedded PostgreSQL. With your own PostgreSQL, install `pgvector` for fast semantic search on large help centers; without it search still works.
- The local embedding model (about 135 MB) is downloaded only from **Settings → Assistant → Semantic search**, or at start with `WIZMONI_EMBED_AUTO_DOWNLOAD=true`; until then search works by words ([Install](docs/en/02-install.md)).

## 0.1.0-beta.13

### New

- **Bots** — the new **Bots** section builds assistants for a job: each has its own name, role and instructions, knowledge, project access, Claude model and daily limits, and answers on Slack, WhatsApp and Google Meet with the same behaviour on every channel. A bot introduces itself only by the name you give it, never as Claude, the AI model or the panel behind it, and never claims to be a person. Start from a purpose (team assistant, customer support, meeting assistant, reporter or custom), duplicate a bot or turn it off everywhere at once, and ask it questions as yourself or as an outsider with **Try the bot** before you connect a channel ([Bots](docs/en/38-bots.md)).
- **Access per project, enforced on every read** — a bot reads only the projects you give it and, in each, only the kinds of information ticked: status page, resources, findings, incidents, metrics, logs, release flows, CI/CD, tests, jobs, costs and dashboards, optionally limited to chosen resources. Customer bots read only the public status page and the published help center and never send links to the panel; when a Slack channel lets only panel members ask, each person's own role narrows the bot's access further ([Access](docs/en/38-bots.md#access-projects-and-what-the-bot-may-read)).
- **Every conversation kept, with hand-off to the team** — the **Conversations** tab shows who asked what and every answer with its model, tokens, time and the tools it used. A support bot hands the conversation to a person when it cannot help or someone asks for a human, and the team can take over, hand it back, close or reopen it ([Conversations](docs/en/38-bots.md#conversations)).
- **WhatsApp bots** — a bot answers a WhatsApp Business number through Meta's Cloud API, for anyone who writes or only listed numbers: it greets new conversations, shows that it read the message and is typing, answers in WhatsApp formatting, and the team can **Reply as the team** from the conversation page within WhatsApp's 24-hour window ([WhatsApp](docs/en/38-bots.md#whatsapp)).
- **Google Meet bots with notes and action plans** — send a bot to a Google Meet call now or at a set time, through Recall.ai or your own Attendee server. It keeps a transcript, answers questions addressed to it by name in the chat or by voice within its access, and when it leaves writes the notes: a summary, the topics, decisions, open questions and an action plan with owners and due dates. Every meeting has its own page with the notes, an action plan to tick off, the questions the bot answered and the full transcript ([Meetings](docs/en/38-bots.md#meetings)).
- **WhatsApp numbers through Gateway** — besides Meta's Cloud API, a bot can answer a WhatsApp number activated in Gateway with the Gateway app's API key: wizmoni checks the key with a sandbox request that sends and charges nothing, shows the webhook address and secret to enter in the Gateway Dashboard, and turns away events that do not carry the secret ([Gateway](docs/en/38-bots.md#gateway)).
- **Delivery of every WhatsApp message** — each answer of the bot and each reply of the team shows whether WhatsApp sent, delivered or read it, or why it could not be delivered, and an open WhatsApp conversation refreshes itself, so the team can follow it live and step in from the same page ([WhatsApp](docs/en/38-bots.md#whatsapp)).
- **Bots in many languages** — a bot answers in the language each person writes in, or always in one language: Turkish, English, German, French, Spanish, Italian, Portuguese, Dutch, Russian or Arabic. It can be limited to the languages it speaks, with a main language for everyone else, and it translates your greeting and hand-off message. New settings shape it further: an empathetic tone, the form of address, emoji and topics to stay away from. Google Meet meetings run in any of these languages too, with the notes in the meeting language and spoken answers in the voice's language ([Identity](docs/en/38-bots.md#identity-a-bot-is-who-you-name-it), [Google Meet](docs/en/38-bots.md#google-meet)).
- **Customize a bot with Claude** — the new **Claude** tab turns a description of the bot, and optionally your FAQs, documents or policies, into proposed settings and knowledge entries shown next to the current values; you apply only what you tick, and Claude sees no project data or conversations ([Customizing with Claude](docs/en/38-bots.md#customizing-with-claude)).
- **The WhatsApp webhook address on every number** — each number's card shows where its messages and delivery updates arrive and are stored, and an optional webhook domain per number lets Meta or Gateway reach wizmoni on another public address. The Slack, WhatsApp and Meet forms stay open side by side while you add channels ([WhatsApp](docs/en/38-bots.md#whatsapp)).
- **Help center** — each project can publish a help center: the product's guide, frequent questions, troubleshooting pages and error codes with what to do about each, written in sections and pages like a small CMS with steps, callouts, tabs, cards, questions and error blocks, a live preview, drafts kept apart from the published copy, search, and its own domain. Claude plans the sections and pages from your notes and reference material, or writes and improves a single page, using only what you give it ([Help center](docs/en/39-help-center.md)).
- **Help center in several languages** — offer the help center in up to ten languages at once: each language has its own addresses (`/en/…`), site texts, section texts and page versions with their own drafts and publishing, and Claude can translate a page for you. Readers switch languages at the top of the site, see a short note on pages not translated yet, Arabic is laid out right to left, and search engines get `hreflang` links ([Languages](docs/en/39-help-center.md#languages)).
- **Support bots answer from the help center** — the new **Help center** information lets a bot search the published pages, read them and answer from them with the page's address; customer bots can use it, and every preset access level includes it ([Support bots](docs/en/39-help-center.md#support-bots)).

### Upgrade notes

- Five database migrations (`20261229090000_bots`, `20261230090000_bot_meetings`, `20261231090000_bot_delivery`, `20261231100000_help_center`, `20261231110000_help_languages`), applied when the container starts. The last three record the delivery of WhatsApp messages, add the help center tables and its languages. The first two add tables for bots, their channels, conversations and meetings, and move each Slack bot from **Settings → Slack** into **Bots** with its name, tokens, projects, information, channels, limits, model and role text; its Slack app keeps working without changes, and earlier threads stay under **Assistant** ([Upgrading from 0.1.0-beta.12](docs/en/38-bots.md#upgrading-from-010-beta12)).
- Bots answer with the Anthropic API, so they need an API key under **Settings → Assistant** (or `ANTHROPIC_API_KEY`).
- The Gateway API address and version come from `WIZMONI_GATEWAY_API_URL` and `WIZMONI_GATEWAY_API_VERSION`; leave them unset to use the defaults ([Install](docs/en/02-install.md)).
- WhatsApp and Google Meet call wizmoni back, so `WIZMONI_URL` must be the panel's public https address. They also work with `WIZMONI_JOBS=off`; Slack bots still need background jobs.

## 0.1.0-beta.12

### New

- **Incoming messages on a NATS cluster** — the Streams table on the cluster page shows each stream's write rate, and a stream can be marked as **Entry**: where messages from outside arrive. The new **Incoming** tile adds up the marked streams, so a message that services copy into further streams is counted once, unlike Published; it is also recorded as `cluster.entry_rate` for charts, dashboards and forecasts ([Incoming messages](docs/en/21-clusters.md#incoming-messages)).
- **One dashboard widget across several databases** — a query widget can read up to five sources of any kind (PostgreSQL, ClickHouse, Redis, NATS and the rest) and match their rows on related columns, even across resources: only matching rows, every row above or every row of both, with values compared by value, text without case and times rounded so readings line up on one chart. Sources can also be stacked under one another, and calculated columns such as `{b.errors} / {requests} * 100` are worked out on the combined rows. wizmoni suggests the columns that relate two sources from their names and shared values, and Claude can plan such widgets when it designs a board ([Combining several sources](docs/en/32-dashboards-views-search.md#combining-several-sources)).
- **Ask the assistant from Slack** — a Slack bot answers direct messages and mentions with the wizmoni assistant, keeps each thread as one conversation, and matches people to wizmoni users by email so everyone sees only what their role allows. An admin chooses its projects, which information it may read, whether it only answers, proposes changes, or also shows **Apply** and **Reject** buttons that run with the presser's own rights and are audited, and its daily limits; it connects through Socket Mode, so the panel needs no public address ([Asking from Slack](docs/en/11-assistant.md#asking-from-slack)).
- **Release flows** — the new **Flow** tab under Delivery ships a release across several repositories and servers as one run: deploys in order or in parallel, test scenarios, checks that watch a resource for regressions or new critical findings, approvals and waits between them, each step with its own time limit and what happens if it fails, and an optional roll back of the deploys that already went out. Before every run wizmoni checks the order against the topology's dependencies, open incidents, recent regressions and pipelines already running; a run can cover only some of the steps, and its graph updates live. Describe a release and Claude designs the flow from the project's own targets. Click a step in the graph or the step list to see its details, and edit each step in its own window ([Release flows](docs/en/34-delivery.md#release-flows)).
- **Scheduled and partial deploys** — schedule a release flow, or only some of its steps, or a project release of the services you tick, which wizmoni orders by their dependencies with an optional regression check after each, to run every night, on weeknights or once at a set time, in your time zone. A scheduled run does not go out while one of its services has an open incident, while its previous run is still going, when a check blocks it, or when it would start more than an hour late, and you are notified instead; Claude proposes the schedule when you describe the release with a time ([Scheduled deploys](docs/en/34-delivery.md#scheduled-deploys)).
- **Release breakage analysis and failure diagnosis** — before a run, the dialog lists what each deploy ships (commits and files since the revision running now, with migrations, API contracts, configuration, dependencies and infrastructure flagged), and Claude reads those changes across all repositories to find what could break between them, with a verdict, the risks, the order to ship in and what to check. A failed run gets a Claude diagnosis from its pipeline logs, test results and regression checks. Flows and runs can be followed in a topology view with zoom and pan, and the assistant and Slack bots can answer questions about release flows, runs and schedules ([What ships](docs/en/34-delivery.md#what-ships-and-claudes-breakage-analysis)).
- **The whole panel in the assistant and on Slack** — the assistant and Slack bots can now also answer from CI/CD pipeline runs and their diagnoses, pull requests, the regression watch, test runs, batch job executions, cloud costs and budgets, and dashboards with their widgets' current values; each Slack bot gets a scope for CI/CD, tests, jobs, costs and dashboards ([Working with wizmoni itself](docs/en/11-assistant.md#working-with-wizmoni-itself)).
- **Different Slack bots for different jobs** — add as many Slack bots as the team needs, each with its own role and instructions, Claude model and effort, besides its own projects, information, permission and limits. New bots can start from a template (general assistant, release, on-call, cost or report bot) or duplicate an existing one, and wizmoni refuses a Slack app that another bot already uses ([Asking from Slack](docs/en/11-assistant.md#asking-from-slack)).
- **Brevo for email** — email can now go out through Brevo's transactional email API over HTTPS instead of an SMTP server: choose Brevo under **Settings → Mail**, paste an API key and a verified sender; the key is checked with Brevo when you save ([Settings](docs/en/12-settings-security.md)).

### Fixed

- **Schedules on clock changes** — a scheduled automation, report or silence at a fixed time (such as 02:00) ran twice when clocks went back, and one in the skipped hour did not run when they went forward. It now runs once in the repeated hour and right after the change in the skipped one; schedules that run every hour are unchanged.
- **One unreadable resource no longer breaks a project** — a resource whose stored settings wizmoni cannot read (for example a required field that is missing) used to break the project overview. It is now left out of monitoring, the topology and the assistant, the overview names it with what is wrong, and its settings page opens so it can be fixed.

### Upgrade notes

- Two database migrations (`20261227090000_slack_bots`, `20261228090000_deploy_flows`), applied when the container starts. They add tables for Slack bots, release flows, their runs and schedules, and change no data.
- Slack bots, scheduled deploys and the steps of running release flows are driven by wizmoni's background jobs, so they need `WIZMONI_JOBS` left on (the default).

## 0.1.0-beta.11

### New

- **The assistant works with wizmoni itself** — Claude sees the open incidents, how the status page shows them and its components, and with the API engine reads findings, incidents, rules, the status page and resource settings on its own. It proposes changes as cards under its answer — acknowledge or resolve an incident, hide it from the status page or set its impact, archive findings, tune a rule, change the status page or a resource's settings — that run only when someone clicks **Apply**, with that person's rights, and are audited ([Working with wizmoni itself](docs/en/11-assistant.md#working-with-wizmoni-itself)).

### Fixed

- **The status page no longer shows an outage the users never had.** An automatic incident colours a component only through its findings on that component's own resources: availability findings by their severity, performance findings as degraded at most. Capacity forecasts, client errors (4xx) and other internal findings never reach the page, so a forecast on a worker or a monitor calling without a key cannot turn the API component red ([Incidents and announcements on the page](docs/en/33-status-page-oncall.md#incidents-and-announcements-on-the-page)).
- **An automatic incident's severity comes down again** when its worse findings resolve and milder ones stay open, instead of keeping its highest severity until it closes ([Incidents](docs/en/26-incidents.md)).
- **No critical forecast from a guess** — a forecast against a worker capacity worked out from a lower-bound rate, or a low-confidence one already past its limit, is informational: no incident, no page ([Forecast alerts](docs/en/29-planning.md#forecast-alerts)).
- **No more open-close-open on a threshold** — once open, `api.client_errors.high` stays until the share drops below 20%, and `api.latency.high` and `api.errors.high` until below 0.8× the target, so a value hovering at the threshold no longer opens and resolves the same finding dozens of times a night. Their evidence now gives the window's request and matching counts next to the rates at the moment of reading, which no longer show zeros beside a high share ([API rules](docs/en/06-findings-rules.md)).
- **Incidents group only what is really related** — findings join an incident along dependencies (down to what a resource uses, up to what uses it), not across two services that merely share a database; forecasts no longer join incidents of live findings; and a dependency is named the probable root only if its problem started before, or within 5 minutes after, the one it would explain. An incident now waits 30 minutes in Monitoring before it resolves (was 10), so a finding that comes back soon does not resolve and reopen it ([Incidents](docs/en/26-incidents.md)).
- **Quiet hours no longer raise percentage alarms** — `api.latency.high` waits for 100 requests in its window (critical from 200), `api.client_errors.high` for 100, and `api.errors.high` for 5 failed requests (critical from 100 requests), so a few slow or rejected requests at night stop opening and reopening findings ([API rules](docs/en/06-findings-rules.md)).

### Upgrade notes

- One database migration (`20261226090000_assistant_actions`), applied when the container starts. It adds a table for the assistant's proposals and changes no data.
- The API rules' new request minimums and clearing thresholds apply to projects that never changed those rules; a project that saved its own parameters keeps them and gets the new parameters at their defaults. The same goes for **Resolve after**: projects that saved their incident settings keep their value.

## 0.1.0-beta.10

### New

- **Password for shared dashboards** — a shared board can ask for a password before it opens. It stays open in that browser for 12 hours, changing the password closes every open session, and repeated wrong guesses from one address are slowed down ([Sharing a board](docs/en/32-dashboards-views-search.md#sharing-a-board)).
- **Language and theme on shared dashboards** — viewers of a shared board, and of its password page, choose the language and a light, dark or system theme themselves.
- **Custom range on shared dashboards** — when viewers may change the time range, a shared board offers the custom start and end date too, and a link with `?startDate=…&endDate=…` opens that period. Report downloads from the shared board follow it.

### Upgrade notes

- One database migration (`20261225090000_dashboard_share_password`), applied when the container starts. It adds a column and changes no data.

## 0.1.0-beta.9

### Fixed

- ClickHouse SQL in the explorer, query widgets and the Claude dashboard planner failed with `Code: 452 … max_memory_usage shouldn't be greater than …` when the ClickHouse user's settings profile capped memory below wizmoni's limit. wizmoni now runs the query again within the server's cap and remembers it.

### Upgrade notes

- No database migrations.

## 0.1.0-beta.8

### New

- **Custom dashboard range** — besides 15 minutes to 30 days, a board can show any start and end up to 366 days, with quick picks for today, yesterday, this or last week and this or last month. Metric, stat and query widgets follow it, and the range stays in the link ([Dashboards](docs/en/32-dashboards-views-search.md#time-range-and-refresh)).

### Fixed

- Planning a dashboard with Claude, and other long Claude work (pipeline diagnosis, pull request review and impact, workflow drafts, conflict suggestions), failed with `504 Gateway Timeout` behind nginx or Cloudflare when Claude took longer than the proxy's limit. The work now continues on the server and the browser collects the answer in short rounds; the assistant's stream sends a keep-alive line every 15 seconds.

### Upgrade notes

- No database migrations. Behind nginx or Cloudflare no timeout needs raising: no request stays open longer than about 20 seconds, apart from the assistant's stream ([Under a path, behind nginx](docs/en/15-docker.md#under-a-path-behind-nginx)).

## 0.1.0-beta.7

### New

- **SLO limits that follow the load** — the flow action *Adjust an SLO limit* sets a threshold SLO's limit from a metric's recent average (for example a consumer's ack rate), between a floor and a ceiling, with a fallback when there is no data. Minutes already measured keep their verdict ([Flows](docs/en/08-flows.md#adjusting-an-slo-limit-to-the-load)).
- **Deploy-triggered flows** — a flow can start when a deploy lands on chosen servers, and pass `{{deploy.version}}`, `{{deploy.revision}}`, `{{deploy.image}}` and `{{deploy.resource}}` on to a pipeline's inputs or a notification, for example to promote a staging release to production ([Flows](docs/en/08-flows.md#triggers)).
- **SLO error budget as a gate** — a flow's condition can require an SLO to have a share of its error budget left, so deploys and other changes wait while the SLO burns.
- **Searchable dropdowns** — every dropdown in the app shares one design: it opens beside its field instead of across the screen, lists with eight or more options get a search box, and it works from the keyboard.

### Improved

- **All branches and tags** — the branch and tag lists read every page from GitHub and GitLab, not only the first hundred, with the default branch first.
- **Claude dashboard planner** — matches the metrics and resources Claude names more leniently, and when every suggestion is left out it shows why instead of failing ([Dashboards](docs/en/32-dashboards-views-search.md)).
- **NATS TLS server name** — the server name in a NATS resource's client TLS is now used on every client connection too, not only in the certificate check, so an internal host name that the certificate does not list works.

### Fixed

- A NATS, Redis or ClickHouse cluster could show members missing (for example 1 of 3 up) and turn degraded when wizmoni read a member late, most often right after wizmoni restarted. A member the other members still see now counts as up, and after a restart a cluster is read only once its members have been read again.
- The confirmation in **Deploy** and **Run a pipeline** stayed ticked after the branch, tag, workflow or repository was changed.
- **Roll back** could go back to a different version than the dialog showed if another deploy landed while it was open; it now rolls back only the pair shown, or asks again.

### Upgrade notes

- No database migrations.
- If a NATS resource's address is a name its certificate does not list, set **Client TLS → Server name** to a name the certificate does list; the `cert.invalid` finding then closes at the next certificate check.

## 0.1.0-beta.6

### New

- **GitLab CI, Cloud Build and Argo CD** — connect them beside GitHub and follow their pipelines, deploys, approvals and rollbacks in the same screens; their tokens' expiry shows under Security ([CI/CD providers](docs/en/36-ci-cd-providers.md)).
- **Start any workflow** — test, migration and release workflows start from wizmoni too, with a typed form built from the workflow's inputs; the run opens by itself with its live job graph and log, and hovering a job shows its steps as they run ([Pipelines](docs/en/34-delivery.md#pipelines)).
- **One-click rollback** — go back to the previous good deploy after seeing what changes; flows can deploy on a schedule and roll back when a regression is confirmed ([Flows](docs/en/08-flows.md)).
- **Tests** — a new section for no-code scenarios with schedules, load tests and chaos experiments; risky tests run on a Docker copy on your own machine through the agent, and a scheduled test that fails or cannot start sends one notification, not one per run ([Tests](docs/en/37-tests.md)).
- **Certificates** — manage and renew them, and choose when expiry warnings arrive (30, 14, 7 and 1 days by default, or per certificate) ([Certificates](docs/en/31-security.md#certificates)).
- **Resolving and archiving** — findings and incidents can be resolved, archived for a while or until they get worse, and reopened, like in Sentry; nothing is deleted.
- **Pull request review** — line comments, a Claude review sized to the change, and PR comments drafted from that review.
- **Periodic Claude analyses** — system analysis, forecasts and what-if reviews on a schedule you set, each built on measured data ([Assistant](docs/en/11-assistant.md)).

### Improved

- **Fewer false alarms** — a finding opens only after enough readings over enough minutes, and a rule that flaps never confirms. Single health-check timeouts, NATS member-down or quorum-lost from one sample, TLS EOF lines and a wrong IP SAN error no longer raise alerts.
- **Regression watch** — a regression is first *suspect* and becomes *regressed* only if it lasts through a confirmation window; you choose the windows and metrics ([Regression watch](docs/en/34-delivery.md#regression-watch)).
- **Status page** — availability counts only the time that was measured (for an API, from request success), unmeasured time is hatched, and a component turns slow or degraded only after 10 minutes of trouble ([Status page](docs/en/33-status-page-oncall.md)).
- **wizmoni losing sight of a platform** — no longer opens "platform unreachable" incidents; it is a monitoring finding that needs three readings in five minutes.
- **Assistant conversations** — load as you scroll, can be searched, and a new conversation stays in view.
- **Claude on a finding** — **Ask Claude** answers right on the finding, and you can follow its progress.
- **Phones and tablets** — long lists page, tables scroll inside themselves, and the pages fit narrow screens.

### Fixed

- Analyses failed with `400 too many union parameters`; every answer schema now stays within the API's limits.
- The status page could show availability far too low (for example 41%) when days had gaps in measurement.
- The periodic analysis settings showed restricted projects to administrators who are not members of them.

### Upgrade notes

- Seven database migrations run by themselves on start; take a backup first.
- Periodic Claude analyses now start switched off, because each run is billed to your API key; turn on the ones you want in Settings → Assistant.
- Sandbox test runs need agent 1.2.0: run `update` on each paired agent.

## 0.1.0-beta.5

### New

- **Query widgets** — put the answer of any Query Explorer question on a dashboard, read-only SQL on PostgreSQL and ClickHouse included, as a table, a number, or a line, bar or pie chart. The SQL editor suggests databases, tables and columns; columns can be reordered, renamed and hidden; long values open in full; `{{from}}` and `{{to}}` follow the board's time range; Claude can design boards with them ([Dashboards](docs/en/32-dashboards-views-search.md#query-widgets)).
- **Sharing a dashboard** — a read-only link inside the company, for listed office or VPN addresses, or public, with an expiry, a new-link button and an optional custom domain ([Sharing a board](docs/en/32-dashboards-views-search.md#sharing-a-board)).
- **Reports** — download a dashboard as PDF, Excel or CSV, send it to a Slack channel with download links, schedule it daily, on weekdays, weekly or monthly, and see the history of sent reports ([Reports](docs/en/32-dashboards-views-search.md#reports)).
- **Report periods** — a report can cover any dates up to 366 days, with Today, Yesterday, This week, Last week, This month and Last month in one click; the export address takes `startDate` and `endDate` ([Report period](docs/en/32-dashboards-views-search.md#report-period)).

### Improved

- **Pull request impact analysis** — a tabbed window that is easier to read, and the analysis no longer fails when Claude's answer runs out of room or comes back malformed: it tries again, up to three times, with a lower effort or a shorter input.
- **Installer** — `--url` written with the scheme twice (`https://https://…`) or without one is refused with an example, and `--domain` takes a host name only; a `WIZMONI_URL` with a doubled scheme is also corrected in links.

### Fixed

- Incident notifications in the in-app inbox showed `{number}` and `{title}` instead of the incident's number and title; older notifications show them too now.

### Upgrade notes

- Two database migrations run by themselves on start; take a backup first.

## 0.1.0-beta.4

### New

- **Incidents and on-call** — related findings become one incident with an owner, a timeline, runbooks and a postmortem; on-call schedules, escalation policies, silences and maintenance windows.
- **More notification channels** — webhooks, PagerDuty, Opsgenie and email beside Slack.
- **Reliability** — SLOs with error budgets and burn-rate alerts, synthetic checks, log counters and a deploy timeline on the charts.
- **Traces** — OpenTelemetry over OTLP/HTTP, per-service request, error and latency series, and a waterfall for each trace.
- **Planning** — forecasts, what-if load targets, load tests and chaos runs, each from measured figures.
- **Costs** — daily, weekly and monthly cost per resource, budgets, cost per 1,000 messages and unused spend, from the Google Cloud bill or prices you enter.
- **Security** — open management ports, the age and expiry of keys, certificates and tokens, project roles, single sign-on (Google Workspace, OpenID Connect) and audit log export.
- **Dashboards, saved views and search** — boards of your own, pages saved with their filters, and ⌘K search with commands.
- **Status page and mobile on-call** — a public status page with themes, layouts and a custom domain; an installable `/oncall` view for the phone.
- **Delivery** — GitHub pipelines with live job logs, deploys and approvals from wizmoni, tag deploys, a 30-minute regression watch after every deploy, and pull requests with reviews, merges, history and a Claude impact analysis.
- **Claude in CI/CD** — Claude explains a failed run from its logs and proposes a fix; a workflow studio writes and checks workflow files and saves them as a pull request; a conflict resolver merges conflicting pull requests step by step, with Claude's suggestions on request.
- **Claude per process** — each project picks the Claude model and effort for every process (chat, analyses, delivery and more).
- **Job executions** — Cloud Run jobs and Kubernetes CronJobs get an Executions tab: runs, tasks, logs, run now, stop and pause.

### Improved

- **Loading** — tab switches, sidebar moves and every page show a skeleton the moment you click, with a thin progress bar, instead of freezing on the old page.
- **Password fields** — every password and secret field has an eye button to show or hide its value.

### Upgrade notes

- Fourteen database migrations run by themselves on start; take a backup first.
- Delivery needs a GitHub token: fine-grained with Contents, Workflows, Actions and Pull requests (read and write) plus Metadata, or classic with `repo` and `workflow` ([Delivery](docs/en/34-delivery.md)).
- Real spend in Costs needs the Cloud Billing detailed export in BigQuery ([Costs](docs/en/30-costs.md)).

## 0.1.0-beta.3

### New

- **PostgreSQL resources** — transactions, cache hit, connections, locks, wraparound, replication and slots, the heaviest tables and statements; 15 rules; a test that reports version, role, TLS and `pg_monitor`.
- **ClickHouse resources** — queries, inserts, parts, merges, replication, disks and memory, with their own rules.
- **Clusters** — NATS, Redis or ClickHouse servers grouped into one resource: quorum, leader, split brain and replica rules, load counted once.
- **Server Query Explorer** — ask each resource what its kind and host can answer, read-only SQL for ClickHouse and PostgreSQL included.
- **Row detail in the Explorer** — every row opens in full, each value copies, and a row leads to its own detail (a session, a statement, a query, a setting).
- **Logs Explorer** — Cloud Logging, Kubernetes, Docker, ClickHouse and PostgreSQL logs with one query language, merged across cluster members.
- **Revisions & traffic** — a service's deployed revisions and their traffic split, with checked changes from the same screen.
- **Certificates** — every TLS address of a resource with its expiry, chain and strength, and rules for them.
- **Backups for every data store** — Redis RDB copies, Memorystore exports, ClickHouse exports and native backups, PostgreSQL dumps and platform definitions, beside NATS streams and disk snapshots.
- **Forecasts** — when NATS storage and Redis memory run out at the current rate.
- **A map you arrange** — move cards on the topology map; positions are kept per project.

### Improved

- **Backup policies** — the resource list shows every resource that has something to back up, grouped by kind; the hints follow the chosen strategy.
- **Resource cards and the overview** — ClickHouse, PostgreSQL and cluster cards show their own figures.
- **The assistant** — knows ClickHouse, PostgreSQL and clusters, and links to the Explorer and Logs questions it can answer.
- **The image** — carries the PostgreSQL 17 client (`pg_dump`, `pg_dumpall`).

### Upgrade notes

- One database migration runs by itself on start.
- Optional: `PG_DUMP_BIN` and `PG_DUMPALL_BIN` point to a newer PostgreSQL client for servers newer than 17.

## 0.1.0-beta.2

### New

- **Serving under a path** — `WIZMONI_BASE_PATH` (installer: `--base-path`, `--bind`, `--url`) runs the console at a path such as `/wizmoni` behind an nginx shared with other applications, set at start without a rebuild.

### Improved

- **Installation guides** — step by step on Debian or Ubuntu, Windows and macOS from Docker Hub.

## 0.1.0-beta.1

### New

- **First public image** — `linux/amd64` and `linux/arm64`, its own PostgreSQL inside, and installers for Linux, macOS and Windows.
- **Resources** — NATS servers, workers and APIs on Cloud Run, Kubernetes or Docker, Redis (self-managed or Memorystore) and HTTP/TCP endpoints.
- **Findings, system analysis and capacity** — rules with evidence and fixes, flow balance, blast radius and load scenarios.
- **Flows, backups and notifications** — actions from the metrics, NATS stream backups and disk snapshots, an inbox and Slack.
- **Claude** — ask about the system through the Anthropic API or Claude Code, with the latest measurements.
