<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/31-security.md)
<!-- /nav -->

# Security

**Govern → Security** is where a project is checked and defended. wizmoni scans every resource for weak spots, reads the logs for attacks, blocks the addresses behind them on your own proxies and firewalls, checks and repairs your accounts in Google Cloud, AWS and Azure, and tells you what to do first. The open ports, keys, certificates and access rights of the project are on the same page.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/security-en-dark.gif"><img alt="A security scan running, the list of what to fix first, attacks per day and the details of one attack" src="../assets/security-en.gif"></picture>

For the whole console, **Settings → Security** adds single sign-on with Google Workspace or any OpenID Connect provider, and copies the audit log to Cloud Storage, BigQuery, Amazon S3, Azure Blob Storage, a SIEM or a syslog server.

## The tabs

| Tab | Answers |
|---|---|
| Overview | How safe is the project, what changed, and what should be done first? |
| Scans | What is checked, how deep and how often? What did each scan find? Which checks of your own run with them? |
| Attacks | Who is attacking, what do they try, did it work, and who is blocked? |
| Open ports | Which VMs accept SSH, Redis, NATS monitoring and similar ports from anywhere? |
| Cloud | What is open, too wide or not recorded in the cloud accounts, and how is it repaired? |
| Keys & certificates | Which keys are old, and which certificates and tokens run out soon? |
| Certificates | Which certificates do the servers present, when do they end, and do they verify? |
| Access | Who can open this project, and what may they do in it? |
| Settings | Where to look for attacks, where to block addresses, what to trust, how long to keep records |

Every resource has its own **Security** tab too, with its checks, attacks and scans.

What needs attention also becomes a finding under **Insights**, so it reaches the inbox, the on-call route and incidents like any other finding. It closes by itself once a later scan passes. Accepting the risk closes it at once.

## Scans

A scan goes through a list of checks for each resource. Every check ends as **Passed**, **Failed**, **Could not be read** or **Not checked**, and says why. A check that cannot be read never counts as passed. Scans only read; nothing on your servers is changed.

### What is checked

