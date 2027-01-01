<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/09-backups.md)
<!-- /nav -->

# Backups

A backup policy says what to back up, where, how often and how long to keep it. Every kind of resource has a strategy that fits it, a new policy starts switched off with a dry run to check it first, every backup is checked where it lands, can be encrypted before it leaves the server, and opens without wizmoni.

## Strategies

wizmoni offers a resource only the strategies that fit its kind and where it runs. What the resource keeps comes first; what its host can copy comes after.

| Strategy | For | What it does | Where the copy is kept | Restore |
|---|---|---|---|---|
| NATS stream backup | NATS servers and NATS clusters | Runs `nats stream backup` for each chosen stream (all when none is chosen), optionally with consumer configuration. A cluster is backed up once, through any member that answers, failing over to the next. | Your targets | `nats stream restore <folder>` |
| Redis RDB copy | Self-managed Redis | Asks Redis for a snapshot over the replication protocol, the way `redis-cli --rdb` does, and checks its header and end marker. Nothing is written on the Redis server. | Your targets | Stop Redis, put `dump.rdb` where `CONFIG GET dir` / `dbfilename` point, start it with AOF off |
| Memorystore export | Memorystore for Redis | Asks Google to export the instance into a Cloud Storage bucket and checks the object arrived. | Your GCS target, unencrypted (Google writes it) | `gcloud redis instances import` |
| ClickHouse export | ClickHouse | Writes `schema.sql` (database and tables in an order that restores) and one gzip-compressed Native file per table that stores data. Portable: any ClickHouse reads it. | Your targets | `clickhouse-client < schema.sql`, then one `INSERT … FORMAT Native` per table |
| ClickHouse native backup | ClickHouse | Runs `BACKUP … TO Disk(…) ASYNC` and follows it in `system.backups`. Needs a backup disk in the server's configuration (`backups.allowed_disk`). | On that disk; wizmoni never deletes it | `RESTORE … FROM Disk(…)` |
| PostgreSQL dump | PostgreSQL | Runs `pg_dump --format=custom` for each chosen database (the configured one when none is chosen, or every database the user may connect to), from one consistent snapshot without stopping writes; optionally roles and tablespaces with `pg_dumpall --globals-only --no-role-passwords`. `pg_dump` must be at least the server's major version ([Watching PostgreSQL](25-postgres.md)). | Your targets | `pg_restore --clean --if-exists --no-owner -d <database> <file>.dump`; `psql -f globals.sql` first for roles |
| ZITADEL export | ZITADEL, self-hosted or Cloud | Asks ZITADEL for its own export (`POST /admin/v1/export`): organizations, users, projects, applications and grants, written as a file its import takes back, plus the instance settings that can be read, without their secrets. Password hashes and one-time code secrets only when every target encrypts. Needs an API token on the resource ([Watching ZITADEL](46-zitadel.md)). | Your targets | `curl -X POST … --data @zitadel-export.json <address>/admin/v1/import` |
| Web server configuration | nginx, Caddy, Traefik, HAProxy, Envoy and Apache | On Docker, every file of the configuration folder as it is; on Kubernetes, the ConfigMaps the workload mounts, ready for `kubectl apply`; with only an admin address, what Caddy, Traefik or Envoy has loaded. Passwords are masked and private keys left out unless every target encrypts. | Your targets | `docker cp`, a configuration test and a reload; `kubectl apply -f config`; for Caddy `POST /load` |
| Whole product group | A product group ([Projects and resources](03-projects-resources.md)) | Backs up every member, or the chosen ones, in one run: each with its own strategy, into its own folder of one set. When one member fails the run fails, so a set is always complete. | Your targets | Each member's own commands, starting in its folder |
| Platform definition | Anything on Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes or Docker | Saves the definition of the service, task, function, app, workload or container, without what the platform writes itself. Environment values are masked unless every target encrypts. | Your targets | `curl -X PATCH …` for Cloud Run, `aws ecs register-task-definition`, `aws lambda update-function-configuration`, `az rest`, `kubectl apply -f`, `docker compose up -d` |
| Compute Engine disk snapshot | Anything on a Compute Engine VM | Snapshots the VM's disks through the Compute API. Crash-consistent. | In Compute Engine, in the storage location you choose | Create a disk from the snapshot and attach it |
| Snapshot by the cloud | EC2 and Azure machines and the servers on them, RDS, Aurora, Cloud SQL, Azure Database for PostgreSQL, ElastiCache | The cloud copies the disks or the database itself, and wizmoni waits until the copy is complete. No data passes through wizmoni. | In the same account; the cloud bills the storage | `aws rds restore-db-instance-from-db-snapshot`, `gcloud sql backups restore`, `az postgres flexible-server restore`, or a new disk from the snapshot |

