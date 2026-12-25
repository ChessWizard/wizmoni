<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/31-security.md)
<!-- /nav -->

# Security

**Govern → Security** shows a project's exposure and secrets in one place: management ports that firewall rules open to the whole internet, the age and expiry of every key, certificate and token wizmoni holds, and who may open the project. For the whole console, **Settings → Security** adds single sign-on with Google Workspace or any OpenID Connect provider, and copies the audit log to Cloud Storage, BigQuery, a SIEM or a syslog server.

## The tabs

| Tab | Question | Built from |
|---|---|---|
| Overview | How many things need attention, and when was the last scan? | Everything below, with the project's security settings |
| Open ports | Which VMs accept SSH, Redis, NATS monitoring and similar ports from anywhere? | The firewall rules and VMs of the connected Google Cloud projects, read once a day |
| Keys & certificates | Which keys are old, and which certificates and tokens run out soon? | The project's connections (CI/CD provider tokens included), resource secrets, backup targets and ingest tokens, plus key dates from IAM |
| Certificates | Which certificates do the servers present and which were uploaded, when do they end, and do they verify? | The hourly certificate checks and the certificates uploaded here |
| Access | Who can open this project, and with which role? | Console roles and the project's own roles |

Every item that needs attention also becomes a finding under **Insights** (`security.exposure`, `security.expiry`, `security.rotation`, `security.personalCredential`). It reaches the inbox, the on-call route and incidents like any other finding. The finding closes on its own once the item is gone for three evaluations in a row, which run every hour and after every scan. Accepting the risk closes it at once.

## Open management ports

Once a day, and on **Scan now**, wizmoni lists the firewall rules and VMs of every Google Cloud project that the project's resources and connections point at. A VM counts as exposed through a rule when all of these hold:

- The rule is an enabled ingress rule whose source ranges include `0.0.0.0/0` or `::/0`.
- The rule applies to the VM: same network, and the VM carries one of its target tags or runs as one of its target service accounts. A rule with neither applies to every VM in the network.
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
- links to the rule and the VM in the Google Cloud console

**How to close it** lists the usual fixes:

1. Limit the rule's source ranges to your office, VPN or bastion addresses instead of `0.0.0.0/0`.
2. For SSH and RDP, use Identity-Aware Proxy (`35.235.240.0/20`) or OS Login instead of an open port.
3. Bind internal services such as Redis, NATS monitoring, ClickHouse and etcd to private addresses, and remove the external IP if the VM does not need one.

The scan only reads. wizmoni never changes a firewall rule. If a Google Cloud project cannot be read (usually because of a missing role), the Overview shows the error for that project and keeps the open ports found earlier. A lost permission never makes an exposure look fixed.

The scan needs `roles/compute.viewer` on every Google Cloud project it reads. That role includes `compute.firewalls.list` and `compute.instances.list`. wizmoni cannot scan the ports of servers outside Google Cloud, because it has no firewall API to read there. It still checks their keys, certificates and secrets.

### Accepting a risk

Some open ports are intentional, such as a bastion host, or a NATS leaf node that sits behind TLS and authentication. **Accept risk** asks for two things:

- a note of 3 to 500 characters
- how long the acceptance lasts: 7, 30, 90, 180 or 365 days, or no end date

The item stays listed, showing who accepted it, when, and until when. Its finding closes at once and no new one opens until the acceptance ends. After that date, the item counts again at the next hourly evaluation. **Reopen** removes the acceptance immediately. Keys, certificates and tokens are accepted the same way.

## Keys, certificates and tokens

| Kind | What it is | Age counted from | Expiry |
|---|---|---|---|
| Service account key | The JSON key of a Google Cloud service account connection | The key's creation in IAM when wizmoni can read it, otherwise when the key was stored in wizmoni | The key's end date in IAM, if it has one |
| Personal Google credential | A connection that uses a person's application default credentials | — | — (always a warning: use a service account instead) |
| Client and CA certificates | PEM certificates stored with resources and with Docker and Kubernetes connections (the `cert` and `ca` fields) | — | A client certificate: the earliest end date of the certificate and the intermediates that issue it. A CA bundle: the end date of the CA that issued what the resource's server presents, or the last end date in the bundle when that is not known — an old extra CA in a bundle does not raise an alert |
| Tokens | JWTs that wizmoni stores as tokens: NATS `.creds` files, monitoring and bearer tokens, Kubernetes tokens | When the token was issued (`iat`) | The token's `exp`, in seconds or milliseconds; `0` or no `exp` means no end date |
| CI/CD provider tokens | The GitHub, GitLab and Argo CD tokens of delivery connections | — | The end date the provider reported when the connection was added or updated: GitHub's token expiration header, GitLab's `expires_at`, the Argo CD token's `exp`; none means no end date |
| Ingest tokens | The project's tokens for traces, deploy reports and load tests | Creation | The end date chosen when the token was made |
| Connections of customers' servers | The token of each connected server of the project's [installation](43-onprem.md) | Connection | None; it stays open until you disconnect the server |
| Remote access to customers' servers | Each open [remote access](44-remote-access.md) of the project, with the last time it was used | The day it was opened | None here; the end date the customer set is on the **Remote access** tab. It ends when the customer or you end it |
| Stored secrets | Passwords, keys and tokens in resources, connections and backup targets | The last time the secret changed | — |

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
- **Connections and backup targets.** Their secrets cannot be edited. Add a new connection or target with the new secret, move whatever uses the old one, then delete it.