| Area | Examples |
|---|---|
| Reachable from outside | Open management ports, data servers on public addresses, admin tools and metrics anybody can open, published container ports, storage and managed databases open to everyone, DNS names that point to a place that is gone |
| Sign-in and rights | Redis, NATS and ClickHouse without a password, PostgreSQL connections without a password check, applications running as superuser, tables open to every user, ZITADEL policies, administrators and tokens without an end, cloud roles that are too wide, services that run with far more rights than they need, Cloud Run services and Azure apps that anybody can call |
| Encryption | Data servers without TLS, sites without HTTPS, old TLS versions and weak ciphers, pages that load parts over plain HTTP, certificates that are not valid, who may issue certificates for your domain |
| Web pages | Security headers, cookies, CORS, foreign scripts, tokens and internal addresses in the page; in a deep scan also private files, debug pages, folder listings, error pages, redirects and test inputs |
| Settings | Containers that control the machine or run as root, virtual machines that accept passwords or hand out their credentials too easily, missing memory limits, passwords in plain settings, weak spots in the files of nginx, HAProxy, Apache, Traefik, Caddy and Envoy, databases that do not log sign-ins, email that anybody can send in your name, CI workflows with too many rights, main branches without protection |
| Versions | Versions without security fixes, known vulnerabilities of the installed version and of the JavaScript libraries in your pages, images and CI actions without a fixed version, open security alerts of GitHub |
| Backups | Data without a recent backup, backups without encryption |
| Keys and secrets | What runs out or is old ([below](#keys-certificates-and-tokens)), and keys that can be read in a page |
| Attacks in the logs | What the [attack watch](#attacks) found |

There are 118 checks, and each one runs only on the kinds it fits: a Redis is asked different questions than a web app. Where a check belongs to a risk of the [OWASP Top 10](https://owasp.org/Top10/2025/), the result says which one, and the overview counts by them. Results also name the matching entries of CWE, the OWASP testing guide, the OWASP API Top 10, the CIS benchmarks for Docker and Kubernetes, and MITRE ATT&CK, so a security team can compare them with its own lists.

Some checks need more than monitoring does. Without it they end as **Could not be read** and say what is missing:

| To check | Give wizmoni |
|---|---|
| Roles, keys, storage, databases, clusters and records of a cloud account | The rights of **Check security** on its connection ([Rights for the Cloud tab](#rights-for-the-cloud-tab)) |
| The settings of a service, function or virtual machine in a cloud | The rights of **Show resources** on its connection; to judge its role, also those of **Check security** |
| Open security alerts of a GitHub repository | A token that may read **Dependabot alerts**, **Code scanning alerts** and **Secret scanning alerts** |
| The files of a proxy | A Docker or Kubernetes connection on the resource, or for Caddy its admin address |

### How deep

| Depth | What it does |
|---|---|
| **Quick** | Uses what wizmoni already knows, with versions and sign-in settings. Sends almost no requests |
| **Standard** | Also reads the settings of servers and containers, the headers of sites, DNS records, the connected cloud projects and repositories, and the access logs |
| **Deep** | Also asks your own sites what an attacker would ask: private files, debug pages, folder listings, redirects, and test inputs in the addresses. It tries 46 well-known ports on your own public addresses too |

A deep scan stays harmless. It asks only the resources of this project, sends nothing that changes data, reads at most 64 KB of an answer, and does not guess passwords or try to overload anything. Its requests appear in your logs under the name `wizmoni-security-check`.

### Scan plans

Every project starts with a daily standard scan at 03:20. Change it, pause it, or add your own under **Scans → New plan**:

- **What to scan**: the whole project, some kinds, or chosen resources. A whole-project plan includes the resources you add later.
- **How deep to look**, which **areas**, and single checks that should be left out.
- **How often**: a preset or your own cron schedule, with a time zone.
- **Report files**: the files to write when the scan ends ([Reports](#reports)).
- **Notifications**: the channels, from which severity on, and whether to write only when something new was found.

**Scan now** starts a plan or a one-off scan at once. Results appear while the scan runs, and **Stop scan** ends it.

### Reading the results

The page of a scan shows what was looked at, what failed, what is new and what was fixed since the scan before. **Results** can be grouped by area or resource. Open a problem to see everything you need to close it:

| Part | What it says |
|---|---|
| **Where it was found**, **What the check saw** | The exact address, file, line or setting. Secrets are never shown, only where they are |
| **Why it matters** | What somebody could do with it |
| **What to do** | Numbered steps with the lines to use. **Show the lines for** switches between nginx, HAProxy, Apache, Traefik, Caddy and others where that makes a difference |
| **Before you start** | What the change can interrupt, and how to go back |
| **Check that it worked** | A command or an address to try afterwards |

**What to do** on the overview puts all open problems in order: **Now**, **This week**, **When there is time**. Some things are intentional; [accept the risk](#accepting-a-risk) of those with a note, and they stop raising findings.

**Coverage of the OWASP testing guide**, on the page of a scan, goes through all 138 tests of that guide for web applications. wizmoni answers 44 of them, fully or in part; the list says for each test whether it passed, found a problem, could not be checked, or needs a person. An automatic scan cannot judge your business rules, or whether one account can reach the data of another. Have a person test these before a release that matters.

### Your own checks

**Scans → Your own checks → New check** writes down what has to hold in your project. Every scan tries these checks along with the others, and what fails becomes a finding.

| Kind | What it looks at |
|---|---|
| **Web request** | Asks an address with GET, HEAD or OPTIONS and compares the status, time, body, a JSON value, a header or the days left on the certificate |
| **Nuclei template** | Runs one template; the check fails when the template matches |
| **Database query** | One reading query in PostgreSQL or ClickHouse that has to return nothing, some rows or a certain value |
| **Redis command** | One reading command such as `CONFIG GET`, and its value |
| **Container setting** | One setting in Docker, Kubernetes or Cloud Run, such as `HostConfig.Privileged` |
| **Proxy configuration** | A line that must be, or must not be, in the files of the proxy |
| **Port** | Whether a port is open or closed |
| **DNS record** | What a name answers |

- Give the check a severity, an area, an OWASP risk and the steps for when it fails. Results and reports show your words.
- **Try it** runs the check on at most ten resources right away and keeps nothing.
- It runs on every resource it fits, or on the ones you choose. A project can have up to 200 checks of its own.
- A secret, such as a test token, is stored encrypted. Use it in a header as `{{secret.NAME}}`; it never comes back to the browser.
- Own checks only read, and only ask the resources of the project. A template that needs other methods, more than 20 requests or a foreign address is refused with the reason. Run it with Nuclei itself and [import the result](#results-of-other-tools).

For example, "The admin page is closed to the internet" is a **Web request** to the path `/admin` that passes when the status is 403.

### Results of other tools

**Scans → Import results** brings the file of another scanner or of a penetration test next to wizmoni's own results. Its findings get the same action plan, the same notifications and the same reports.

| Tool | File |
|---|---|
| CodeQL, Semgrep, Snyk and every other tool that writes SARIF | SARIF |
| ZAP | JSON or XML |
| Burp Suite, Nmap, Nessus, OpenVAS | XML |
| Nuclei, Trivy, testssl.sh | JSON |
| Anything else | A table in CSV or Excel with at least a title and a severity |

1. Choose the file, with at most 100 MB and 5,000 findings.
2. **Where the findings belong**: wizmoni looks for the resource with the same address or name. Choose another one where that is wrong, or leave a place out. The next file of this tool starts with your choice.
3. If earlier files of the tool reported problems that this one no longer has, say what they are. **Mark them as fixed** is right when the tool ran with the same settings; only the places it looked at again count. **Keep them open** is right when it looked at less.

**Delete import** on its page takes the results of a file back.

### Reports

**Download report** is on the overview, on a scan, on an attack and on a resource's Security tab. It writes the report at that moment, in the language you use:

| File | Good for |
|---|---|
| PDF document, Word document, web page | Reading and passing on: a summary, every problem with its steps and lines, what could not be checked, accepted risks, attacks with blocked addresses, and the coverage of the OWASP testing guide |
| Excel workbook, CSV table | Working through the list, with a sheet for the results, the steps and the sources of attacks |
| Markdown text | A ticket or a wiki |
| JSON data | Your own programs |
| SARIF results | GitHub code scanning and other tools that read SARIF; not for a single attack |

A scan plan can also write files by itself. Tick them under **Report files**, choose their language, and whether they hold everything or **Only what needs action**. wizmoni writes them when the scan ends and keeps them with the scan. A file can have up to 25 MB.

**Put links to the files into the notifications** is off at first. Anyone who has such a link can open the file without signing in, for 14 days, so leave it off for channels where not everybody should see your weak spots.

## Attacks

wizmoni reads new log lines every five minutes and looks for signs of attacks. It keeps counts, addresses and paths, not the lines themselves.

| Log | Shows |
|---|---|
| Access logs of web servers, web apps and APIs | Exploits, scanners, searches for hidden pages, password guessing, bots, floods |
| Logs of PostgreSQL, ClickHouse and NATS, and the ACL log of Redis | Refused sign-ins |
| Events of ZITADEL | Failed sign-ins, locked accounts, new administrator rights |

**Watched** lists every resource with the lines read last. A resource whose log cannot be read is blind, and the list says why.

### Kinds of attacks

| Group | Kinds |
|---|---|
| Break-in attempts | SQL injection, script injection (XSS), commands, files outside the site, requests to internal addresses, malformed requests |
| Search for weak spots | Private files, admin pages, vulnerability scanners, hidden addresses |
| Password attacks | One address that tries many passwords, many addresses that try a few each, refused sign-ins to a data server |
| Floods | Far too many requests from few addresses |
| Bots | A large share of programs in the traffic |
| Sign-in server | Many failed sign-ins on ZITADEL, administrator rights that changed |

Each attack also says how far it got:

| Stage | Meaning |
|---|---|
| **Attempt** | The server refused, or did not know the address |
| **Answered** | The server answered some of the requests with success. That does not prove a break-in, but look at what was returned |
| **Possible breach** | A private file was given out, or a sign-in worked after many failed ones |

The page of an attack shows the addresses with their network and whether they are blocked, the requested paths, what your server answered, related attacks and open weak spots of the same resource, and what to do. **Block the sources** puts the block in place; the lines to paste into nginx, Caddy, Traefik, HAProxy, Envoy, Apache, ufw or iptables are there as well.

### When it counts as an attack

| Limit | Default |
|---|---|
| Failed sign-ins from one address, in 10 minutes | 20 |
| Failed sign-ins from many addresses together, in 10 minutes | 60 |
| Requests a minute from one address | 600 |
| Missing pages one address asks for, in 10 minutes | 25 |
| Share of bots in the traffic; known good crawlers are not counted | 50% |

Change them under **Settings**, switch off kinds you do not want, or leave out resources. Enter your office, VPN, monitoring and partners as **trusted addresses**: they are never reported and never blocked.

## Blocking addresses

Block the sources of an attack from its page, or enter addresses under **Attacks → Blocked → Block an address**. wizmoni then puts the block in place itself, in the **places** you add under **Settings → Blocking addresses**:

| Place | What happens there |
|---|---|
| **Proxy** | wizmoni writes the list into the configuration of an nginx, HAProxy, Apache, Traefik or Caddy of this project, tests it and loads it without an interruption |
| **List address** | For servers wizmoni does not reach. The server reads the list from wizmoni every minute and applies it itself |
| **Google Cloud firewall** | wizmoni keeps one deny rule in the VPC network. It protects virtual machines and Kubernetes nodes, not Cloud Run |
| **Cloud Armor** | wizmoni adds deny rules to the security policy in front of your load balancer |
| **AWS WAF** | wizmoni keeps one rule and two address sets in the web ACL in front of a load balancer, an API or CloudFront. It holds thousands of addresses |
| **AWS network ACL** | wizmoni adds deny entries for whole subnets, on every port. AWS allows only 20 entries, or 40 on request |
| **Azure WAF policy** | wizmoni adds blocking rules to the policy of an Application Gateway or of Front Door |
| **Azure network security group** | wizmoni keeps one deny rule for IPv4 and one for IPv6. It protects the subnets and machines that use the group |

Without a place nothing changes on your servers: wizmoni keeps the list and shows the lines to paste.

### Adding a place

1. Choose **Settings → Blocking addresses → Add a place**, the kind, and the proxy, network or policy.
2. wizmoni looks at the place without changing anything. **What changes** shows the files and lines, the command it tests with and the one it loads with. If something is missing, such as a folder it may write to, it says so and shows the line to add.
3. Decide whether this place is used by itself whenever you, a flow or the assistant blocks an address (**Always block here**), or only when somebody picks it. If addresses are blocked already, choose whether they are blocked here at once too.

A project can have up to 20 places, and one block can be in several of them.

### On a proxy

| Proxy | In Docker | In Kubernetes |
|---|---|---|
| nginx | A file in a folder nginx reads. Tested with `nginx -T`, loaded with `nginx -s reload` | The `block-cidrs` setting of ingress-nginx, the `http-snippets` setting of NGINX Ingress Controller, otherwise the ConfigMap with its files |
| HAProxy | A list file, and one line in every frontend. Tested with `haproxy -c`, loaded without dropping connections | The ConfigMap with its files |
| Apache | A file in a folder Apache reads. Tested with `httpd -t`, loaded gracefully | The ConfigMap with its files |
| Traefik | A file in the folder of its file provider | A Middleware and routes of its own, otherwise the ConfigMap with its files |
| Caddy | Its admin address, in both cases | |

- wizmoni writes only files and lines of its own, marked as such. Everything else stays as it is.
- If the test or the reload fails, everything is put back as it was, and you see what the proxy said.
- Pods that read their configuration only when they start are replaced one after another. If they do not come up with the new list within ten minutes, wizmoni takes it out again.
- The proxy has to see the visitor's own address. If another proxy or a load balancer stands in front, **Good to know** shows the lines that make it so.

Every five minutes wizmoni looks whether the list is still there, for example after a deploy, and puts it back if not. If something else removes it three times within half an hour, wizmoni stops changing this place and tells you; add the lines where that tool keeps its own version, then press **Apply again**. When a place cannot be reached, wizmoni tries again after 1, 2, 5, 10, 20 and 40 minutes, then every hour.

### On a server wizmoni does not reach

A **list address** is a secret link that answers with the blocked addresses. **Set up on the server** shows what to do for nginx, HAProxy, Apache or any server with a firewall (nftables), and for Traefik, which reads the list without a program.

- You run one block of commands once, as root. It installs a small program and a timer. Every minute the program fetches the addresses, checks every line, tests the configuration and loads it; if the test fails, the old list stays.
- The server takes only addresses from wizmoni, never commands, and wizmoni needs no access to the server. `WIZMONI_URL` has to be set, because that is where the server reads from.
- Whoever knows the address can read the list, so keep it like a password. **New address** makes a new one and ends the old one.
- Any other program can read the list too: one address or range per line, or JSON with `format=json` at the end.

If no server has read the list for more than ten minutes, the place shows **No longer read** and you are told, because new addresses are not blocked there.

### What is never blocked

- Private and internal addresses, and your **trusted addresses**
- The address you are connected from at that moment
- The networks of Cloudflare, CloudFront, Fastly and Google's load balancers. Everyone who reaches your site through them would be locked out, so block the visitor's own address instead
- Ranges wider than `/20` for IPv4 and `/40` for IPv6
- By flows and the assistant together, more than 20 addresses an hour, so that a mistake cannot lock everyone out. **Settings** has the number

A block ends by itself after 24 hours, or after the time you choose. **Change the end** gives it more or less time, and **Unblock** ends it now, in every place.

### Following a block

**Attacks → Blocked** lists every address with the places that block it:

| Status | Meaning |
|---|---|
| **Being put in place** | The change is on its way, such as pods that start one after another |
| **Blocked** | In place everywhere, and checked |
| **Not everywhere yet** | At least one place has not taken it over; wizmoni keeps trying |
| **Not blocked yet** | No place has taken it over |
| **No longer checked** | It was put in place, but wizmoni no longer looks after that place |
| **Being lifted** | The address is being taken out |

Each place under **Settings** says how it does, when it was checked last, and why something does not work. When a place fails three times in a row, a [notification](#notifications) goes out, and another one when it works again.

### Rights it needs

| Place | Rights |
|---|---|
| Google Cloud firewall | `compute.firewalls.create`, `get`, `update`, `delete` and `compute.networks.updatePolicy`. wizmoni changes only the rule it made |
| Cloud Armor | `compute.securityPolicies.get` and `update`. wizmoni uses the priorities 100 to 999 and changes only its own rules |
| AWS WAF | `wafv2:ListWebACLs`, `GetWebACL`, `UpdateWebACL`, `ListIPSets`, `GetIPSet`, `CreateIPSet`, `UpdateIPSet` and `DeleteIPSet`. wizmoni changes only its own rule and sets, and keeps the order of the others |
| AWS network ACL | `ec2:DescribeNetworkAcls`, `CreateNetworkAclEntry` and `DeleteNetworkAclEntry`. wizmoni removes only the entries it made |
| Azure WAF policy, network security group | The role *Network Contributor* on the policy or the group. wizmoni changes only its own rules |
| Proxy in Docker | The Docker connection of the resource, with the right to run commands and copy files |
| Proxy in Kubernetes | `get`, `create` and `patch` on ConfigMaps in the namespace, and `get` and `patch` on the workload; for Traefik's own objects also `get`, `create`, `patch` and `delete` on `middlewares` and `ingressroutes` |

Good to know in a cloud:

- AWS bills the rule in a web ACL by the month, like every rule there ([prices](https://aws.amazon.com/waf/pricing/)). It needs from a few seconds to a few minutes until a change counts everywhere.
- A network ACL is for a handful of addresses. Behind a load balancer, use AWS WAF.
- A WAF policy of Azure in *Detection* mode only writes down what it would block. wizmoni says so when it finds one.
- Microsoft changes the addresses of Azure Front Door often, so wizmoni does not know them and cannot keep them from being blocked. If your site is behind Front Door, make sure your logs show the visitor's own address.

**Remove** a place before you replace its proxy: wizmoni takes its own lines out first. When you delete a resource or a project, it does that by itself.

## Automatic answers

**Attacks → Automation** lists the [flows](08-flows.md) that react to security, with four examples to start from:

| Example | What it does |
|---|---|
| Block attackers | Blocks the addresses behind an attack for a while |
| Possible breach alert | Sends a critical message as soon as the signs point to a break-in |
| Scan again after an attack | Scans a server at once when it answered an attack |
| Tell another system | Sends the result of a scan with a critical problem to your own address |

A flow can start **when an attack is seen** (kinds, severity, stage, resources) or **when a scan finds something new**. It can block, start a scan, or do anything else a flow does, such as calling a webhook, running a pipeline or restarting a service. New flows are off and in dry run until you switch them live.

A flow can only block where wizmoni can: in the places that are always chosen, or in the ones you pick in the flow. While the project has no place, the flow records that and does nothing.

## Notifications

| Notification | When |
|---|---|
| Possible breach | An attack reached the stage **possible breach** |
| Attacks | An attack started or got worse, from the severity chosen under **Settings** |
| Blocking not working | A proxy, a firewall or a list no longer does its part, so addresses that should be blocked can get in |
| Blocking works again | A place that had stopped does its part again |
| Scan results | By the notification settings of the scan plan |
| Security findings | A finding of a security check opened |

They go to Slack, email, webhook and the other channels like every notification; each channel chooses which of them it takes ([Notifications](10-notifications.md)).

## Claude

**Ask Claude** is on the overview, on a scan, on an attack and on a resource's Security tab. Claude reads the results, the attacks and the protections that are on, says what is really dangerous here, and writes an action plan. You can download its answer like every other ([Files and downloads](11-assistant.md#files-and-downloads)). **Continue in the assistant** goes on from there.

The [assistant](11-assistant.md) can answer questions such as "which servers are open to the internet?" or "did last night's attack work?". It can also prepare a scan, a block, the removal of a block, a dismissal or a protection flow. A block names the places it goes to. Each one is a card that you approve; nothing happens before that.

## Where the knowledge comes from

Scans need no service on the internet to judge what they find. The lists below come with each release of wizmoni, with the date they were read; results say the date when it matters. If you build wizmoni yourself, `npm run security:data` reads them again ([Development](14-development.md)). Their licences are in [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).

| List | Source |
|---|---|
| Known vulnerabilities of servers | The Bitnami vulnerability database and the Go and npm advisories, read through [OSV](https://osv.dev), and the advisories of ClickHouse |
| Vulnerabilities that are being used right now | The Known Exploited Vulnerabilities catalogue of CISA |
| JavaScript libraries | [Retire.js](https://retirejs.github.io/retire.js/) |
| Standards | The OWASP testing guide, and CWE of MITRE |
| Networks that are never blocked | The published address lists of Cloudflare, Fastly, Amazon CloudFront and Google Cloud |

## Open management ports

Once a day, and on **Scan now**, wizmoni lists the firewall rules and VMs of every Google Cloud project, AWS region and Azure subscription that the project's resources and connections point at. On AWS the rules are those of the security groups, on Azure those of the network security groups, and other things with a public address of their own, such as a load balancer, count as well. A VM counts as exposed through a rule when all of these hold:

- The rule is an enabled ingress rule whose source ranges include `0.0.0.0/0` or `::/0`.
- The rule applies to the VM. On Google Cloud that means the same network, and one of the rule's target tags or target service accounts; a rule with neither applies to every VM in the network. On AWS and Azure the group has to belong to the VM's network card or its subnet.
- The VM has an external IPv4 or IPv6 address.
- No deny rule from anywhere, of the same or a higher priority (an equal or lower number), blocks those ports for that VM.

These are the ports it looks for:

| Risk | Ports |
|---|---|
| Critical | 2375 Docker API, 2379–2380 etcd, 10250 kubelet, 6222 NATS cluster, 8222 NATS monitoring, 6379–6380 Redis, 16379 Redis cluster bus, 26379 Redis Sentinel, 9000 ClickHouse native, 9009 ClickHouse interserver, 27017 MongoDB, 9200 Elasticsearch, 11211 Memcached |
| High | 22 SSH, 3389 RDP, 2376 Docker over TLS, 6443 Kubernetes API, 4222 NATS clients, 7422 NATS leaf nodes, 8123 ClickHouse HTTP, 9440 ClickHouse native over TLS, 5432 PostgreSQL, 6432 PgBouncer, 3306 MySQL, 9090 Prometheus, 9100 node exporter |

It also checks two other cases:

- **Ports your resources declare.** These are the ports a resource on that VM names in its settings, such as a NATS monitoring URL `http://10.0.0.5:8222`. Monitoring, metrics, admin, cluster and route addresses count as critical; any other declared port counts as high.
- **Rules that allow every TCP port.** These always count as critical.

A critical port raises a critical finding and a high-risk port raises a warning. Each row shows:

- the VM and its external addresses
- the rule, with its network, priority and sources
- the open ports
- the resources that run on that VM
- links to the rule and the VM in the console of the cloud

**How to close it** lists the usual fixes:

1. Limit the rule's source ranges to your office, VPN or bastion addresses instead of `0.0.0.0/0`.
2. For SSH and RDP, use the tunnel of your cloud instead of an open port: Identity-Aware Proxy (`35.235.240.0/20`), Session Manager or Azure Bastion.
3. Bind internal services such as Redis, NATS monitoring, ClickHouse and etcd to private addresses, and remove the external IP if the VM does not need one.

The check only reads. Closing a rule is a repair of the [Cloud tab](#repairs), and it asks first. If an account cannot be read (usually because of a missing role), the Overview shows its error and keeps the open ports found earlier. A lost permission never makes an exposure look fixed.

The check needs `roles/compute.viewer` on every Google Cloud project it reads. That role includes `compute.firewalls.list` and `compute.instances.list`. On AWS and Azure it needs the rights of **Check security** ([Rights for the Cloud tab](#rights-for-the-cloud-tab)). For servers outside a cloud there is no firewall to read. There the [scans](#scans) look at it from the other side: container ports published to every address, data servers on public addresses, admin or metrics pages that anybody can open, and in a deep scan the well-known ports of your public address.

### Accepting a risk

Some open ports are intentional, such as a bastion host, or a NATS leaf node that sits behind TLS and authentication. **Accept risk** asks for two things:

- a note of 3 to 500 characters
- how long the acceptance lasts: 7, 30, 90, 180 or 365 days, or no end date

The item stays listed, showing who accepted it, when, and until when. Its finding closes at once and no new one opens until the acceptance ends. After that date, the item counts again at the next hourly evaluation. **Reopen** removes the acceptance immediately. Keys, certificates and tokens are accepted the same way.

## Cloud security

The **Cloud** tab checks whole accounts of Google Cloud, AWS and Azure, not only the resources you added. It shows what is open, too wide or not recorded, and repairs it once you confirm.

| Part | What is there |
|---|---|
| **Weaknesses** | What was found, the most urgent first: why it matters, what to do, and a button that does it |
| **Guardrails** | Settings of the cloud that keep a whole kind of mistake from happening again. Switch them on and off here |
| **Recent changes** | Who lately changed rights, keys, firewalls, databases or the records themselves, from the cloud's own audit trail |
| **Changed by wizmoni** | Every repair, who made it, and **Undo** |

The accounts come from your connections and resources: a Google Cloud project, one region of an AWS account, or an Azure subscription, up to 20 for each cloud. A reading is kept for 10 minutes, the recent changes for 5. **Read again** asks the cloud at once.

The [scans](#scans) check the same accounts, so what the cloud tab shows also becomes a finding under **Insights**.

### What it looks for

| Area | Examples |
|---|---|
| People and roles | Roles open to everyone, many people with full rights, programs that may do almost everything, accounts from outside, rights that are hardly used, sign-in with only a password |
| Keys | Old, unused and left-over keys, a key of the AWS root user, API keys without limits, service accounts nobody uses |
| Firewalls | Rules that let the whole internet in, to everything or to a port for databases or administration |
| Data | Files open to everyone, databases open to the internet, without encryption, backups or protection from deletion, key vaults that can be emptied for good |
| Machines and clusters | A control plane open to the internet, clusters with an outdated permission system, EC2 machines that hand out their credentials too easily, web apps without HTTPS |
| Records | Changes nobody records, accounts left out of the records, threat detection that is off |
| Reported by the cloud | Open findings of Security Command Center, GuardDuty, Security Hub and Defender for Cloud |

Not every cloud has every one of these. Rights that are hardly used, for example, come from Google's own recommendations.

A part that cannot be read never counts as safe. The page says how many parts are missing, which ones, and which right each needs. Very large accounts are read up to a limit: 500 buckets, 500 IAM users, 300 service accounts and 500 findings of Security Command Center. The page says so when it reaches one.

### Repairs

| Repair | Google Cloud | AWS | Azure |
|---|---|---|---|
| Close a firewall rule, or let only certain addresses in | Yes | Yes | Yes |
| Take a role away | Yes | Yes | Yes |
| Follow Google's suggestion for a smaller role | Yes | — | — |
| Disable a key; delete a key | Yes | Yes | — |
| Disable a service account; delete an API key | Yes | — | — |
| Close storage to the public | Yes | Yes | Yes |
| Accept only HTTPS on storage and web apps | — | — | Yes |
| Close a database to the internet | Yes | Yes | Yes |
| Require TLS on a database | Yes | — | — |
| Switch on backups and protection from deletion | Yes | Yes | — |
| Switch off the old permissions of a cluster | Yes | — | — |
| Require tokens on a machine (IMDSv2) | — | Yes | — |
| Start recording changes | — | Yes | — |
| Hide a finding of the cloud | Yes, or mark it as settled | Yes | Yes |
| Switch on a guardrail | Yes | Yes | — |

- Every repair asks first. The confirmation says what changes and what may stop working, and shows the command, so you can also do it yourself with a connection that may only read.
- **Undo** puts back what was there before. Two repairs have no way back here: deleting a key, and starting the records. A deleted API key can be put back for 30 days, as long as Google keeps it.
- wizmoni refuses to lock itself out, for example by disabling the key it signs in with.
- After a repair the row says **Repaired just now**, because a cloud can need a few minutes until it reports the new state.
- **Accept risk** leaves something as it is until a date you choose, with a note why.

### Rights for the Cloud tab

**Rights it needs** on the cloud's card under **Project settings → Providers and connections** writes them for you ([The rights a connection needs](48-clouds.md#the-rights-a-connection-needs)). **Check security** is enough to look; **Fix security problems** is only for repairs.

- **AWS and Azure** — the policy or role lists every single action. Nothing else is needed.
- **Google Cloud** — looking takes `roles/iam.securityReviewer`, `roles/securitycenter.findingsViewer`, `roles/recommender.iamViewer`, `roles/orgpolicy.policyViewer` and `roles/logging.viewer`. For the repairs, give only the roles for what you want wizmoni to repair:

| To repair | Role |
|---|---|
| Firewall rules | `roles/compute.securityAdmin` |
| Roles of people and programs | `roles/resourcemanager.projectIamAdmin` |
| Service accounts and their keys | `roles/iam.serviceAccountAdmin`, `roles/iam.serviceAccountKeyAdmin` |
| API keys | `roles/serviceusage.apiKeysAdmin` |
| Buckets | `roles/storage.admin` |
| Cloud SQL | `roles/cloudsql.editor` |
| Clusters | `roles/container.clusterAdmin` |
| Findings of Security Command Center | `roles/securitycenter.findingsStateSetter`, `roles/securitycenter.findingsMuteSetter` |
| Guardrails | `roles/orgpolicy.policyAdmin`, given on the organization. A project without an organization has none |

Security Command Center, GuardDuty, Security Hub and Defender for Cloud have to be switched on in the cloud before they report anything. Where one is off, the page says so and reads the rest.

## Keys, certificates and tokens

| Kind | What it is | Age counted from | Expiry |
|---|---|---|---|
| Service account key | The JSON key of a Google Cloud service account connection | The key's creation in IAM when wizmoni can read it, otherwise when the key was stored in wizmoni | The key's end date in IAM, if it has one |
| Personal Google credential | A connection that uses a person's application default credentials | — | — (always a warning: use a service account instead) |
| Client and CA certificates | PEM certificates stored with resources and with Docker and Kubernetes connections (the `cert` and `ca` fields), and the certificate an Azure application signs in with | — | A client certificate: the earliest end date of the certificate and the intermediates that issue it. A CA bundle: the end date of the CA that issued what the resource's server presents, or the last end date in the bundle when that is not known — an old extra CA in a bundle does not raise an alert |
| Tokens | JWTs that wizmoni stores as tokens: NATS `.creds` files, monitoring and bearer tokens, Kubernetes tokens | When the token was issued (`iat`) | The token's `exp`, in seconds or milliseconds; `0` or no `exp` means no end date |
| CI/CD provider tokens | The GitHub, GitLab and Argo CD tokens of delivery connections | — | The end date the provider reported when the connection was added or updated: GitHub's token expiration header, GitLab's `expires_at`, the Argo CD token's `exp`; none means no end date |
| Ingest tokens | The project's tokens for traces, deploy reports and load tests | Creation | The end date chosen when the token was made |
| Connections of customers' servers | The token of each connected server of the project's [installation](43-onprem.md) | Connection | None; it stays open until you disconnect the server |
| Remote access to customers' servers | Each open [remote access](44-remote-access.md) of the project, with the last time it was used | The day it was opened | None here; the end date the customer set is on the **Remote access** tab. It ends when the customer or you end it |
| Stored secrets | Passwords, keys and tokens in resources, connections and backup targets, among them AWS access keys and the secrets of Azure applications | The last time the secret changed | — |

Each item has one of these states:

| State | Severity | When |
|---|---|---|
| Expired | Critical | The end date has passed, or IAM reports the key as disabled |
| Expiring | Critical within 7 days, warning within 21; certificates follow the `cert.expiry` steps | The end date is near |
| Rotate | Warning | Older than the rotation period: 90 days for service account keys and ingest tokens, 180 days for other secrets |
| Personal | Warning | A person's own Google credential is in use |
| OK | — | None of the above |

The **Needs attention** filter shows only items that are not OK.

Reading a value and judging it are kept apart. A token that is not a JWT (an opaque password or API key) has no dates and is tracked by age only; a token that looks like a JWT but does not decode shows a note and raises nothing. For JWTs and NATS credentials the row lists what the token allows: NATS publish and subscribe permissions, the account, a Kubernetes service account, OAuth scopes. The SSH key of an SFTP backup target shows its type and size, whether a passphrase protects it, and whether it is weak.

**Alerts** on a row sets its expiry steps: the project's, its own (info, warning, critical and a final reminder), or none. Certificates use the `cert.expiry` steps; tokens and keys use the settings below unless they have their own.

wizmoni reads a service account key's real creation date when it has `roles/iam.serviceAccountViewer` on the project that owns the service account. That role includes `iam.serviceAccountKeys.get`. Without the role, the age counts from when the key was stored in wizmoni, and the row says so and shows the IAM error.

### Rotating

- **Ingest tokens.** **Rotate** makes a new token with the same name, scopes and lifetime, and shows it once. The old token keeps working for 24 hours (or until its own end date, if that comes first), so your senders can switch over without a gap.
- **Service account keys.** Use **Replace key**:
  1. In Google Cloud, create a new JSON key for the same service account: IAM & Admin → Service accounts → the account → Keys → Add key → Create new key → JSON.
  2. Paste the whole file and click **Replace**. wizmoni refuses a file that is not a key, belongs to another service account, or is the key already stored. It stores the new key encrypted, drops the access token cached for the old key, and uses the new key from then on.
  3. Delete the old key in Google Cloud.
- **Resource secrets.** Enter the new password or token in the resource's settings. The age starts again from that moment.
- **Connections and backup targets.** Their secrets cannot be edited. Add a new connection or target with the new secret, move whatever uses the old one, then delete it. The old access key of an AWS user, or the old secret of an Azure application, is still valid after that: delete it in the cloud too.

### Settings

These are under **Security → Settings**, below the settings for watching and blocking:

| Setting | Default | Range |
|---|---|---|
| Key rotation (days): service account keys and ingest tokens | 90 | 7–730 |
| Secret rotation (days): other stored secrets | 180 | 7–1095 |
| Warn before expiry (days) | 21 | 1–120 |
| Critical before expiry (days) | 7 | 0–60, and less than the warning |
| Scan firewall rules for open management ports | On | — |

Firewall rules are read once a day. Dates are checked every hour, without calling anything outside wizmoni.

## Certificates

The **Certificates** tab lists every certificate wizmoni reads from your servers and every certificate uploaded here, with who it is for, its issuer chain, key and signature, validity, where it is used and the exact reason of the last check. **Needs attention** shows the ones that do not verify or reach a warning or critical step.

**Upload** adds one of these:

| Type | Used for | Private key |
|---|---|---|
| CA bundle | The checks of the chosen resources trust it next to the system's CAs | Not allowed |
| Intermediate chain | Completes the chain when a server does not send its intermediates | Not allowed |
| Client certificate | Presented by the checks of the chosen resources when the server asks for one | Required |
| Server certificate | Records and expiry alerts | Optional |

The upload is refused when the PEM cannot be read, a key does not belong to the certificate, or a passphrase is missing or wrong. A chain given out of order is saved with a warning. Keys are stored encrypted, like other secrets, and never shown again; the passphrase is not stored. **Download public PEM** returns the certificates only. **Check a private key** compares a pasted key with a certificate without storing it. **Replace** keeps the certificate's alerts and usage and records the change in its history. Changing a certificate or its usage checks the resources again at once.

This page covers the certificates and keys that wizmoni holds and reads. How the checks work and the `cert.*` rules are described in [Revisions, traffic and certificates](24-revisions-certificates.md).

## Project access

**Access** shows who can open the project and what they may do in it. A new person has no project until somebody adds them.

- **Add to the project** gives a person a role here: Viewer, Support, Editor, Developer or Admin. The role counts in this project only; somebody can be an admin here and a viewer elsewhere.
- **Permissions** next to a person opens the whole tree of rights. Each area can be open to look at, to work with or to change, and single rights below it can be switched on or off, for example **Resources** open but **Queries** closed.
- **Limits for everyone in this project** close a right, or cap an area, for the project as a whole, whatever role somebody has. Owners are not affected.
- **Restrict this project to its members** hides it even from accounts that open all projects. Owners always see every project.

A few rules apply: you can give only rights you have yourself, and you cannot change your own rights or an owner's. Every page and action checks the resulting rights, and that the object belongs to this project. How roles and rights work is described in [Settings and security](12-settings-security.md#roles-and-permissions).

## Single sign-on

**Settings → Security → Single sign-on** (admins only) adds a sign-in button for Google Workspace or for any OpenID Connect provider, such as Okta, Microsoft Entra ID, Keycloak or Authentik.

### How a sign-in works

1. The sign-in button sends the browser to the provider using the authorization code flow with PKCE (S256). wizmoni keeps a random state and nonce, and the page to return to, in a signed cookie for ten minutes.
2. The provider sends the browser back to the redirect URI with a code. wizmoni exchanges the code and the client secret for an ID token.
3. wizmoni checks the ID token's signature against the provider's published keys. It accepts RS256 and ES256, and fetches the keys again when a new one appears. It also checks:
   - the issuer and the audience
   - the expiry, allowing two minutes of clock skew
   - the nonce
   - that the email is verified
   - the allowed domains
4. wizmoni finds the person by the provider's subject identifier. On the first sign-in it matches by email instead. It then sets the console role by the rules below, starts a normal 14-day session and opens the page the person asked for, or the home page (see [Signing in and coming back](33-status-page-oncall.md#signing-in-and-coming-back)).

### Who can sign in

- **Allowed email domains.** Only verified emails in these domains can sign in. With Google, the Workspace domain in the token (`hd`) must match too, which keeps personal Gmail accounts out. The domains apply to everyone, invited or not.
- **Existing accounts** sign in as themselves. Disabled accounts cannot sign in.
- **Invitations.** If an address has a pending invitation, signing in uses it: the account is created with the invited role.
- **Create accounts on first sign-in.** Anyone else from an allowed domain gets an account with the **Role for new accounts** (or the role mapped from their groups). This option needs at least one allowed domain. Without it, only existing and invited people can sign in.
- **A new account sees no project** until somebody adds it to one, unless its invitation said otherwise ([Projects of a person](12-settings-security.md#projects-of-a-person)).
- Accounts created by single sign-on have no password. An admin can set one under **People**.

### Roles from groups

Some providers put the person's groups or roles in the ID token. If yours does, name that claim in **Groups claim**, such as `groups`. For a nested claim, write its path with dots, such as `realm_access.roles`. Then map its values to roles in **Group to role**, one per line:

```text
wizmoni-admins=ADMIN
sre=DEVELOPER
everyone=VIEWER
```

When several lines match, the highest role wins. With no match, a new account gets the role for new accounts.

**Update roles at every sign-in** sets the console role to the mapped one each time someone signs in. Removing someone from a group then takes effect at their next sign-in. Owners are never changed. Without this option, the mapping applies only when an account is created.

Make sure the provider puts the claim in the ID token: some add groups only to the access token. Google ID tokens carry no groups at all, so with Google Workspace leave the claim empty and give roles under **People**.

### Password sign-in

You can keep **Everyone may still use a password**, or switch to **Only owners (break-glass)**. With the second option, only owners can sign in with a password, so an outage at the provider cannot lock everyone out. Everyone else is told to use single sign-on, and each blocked attempt is written to the audit log as `auth.password_blocked`.

### Setting up Google Workspace

1. Set `WIZMONI_URL` to wizmoni's public address, such as `https://ops.example.com`, and restart wizmoni. When wizmoni runs under a base path, it is added for you. The redirect URI is then fixed: `https://ops.example.com/api/auth/sso/callback`.

   Without `WIZMONI_URL`, wizmoni builds the address from each request. Behind a proxy, that may not be the address the provider knows, and the panel warns you about it.
2. In the Google Cloud console, make sure the project has an OAuth consent screen. Choose the **Internal** user type so that only your organisation's accounts can use it.
3. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID** and choose the **Web application** type. Add the redirect URI that wizmoni shows under **Authorized redirect URIs**, create the client, and copy its client ID and secret.
4. In wizmoni, open **Settings → Security → Single sign-on** and fill it in:
   1. Provider: **Google Workspace**.
   2. The client ID and secret.
   3. The allowed domain, such as `example.com`.
   4. Who can sign in, and the role for new accounts.
   5. Click **Test connection**.
   6. Turn on **Allow single sign-on** and click **Save**.
5. Try signing in from a private window. Keep **Everyone may still use a password** until that works, then switch to **Only owners**.

### Setting up another OpenID Connect provider

1. In the provider, register wizmoni as a confidential web application with:
   - the authorization code flow
   - the redirect URI above
   - the scopes `openid email profile`
2. In wizmoni, enter the provider's issuer URL, the client ID and the secret. wizmoni reads `/.well-known/openid-configuration` under the issuer URL, and every endpoint listed there must use HTTPS. Example issuer URLs:
   - `https://login.microsoftonline.com/<tenant-id>/v2.0` for Microsoft Entra ID
   - `https://sso.example.com/realms/<realm>` for Keycloak
3. Click **Test connection**. It reports the provider's address and how many signing keys the provider publishes.

### When sign-in fails

The login page says why. The most common reasons:

| Message | Cause |
|---|---|
| This account's domain is not allowed to sign in. | The email (or Google's `hd`) is outside the allowed domains |
| There is no wizmoni account for this email. | There is no account and no invitation, and accounts are not created automatically |
| The sign-in took too long or was started in another tab. | More than ten minutes passed, or the state did not match; start again |
| The provider did not return an ID token. | The client ID, secret or redirect URI is wrong |
| The ID token has expired. | The server's clock is wrong |
| This email is already linked to a different single sign-on identity. | The account is already linked to another provider or subject |

Every failure is written to the audit log as `auth.sso_failed` with its reason. Successful sign-ins are written as `auth.sso_signed_in`.

## Audit log export

**Settings → Security → Audit log export** (admins only) copies every audit event to places you keep for compliance or investigations. That includes sign-ins, changes, reads of contents and security decisions. Each destination keeps its own position, so several destinations can run side by side.

| Destination | What it writes | Needs |
|---|---|---|
| Cloud Storage | One NDJSON file per batch at `prefix/YYYY/MM/DD/HHMMSS-<first id>.ndjson`; files are never overwritten | A Google Cloud credential with `roles/storage.objectCreator` on the bucket |
| BigQuery | Rows streamed into a table partitioned by day on `at`; the table is created if missing, with the columns `id`, `at`, `kind`, `project_id`, `project`, `user_id`, `user` and `detail` (JSON text) | `roles/bigquery.dataEditor` on the dataset; create the dataset first |
| Amazon S3 | The same files as in Cloud Storage | An AWS connection that may write to the bucket (`s3:PutObject`); wizmoni finds the bucket's region itself |
| Azure Blob Storage | The same files, in a container of a storage account | An Azure connection with the role **Storage Blob Data Contributor** on the container |
| Webhook (HTTPS) | A POST per batch, as NDJSON or a JSON array, to any SIEM or log pipeline | An HTTPS address (plain HTTP only for `localhost`) |
| Splunk HEC | Events sent to the HTTP Event Collector with your index, the sourcetype `wizmoni:audit` and the source `wizmoni` | A HEC token |
| Syslog (RFC 5424) | One message per event over TCP or TLS, with octet-counting framing (RFC 6587, RFC 5425) | A syslog server; TLS on port 6514 is recommended |

A destination in a cloud is opened with a connection stored in one of your projects: a key, or the identity of the machine that wizmoni runs on. The dialog lists only the connections of that cloud.

Every event is sent as one JSON record. Files, the webhook and syslog carry it as is; Splunk and BigQuery wrap the same fields in their own formats:

```json
{"id":"cm4x…","at":"2026-12-13T09:41:07.512Z","kind":"credential.rotated","projectId":"cl9p…","project":"payments","userId":"cu2k…","user":"wizard@example.com","detail":{"id":"cm1a…","email":"mon@acme-prod.iam.gserviceaccount.com"}}
```

### How sending works

- **Timing and order.** Events are sent in time order, about 15 seconds after they happen, so a slow transaction cannot be skipped. wizmoni sends every minute, in batches of up to 500, and at most 20 batches a minute for each destination.
- **Start from.** Choose **New events only**, or **All stored events**, which goes as far back as the audit log does.
- **At least once.** After a failure, the batch is sent again, so a receiver may see an event twice. Deduplicate on `id`. BigQuery uses `id` as the insert ID, and files in Cloud Storage, S3 and Blob Storage never overwrite one another.
- **Failures.** After a failure, the destination waits 1, 2, 4 and more minutes between tries, up to an hour. Its position never moves past an event that was not delivered. After five failures in a row, wizmoni writes an `auditExport.failing` event, and the destination shows **Failing ×5**.
- **Send test** sends one `auditExport.test` event without moving the position. **Send now** sends whatever is waiting at once.
- **Pausing and deleting.** Pausing a destination keeps its position. Deleting it leaves the events already sent at the destination.

### Webhook

A webhook request carries these headers:

| Header | Content |
|---|---|
| `content-type` | `application/x-ndjson` or `application/json` |
| `x-wizmoni-event` | `audit` |
| `x-wizmoni-delivery` | The batch's first and last event IDs |
| `x-wizmoni-timestamp` | When the batch was sent, in Unix seconds |
| Extra headers | The ones you list, stored in plain text |
| Secret header | Optional, such as `Authorization: Bearer …` or `DD-API-KEY: …`; stored encrypted |
| `x-wizmoni-signature` | With a signing secret: `sha256=` followed by the HMAC-SHA256 of `timestamp.body`, the same scheme that webhook notification channels use |

To check the signature on the receiving side:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret, timestamp, body, signature) {
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
```

### Syslog

Each event becomes one RFC 5424 message:

| Part | Value |
|---|---|
| PRI | Built from the facility (`audit` by default, or `auth`, `authpriv`, `local0`–`local7`) and the severity: warning for failed, denied, blocked, error, delete, revoke and disable events, notice for the rest |
| HOSTNAME | The host of `WIZMONI_URL`, or the machine's name |
| APP-NAME | Your choice (`wizmoni` by default) |
| MSGID | The event kind |
| Message | The event's JSON |

TLS checks the server's certificate against the system trust store, or against a CA certificate you paste. Plain TCP sends audit events unencrypted.

### Secrets and audit

The signing secret, the secret header value and the HEC token are stored encrypted with `AUTH_SECRET` and never sent back to the browser. **Remove the stored secrets** clears them.

Changes to destinations are written to the audit log as `auditExport.created`, `auditExport.updated`, `auditExport.deleted`, `auditExport.enabled`, `auditExport.disabled` and `auditExport.tested`.

## Permissions

| Permission | Here |
|---|---|
| view | Every tab except **Settings**: scans, attacks, open ports, the cloud accounts, keys, certificates, members. Downloading reports |
| operate | **Scan now**, working on attacks, accepting a risk and reopening it, asking Claude |
| configure | Scan plans, your own checks, importing results, blocking addresses, repairs in the cloud and undoing them, replacing keys, managing members and their permissions, the security settings with the places to block in |
| admin (console) | Single sign-on and audit log export |

Each line of an area can be opened or closed on its own, so somebody can work on attacks without being able to block addresses, or look at the cloud accounts without being able to repair anything ([Roles and permissions](12-settings-security.md#roles-and-permissions)).

These actions are written to the audit log:

- **Scans:** `security.scan.start`, `security.scan.cancel`, `security.scan`, `security.profile.create`, `security.profile.update`, `security.profile.delete`
- **Your own checks and imports:** `security.check.create`, `security.check.update`, `security.check.delete`, `security.check.try`, `security.scan.import`, `security.scan.import.delete`
- **Attacks and blocks:** `security.attack.dismiss`, `security.block.add`, `security.block.extend`, `security.block.remove`, and `security.block.restored` when wizmoni had to put lines back
- **Places to block in:** `security.place.add`, `security.place.edit`, `security.place.apply`, `security.place.key`, `security.place.remove`
- **Cloud accounts:** `security.cloud.repair`, `security.cloud.undo`, `security.cloud.accept`, `security.cloud.reopen`
- **Risks and settings:** `security.accept`, `security.reopen`, `security.risk.accept`, `security.risk.withdraw`, `security.watch.settings`, `security.blocking.settings`, `security.settings`
- **Rotation:** `ingestToken.rotated`, `credential.rotated`
- **Project access:** `project.member`, `project.member.claims`, `project.limits`, `project.restricted`
- **Single sign-on:** `sso.saved`, `auth.sso_signed_in`, `auth.sso_failed`, `auth.password_blocked`, and `user.role` when a sign-in changes someone's role
- **Audit log export:** the `auditExport.*` events listed above

## Example

The payments project runs NATS on three Compute Engine VMs, and the team works through what the first scans find:

1. **An open port.** The first daily scan lists `nats-1` with ports 22 and 8222 open to `0.0.0.0/0` through the rule `allow-admin`. It is critical, because the monitoring port answers without a password. The team narrows the rule to the VPN range and leaves port 22 to Identity-Aware Proxy. The next **Scan now** drops the row, and the finding closes after three evaluations.
2. **An old key.** The monitoring connection's service account key is 120 days old against a 90-day policy, and IAM confirms the date. An admin creates a new JSON key, pastes it into **Replace key**, checks that collection continues, and deletes the old key in Google Cloud.
3. **A token.** The CI ingest token is rotated, and the deploy pipeline picks up the new token within the 24-hour grace period.
4. **An attack.** At night one address asks the payments API for `/.env`, `/wp-login.php` and forty other pages that do not exist. The attack is an **attempt**: the server refused everything. A flow blocks the address for 24 hours in the nginx that stands in front of the API, and writes to Slack. Claude's plan points at what the scan had found on the same server: the proxy has no rate limit. The team opens the problem, copies the lines for nginx, and the next scan passes the check.
5. **A report.** The weekly deep scan writes a PDF for the auditors and an Excel workbook for the team. The auditors' own scanner writes SARIF; its file is imported, so both lists are worked through in one place.
6. **Access and audit.** Single sign-on with Google Workspace is limited to `example.com`, and the payments project is restricted to the payments team. Every audit event is streamed to BigQuery, so the auditors have one table to query:

```sql
SELECT `at`, user, kind, detail
FROM audit.wizmoni_audit
WHERE kind LIKE 'credential.%'
ORDER BY `at` DESC
```

<!-- foot -->
← Previous: [Costs](30-costs.md) · [Documentation](README.md) · Next: [Dashboards, saved views and search](32-dashboards-views-search.md) →
<!-- /foot -->