Every set carries `RESTORE.txt` with these commands written out for its own files. Stream backups need the `nats` CLI on the wizmoni server (it is in the container image) and a client URL on the resource or on one of the cluster's members. Credentials, NKeys, `.creds` files and TLS material reach the CLI through its environment and private temporary files, never the command line.

## What is protected

The top of the page lists every resource that holds data and says how it stands: **up to date**, **out of date** (nothing succeeded for two intervals), **first run pending**, **policy is off**, **settings only** (a policy saves how the workload runs, but not its data) or **no backup**, with the last success and the strategies that fit. **Add policy** in a row opens the form for that resource. Resources that only have settings to save, such as web apps, are shown on request.

One backup can protect more than its own resource: a product group's policy covers its members, a dump of one PostgreSQL server covers the others of its cluster, and a dump of ZITADEL's PostgreSQL database covers the ZITADEL that keeps everything in it.

Every resource that can be backed up has a **Backups** tab of its own: the same page, for that resource and its members only.

> Restoring a ZITADEL database needs the instance's master key (`ZITADEL_MASTERKEY`). wizmoni never sees it; keep it where you keep your other keys, or the restored database cannot be read.

## Check first, then switch on

A new policy is saved **off**. **Check (dry run)** — on the form before saving and on every saved policy — reads the resource and the target without writing anything: the streams, tables or keys it would copy with their sizes as measured, whether the target can take them, and what to expect (a Redis snapshot that has to be forked, a ClickHouse server with no backup disk, environment values that would be masked). Switch the policy on when the check reads right. **Edit** changes a saved policy without losing its history. Saving a policy, switching it on or off and every successful run are written to the audit log.

## The practices it follows

| Practice | How |
|---|---|
| A backup is never half there | A set is written under a `.partial` name and renamed once every file arrived; in a bucket the manifest is uploaded last. A set without its manifest is not a backup. |
| It describes itself | Every set holds `manifest.json` (what, when, sizes, SHA-256 of what is stored and of what it decrypts to), `SHA256SUMS` and `RESTORE.txt` with the exact commands. |
| It is checked where it lands | After delivery every file's size is compared on the target, and for a local folder its checksum too. A run whose copy cannot be confirmed fails, and the incomplete copies are removed. **Verify now** checks an old run again. |
| It is encrypted before it leaves | Per target: AES-256-CBC with PBKDF2-SHA256 (200,000 iterations) in OpenSSL's own format, so `openssl` and the passphrase open it, wizmoni not needed. |
| 3-2-1 | A policy delivers to its target and **also copies to** further targets: a second medium, a different site. |
| Retention that keeps history | The newest N, plus the newest of each of the last days, weeks and months (grandfather-father-son). Failed runs are kept for their logs. |
| Silence is noticed | When nothing has succeeded for two intervals and ten minutes, a *backup overdue* warning goes out, once until the next success. |

## Targets

- **Local folder** — a path on the wizmoni server; relative paths are under `WIZMONI_HOME`. Mount a different disk or a network share here, not the disk the data is on.
- **Google Cloud Storage** — a bucket and prefix, with a project credential that can create, list and delete objects. Turn on object versioning or a retention lock on the bucket for protection against deletion.
- **Amazon S3** — a bucket and prefix, with an AWS connection that has `s3:PutObject`, `s3:ListBucket` and `s3:DeleteObject` on the bucket. wizmoni finds the bucket's region itself. A file over 1 GiB is sent in parts, and the parts are removed again when one of them fails. Versioning or Object Lock on the bucket protects against deletion.
- **Azure Blob Storage** — a storage account, container and prefix, with an Azure connection that has the role *Storage Blob Data Contributor* on the container or the account. Soft delete or an immutability policy protects against deletion.
- **SFTP server** — any server that speaks SFTP over SSH: a NAS, a backup host, a storage box. Key authentication only, with the server's host key pinned.

