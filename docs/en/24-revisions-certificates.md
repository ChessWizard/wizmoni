<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/24-revisions-certificates.md)
<!-- /nav -->

# Revisions, traffic and certificates

What a service has deployed, where its traffic goes and when its certificates expire, read from where it runs — and the changes to them made from the same place, each checked before it is made.

## Revisions and traffic

| Where it runs | What the **Revisions & traffic** tab shows | What can be changed |
|---|---|---|
| Cloud Run service | Revisions with their image, creation time, readiness, tags and share of traffic; each revision's settings and a comparison with the running template | The traffic split (tags kept); a new revision; tags; deleting an unused revision |
| Cloud Run worker pool | Revisions and their share of instances; each revision's settings and a comparison | The instance split; a new revision; deleting an unused revision |
| Kubernetes deployment | The rollout history: each revision with its image and pods | Restart, pause, resume, roll back to a revision |
| Kubernetes stateful set | Its revision history | — |
| Amazon ECS service | Its task definitions with image, size and the tasks each one runs | A new revision; restart; going back to an earlier one |
| AWS Lambda | The versions of the function with their aliases and the share an alias gives them | For a function named with an alias: the split between two versions and going back. A new version when it runs a container image |
| Azure Container Apps | Revisions with image, replicas, labels and share of traffic; each revision's settings and a comparison | A new revision; restart; going back. The traffic split in multiple revision mode |
| Azure App Service | The deployment slots with their image, state and share of the requests | The share of the slots; swapping a slot into production; restart; a new image when it runs a container |
| Docker, virtual machines | — | — |

Every change is an outward action, so it goes through a confirmation that names what changes, with **Check (dry run)** first: Cloud Run validates the new split without applying it, Kubernetes runs the change as a server-side dry run. AWS and Azure offer no such trial for most changes, so there wizmoni reads the current state and shows what would be different. A split must use whole percentages that add up to 100, each revision once. A change made is written to the audit log with the split it replaced, and notified to channels that follow **Changes made in wizmoni**.

### Cloud Run revisions in detail

- **Details** on a revision shows its settings: image, command, CPU and memory, instances, requests per instance, timeout, ports, service account, VPC, labels and the names of its environment variables. A value set directly on the revision never leaves the server; a Secret Manager reference shows the secret and its version. **Compare with current** lists what changed from that revision to the running template; a changed variable shows as changed, without its value.
- **New revision** starts from the running template or from any earlier revision (**Deploy from this revision** fills that in) and changes only the fields filled in: image, CPU, memory, requests per instance, timeout, minimum and maximum instances, environment variables (set or remove), a name suffix and a tag. **Restart** deploys the same settings again. The traffic either stays where it is, with the new revision starting at 0% (the default), or moves entirely to the new revision once it is ready. **Check** sends the whole update to Cloud Run with `validateOnly`, which changes nothing, and lists the changes and the split that would follow; **Deploy** opens only after that and checks once more before applying. Every update carries the service's `etag`, so a deploy made elsewhere in the meantime makes it fail instead of being overwritten.
- **Tags** give a revision its own URL without a share of the traffic; a tag already on another revision moves. **Delete** removes a revision that serves no traffic, has no tag and is not the newest one; it can't be undone.
- Deploying needs `roles/run.developer` on the service and `iam.serviceAccounts.actAs` on the service's runtime service account; reading needs `roles/run.viewer`. A service deployed by CI keeps being deployed by CI: the next CI run replaces what was changed here.
- Each deploy, tag and delete is written to the audit log (with the fields that changed, never variable values) and notified as **Revision change**.

### ECS, Lambda, Container Apps and App Service

| Service | How a new version is made | How going back works | Good to know |
|---|---|---|---|
| ECS | A new revision of the task definition is registered, and the service rolls to it | The service runs the earlier task definition again. One that was deregistered cannot run | An ECS service has no share per revision: a deployment replaces all of its tasks |
| Lambda | Variables or image are changed, then a version is published and the alias pointed at it | The alias points to the earlier version | Name the function with its alias, such as `orders:live`. Without one every call goes to the newest code. An alias shares calls between two versions at most, and never with `$LATEST` |
| Container Apps | The template is changed, which creates a revision | In multiple revision mode the earlier revision gets all the traffic; in single revision mode its template becomes the newest revision, named `back-…` | Traffic can be shared out only in multiple revision mode, which you switch on in Azure |
| App Service | The new image is set and the app restarts | The slot is swapped with production | Slots need the Standard plan or a higher one |

