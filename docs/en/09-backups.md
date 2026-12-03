<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/09-backups.md)
<!-- /nav -->

# Backups

A backup policy says what to back up, where, how often and how long to keep it. Every backup is checked where it lands, can be encrypted before it leaves the server, and opens without wizmoni.

## Strategies

| Strategy | What it does | Restore |
|---|---|---|
| NATS stream backup | Runs `nats stream backup` for each chosen stream (all when none is chosen), optionally with consumer configuration. Each stream becomes a folder with `backup.json` and `stream.tar.s2`. | `nats stream restore <folder>`, written into the backup's `RESTORE.txt` |
| Compute Engine disk snapshot | Snapshots the disks of the VM that holds JetStream data through the Compute API. Crash-consistent. | Create a disk from the snapshot and attach it |

Stream backups need the `nats` CLI on the wizmoni server (it is in the container image) and the NATS resource's client URL. Credentials, NKeys, `.creds` files and TLS material go to the CLI through its environment and private temporary files, never on the command line.

## The practices it follows

| Practice | How |
|---|---|
| A backup is never half there | A set is written under a `.partial` name and renamed once every file arrived; in a bucket the manifest is uploaded last. A set without its manifest is not a backup. |
| It describes itself | Every set holds `manifest.json` (what, when, sizes, SHA-256 of what is stored and of what it decrypts to), `SHA256SUMS` and `RESTORE.txt` with the exact commands. |
| It is checked where it lands | After delivery every file's size is compared on the target, and for a local folder its checksum too. A run whose copy cannot be confirmed fails, and the incomplete copies are removed. **Verify now** checks an old run again. |
| It is encrypted before it leaves | Per target: AES-256-CBC with PBKDF2-SHA256 (200,000 iterations) in OpenSSL's own format, so `openssl` and the passphrase open it, wizmoni not needed. |
| 3-2-1 | A policy delivers to its target and **also copies to** further targets: a second medium, a different site. |
| Retention that keeps history | The newest N, plus the newest of each of the last days, weeks and months (grandfather-father-son). Failed runs are kept for their logs. |
| Silence is noticed | When nothing has succeeded for two intervals and ten minutes, a critical *backup overdue* notification goes out, once until the next success. |

## Targets

- **Local folder** — a path on the wizmoni server; relative paths are under `WIZMONI_HOME`. Mount a different disk or a network share here, not the disk the data is on.
- **Google Cloud Storage** — a bucket and prefix, with a project credential that can create, list and delete objects. Turn on object versioning or a retention lock on the bucket for protection against deletion.
- **SFTP server** — any server that speaks SFTP over SSH: a NAS, a backup host, a storage box. Key authentication only, with the server's host key pinned.

Each run writes `<project>/<resource>/<timestamp>/` under the target. Disk snapshots need no target; they stay in Compute Engine in the chosen storage location.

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
for f in $(find . -name '*.enc'); do openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in "$f" -out "${f%.enc}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done
NATS_URL=nats://nats.example.com:4222 nats stream restore ./orders
```

A stream that still exists must be deleted or renamed first; `nats stream restore` does not overwrite one. Practise a restore into a test server now and then: a backup nobody has restored is a hope.

## Schedule, retention and alerts

A policy runs every N minutes (daily by default); the scheduler checks every 30 seconds. After a successful run, retention removes what the rule no longer keeps from every place it was delivered to. **Run now** starts a run immediately; a flow can run a policy too. Success and failure are notified; a failure and an overdue policy are critical.

<!-- foot -->
← Previous: [Flows and autoscaling](08-flows.md) · [Documentation](README.md) · Next: [Notifications and Slack](10-notifications.md) →
<!-- /foot -->