Each run writes `<project>/<resource>/<timestamp>/` under the target. Snapshots and ClickHouse native backups need no target: the cloud or the server keeps them. A Memorystore export needs a Cloud Storage target without encryption, because Google writes the file itself.

## Example: encrypted backups to an SFTP server

On the backup server, as root, make a user that can only use SFTP and only inside its own folder:

```bash
useradd --create-home --shell /usr/sbin/nologin wizbackup
mkdir -p /home/wizbackup/.ssh /srv/backups/wizmoni
chown wizbackup: /srv/backups/wizmoni
cat >> /etc/ssh/sshd_config <<'CONF'
Match User wizbackup
    ForceCommand internal-sftp
    AllowTcpForwarding no
    X11Forwarding no
CONF
systemctl reload sshd
```

On any machine, make a key for this purpose only and give the server its public half:

```bash
ssh-keygen -t ed25519 -N '' -C wizmoni-backup -f wizmoni_backup
cat wizmoni_backup.pub | ssh root@backup.example.com 'cat >> /home/wizbackup/.ssh/authorized_keys && chown -R wizbackup: /home/wizbackup/.ssh && chmod 700 /home/wizbackup/.ssh && chmod 600 /home/wizbackup/.ssh/authorized_keys'
```

In wizmoni, **Backups → Add target → SFTP server**:

1. Host `backup.example.com`, port `22`, user `wizbackup`, folder `/srv/backups/wizmoni`.
2. Private key: paste the contents of `wizmoni_backup` (the file without `.pub`). It is stored encrypted and never shown again; delete the file afterwards.
3. **Read the keys from the server**, then compare the fingerprints with the server's own, run on the server: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Only when they match, keep them: from then on wizmoni talks only to a server that shows one of these keys.
4. Tick **Encrypt backups before they leave the server** and set a passphrase of at least 16 characters. Keep it in a password manager: without it nobody can read the backups, wizmoni included.

Then **Add policy**: the NATS resource, *NATS stream backup*, this target, every 1440 minutes, keep the newest 7 and 7 daily, 4 weekly, 6 monthly, and optionally **also copy to** a bucket. **Run now** and open the run: each destination shows its location and whether it was verified.

What lands on the server:

```text
/srv/backups/wizmoni/payments/nats-prod/2026-12-02T01-00-00Z/
  manifest.json
  SHA256SUMS
  RESTORE.txt
  orders/backup.json.enc
  orders/stream.tar.s2.enc
```

## Restoring

Everything needed is in the folder; `RESTORE.txt` has it with the folder's own names:

```bash
sha256sum -c SHA256SUMS                       # on macOS: shasum -a 256 -c SHA256SUMS
export WIZMONI_BACKUP_KEY='<passphrase>'
find . -name '*.enc' -exec sh -c 'for f; do openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in "$f" -out "${f%.enc}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done' _ {} +
NATS_URL=nats://nats.example.com:4222 nats stream restore ./orders
```

A stream that still exists must be deleted or renamed first; `nats stream restore` does not overwrite one. The other strategies follow the same shape — check, decrypt, then the command from the table above — and `RESTORE.txt` spells it out. A ClickHouse export restores table by table:

```bash
clickhouse-client --multiquery < schema.sql
gunzip -c events.logs.native.gz | clickhouse-client --query 'INSERT INTO events.logs FORMAT Native'
```

Practise a restore into a test server now and then: a backup nobody has restored is a hope.

## Schedule, retention and alerts

A policy runs every N minutes (daily by default); the scheduler checks every 30 seconds. After a successful run, retention removes what the rule no longer keeps from every place it was delivered to. **Run now** starts a run immediately; a flow can run a policy too. Success and failure are notified: a failure is critical, an overdue policy a warning. Insights adds two findings: **Data without a backup** for a data store whose data no enabled policy saves, and **Backups keep failing** while the latest runs of a policy all failed. Snapshots by the cloud follow the same rule, and wizmoni deletes only the ones it made. Compute Engine disk snapshots and ClickHouse native backups are not pruned by wizmoni; their own tools keep or delete them.

The run list shows the newest runs first, 30 at a time; **Show more** brings older ones, and the policy picker above it narrows the list to one policy.

<!-- foot -->
← Previous: [Flows and autoscaling](08-flows.md) · [Documentation](README.md) · Next: [Notifications and channels](10-notifications.md) →
<!-- /foot -->
