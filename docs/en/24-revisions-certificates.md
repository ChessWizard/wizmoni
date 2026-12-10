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
| Docker, Compute Engine | — | — |

Every change is an outward action, so it goes through a confirmation that names what changes, with **Check (dry run)** first: Cloud Run validates the new split without applying it, Kubernetes runs the change as a server-side dry run. A split must use whole percentages that add up to 100, each revision once. A change made is written to the audit log with the split it replaced, and notified to channels that follow **Changes made in wizmoni**.

### Cloud Run revisions in detail

- **Details** on a revision shows its settings: image, command, CPU and memory, instances, requests per instance, timeout, ports, service account, VPC, labels and the names of its environment variables. A value set directly on the revision never leaves the server; a Secret Manager reference shows the secret and its version. **Compare with current** lists what changed from that revision to the running template; a changed variable shows as changed, without its value.
- **New revision** starts from the running template or from any earlier revision (**Deploy from this revision** fills that in) and changes only the fields filled in: image, CPU, memory, requests per instance, timeout, minimum and maximum instances, environment variables (set or remove), a name suffix and a tag. **Restart** deploys the same settings again. The traffic either stays where it is, with the new revision starting at 0% (the default), or moves entirely to the new revision once it is ready. **Check** sends the whole update to Cloud Run with `validateOnly`, which changes nothing, and lists the changes and the split that would follow; **Deploy** opens only after that and checks once more before applying. Every update carries the service's `etag`, so a deploy made elsewhere in the meantime makes it fail instead of being overwritten.
- **Tags** give a revision its own URL without a share of the traffic; a tag already on another revision moves. **Delete** removes a revision that serves no traffic, has no tag and is not the newest one; it can't be undone.
- Deploying needs `roles/run.developer` on the service and `iam.serviceAccounts.actAs` on the service's runtime service account; reading needs `roles/run.viewer`. A service deployed by CI keeps being deployed by CI: the next CI run replaces what was changed here.
- Each deploy, tag and delete is written to the audit log (with the fields that changed, never variable values) and notified as **Revision change**.

## Certificates

About once an hour wizmoni opens a TLS handshake to each TLS address of a resource — a NATS client or monitoring port, `rediss://`, an `https` ClickHouse or health-check address, an endpoint — reads the certificate the server presents and closes. Nothing is sent after the handshake. The **Certificates** tab shows each certificate's subject, names, issuer, expiry, whether it verifies against the trust configured for the resource, the protocol and the cipher.

On Kubernetes it also lists the namespace's cert-manager certificates: what they cover, whether they are ready, when they expire and when cert-manager will renew them. **Renew now** does what `cmctl renew` does — the certificate gets an `Issuing` condition and cert-manager issues a new one — after a dry run, with a confirmation, an audit entry and a change notification.

Findings watch all of it: a certificate that expires within 21 days (critical within 7), one that does not verify, a handshake that fails, and a weak protocol or key. Elsewhere renewal stays with whoever issues the certificate; wizmoni shows when it is due.

<!-- foot -->
← Previous: [Logs Explorer](23-logs.md) · [Documentation](README.md) · Next: [Watching PostgreSQL](25-postgres.md) →
<!-- /foot -->