### Settings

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

By default, everyone who signs in uses every project with their console role. **Access** changes that for one project:

- **A project role.** Viewer, Developer, Admin or No access replaces the console role in this project only, in either direction. A developer can be an admin of their own team's project, and an admin can be kept out of a project with **No access**.
- **Restrict this project to its members.** This hides the project from everyone without a project role. Owners always see every project, with full rights.

A few rules apply:

- Changing project roles needs the configure permission in the project.
- You can give roles only up to your own.
- You cannot change your own role or an owner's.
- If you restrict a project you are not a member of, wizmoni adds you as a member with your current role, so you do not lock yourself out.

Every page and action in the project checks the effective role. Every action also checks that the object it changes belongs to that project.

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
| Webhook (HTTPS) | A POST per batch, as NDJSON or a JSON array, to any SIEM or log pipeline | An HTTPS address (plain HTTP only for `localhost`) |
| Splunk HEC | Events sent to the HTTP Event Collector with your index, the sourcetype `wizmoni:audit` and the source `wizmoni` | A HEC token |
| Syslog (RFC 5424) | One message per event over TCP or TLS, with octet-counting framing (RFC 6587, RFC 5425) | A syslog server; TLS on port 6514 is recommended |

For Cloud Storage and BigQuery, choose any Google Cloud credential stored in a project: a service account key, or the identity of the VM that wizmoni runs on.

Every event is sent as one JSON record. Cloud Storage, the webhook and syslog send it as is; Splunk and BigQuery wrap the same fields in their own formats:

```json
{"id":"cm4x…","at":"2026-12-13T09:41:07.512Z","kind":"credential.rotated","projectId":"cl9p…","project":"payments","userId":"cu2k…","user":"ada@example.com","detail":{"id":"cm1a…","email":"mon@acme-prod.iam.gserviceaccount.com"}}
```

### How sending works

- **Timing and order.** Events are sent in time order, about 15 seconds after they happen, so a slow transaction cannot be skipped. wizmoni sends every minute, in batches of up to 500, and at most 20 batches a minute for each destination.
- **Start from.** Choose **New events only**, or **All stored events**, which goes as far back as the audit log does.
- **At least once.** After a failure, the batch is sent again, so a receiver may see an event twice. Deduplicate on `id`. BigQuery uses `id` as the insert ID, and Cloud Storage files never overwrite one another.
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
| view | Every tab and every item |
| operate | **Scan now**, accepting a risk and reopening it |
| configure | The security settings, rotating ingest tokens, replacing service account keys, project roles and restricting the project |
| admin (console) | Single sign-on and audit log export |

These actions are written to the audit log:

- **Security:** `security.scan`, `security.accept`, `security.reopen`, `security.settings`
- **Rotation:** `ingestToken.rotated`, `credential.rotated`
- **Project access:** `project.member`, `project.restricted`
- **Single sign-on:** `sso.saved`, `auth.sso_signed_in`, `auth.sso_failed`, `auth.password_blocked`, and `user.role` when a sign-in changes someone's role
- **Audit log export:** the `auditExport.*` events listed above

## Example

The payments project runs NATS on three Compute Engine VMs, and the team works through what the first scans find:

1. **An open port.** The first daily scan lists `nats-1` with ports 22 and 8222 open to `0.0.0.0/0` through the rule `allow-admin`. It is critical, because the monitoring port answers without a password. The team narrows the rule to the VPN range and leaves port 22 to Identity-Aware Proxy. The next **Scan now** drops the row, and the finding closes after three evaluations.
2. **An old key.** The monitoring connection's service account key is 120 days old against a 90-day policy, and IAM confirms the date. An admin creates a new JSON key, pastes it into **Replace key**, checks that collection continues, and deletes the old key in Google Cloud.
3. **A token.** The CI ingest token is rotated, and the deploy pipeline picks up the new token within the 24-hour grace period.
4. **Access and audit.** Single sign-on with Google Workspace is limited to `example.com`, and the payments project is restricted to the payments team. Every audit event is streamed to BigQuery, so the auditors have one table to query:

```sql
SELECT `at`, user, kind, detail
FROM audit.wizmoni_audit
WHERE kind LIKE 'credential.%'
ORDER BY `at` DESC
```

<!-- foot -->
← Previous: [Costs](30-costs.md) · [Documentation](README.md) · Next: [Dashboards, saved views and search](32-dashboards-views-search.md) →
<!-- /foot -->