These changes need the rights under **Rights it needs → Scale, deploy and run** on the connection ([Google Cloud, AWS and Azure](48-clouds.md#the-rights-a-connection-needs)).

## Certificates

About once an hour wizmoni opens a TLS handshake to each TLS address of a resource — a NATS client or monitoring port, `rediss://`, PostgreSQL (unless `sslmode` is `disable`), an `https` ClickHouse or health-check address, an endpoint — reads the certificate the server presents and closes. Nothing is sent after the handshake. The **Certificates** tab of a resource shows each certificate's subject, alternative names, issuer chain, key and signature, expiry, the protocol and the cipher, and the exact reason of the last check.

### How a check is made

| Step | What wizmoni does |
|---|---|
| Speak the protocol | NATS: read the `INFO` line and start TLS on the same connection; when the server waits for the client hello first (`handshake_first`), start TLS without reconnecting. PostgreSQL: send the `SSLRequest` and start TLS after `S`. Redis, ClickHouse and HTTPS: TLS at once |
| Name to check | The server name set in the resource's TLS settings, else the host of the address. An IP address is matched against the certificate's IP alternative names and no SNI is sent; a host name is matched against its DNS names, wildcards included |
| Trust | The system's CAs, plus the CA on the resource's TLS settings and any CA bundle or chain uploaded on **Security › Certificates** and assigned to the resource (or to its cluster). A client certificate set on the resource, or an uploaded one, is presented when the server asks |
| Revocation | When the server staples an OCSP answer, a revoked certificate is reported |
| Close | The handshake is completed and the connection closed cleanly, so servers log no `EOF` |

### What counts as a problem

Connection problems and certificate problems are kept apart:

| Reading | Meaning | Finding |
|---|---|---|
| Could not be read | No connection, no answer in time, an unexpected answer, TLS not offered, or the handshake failed | `cert.handshake` (info) only after the number of consecutive hourly checks set in the rule (`checks`, 2 by default) |
| Expired, expiring | The end date has passed or is near | `cert.expiry`, by the expiry steps below |
| Not valid yet, name does not match, not trusted, revoked | The certificate does not verify against the trust given to the resource | `cert.invalid`, only when a second reading a few seconds later agrees |
| Weak key, weak signature, old TLS version | RSA under 2048 bits, EC under 256 bits, DSA, MD5 or SHA-1 signatures, TLS 1.0 or 1.1 | `cert.weak` |

A single failed handshake never opens a finding: the check is repeated, and a reading that does not repeat is shown as recovered. When verification is turned off for a resource (`insecure`, or PostgreSQL `sslmode` other than `verify-full`), only the dates and the strength are judged. Adding the right CA, by hand or by uploading it, starts a new check at once and clears the finding.

### Expiry alerts

| Step | Default | Severity |
|---|---|---|
| `infoDays` | 30 | Info (shown, not announced) |
| `warnDays` | 14 | Warning |
| `critDays` | 7 | Critical, also once expired |
| `finalDays` | 1 | A separate critical reminder |

The steps are the parameters of the `cert.expiry` rule: change them for the project under **Insights › Rules**. A certificate can have its own steps, or none, on **Security › Certificates** (details › **Expiry alerts**). Findings are routed like any other: see [Notifications](10-notifications.md) for the routes. The same steps date uploaded certificates and the CA bundles and client certificates stored on resources.

### Renewal

On Kubernetes the tab also lists the namespace's cert-manager certificates: what they cover, whether they are ready, when they expire and when cert-manager will renew them. **Renew now** does what `cmctl renew` does — the certificate gets an `Issuing` condition and cert-manager issues a new one — after a dry run, with a confirmation, an audit entry and a change notification. The **Renewal** column then follows the request: requested, issuing, renewed (a new revision or a later end date), failed (cert-manager reported a failure, or the certificate stayed not ready) or no progress after 30 minutes. Elsewhere renewal stays with whoever issues the certificate; wizmoni shows when it is due, and **Check now** confirms the new one.

<!-- foot -->
← Previous: [Logs Explorer](23-logs.md) · [Documentation](README.md) · Next: [Watching PostgreSQL](25-postgres.md) →
<!-- /foot -->
