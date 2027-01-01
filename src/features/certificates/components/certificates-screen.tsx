'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { RenewalState } from '@/core/certs/renewal';
import type { CertificateCheck, ExpirySteps } from '@/core/certs/types';
import { effectiveSteps, expiryLevel } from '@/core/certs/types';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ManagedCertificate } from '@/services/certs/cert-manager';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { checkCertificatesAction, renewCertificateAction } from '../actions';

/**
 * The certificates a resource's TLS addresses present: who they are for, who issued them,
 * when they expire, the chain and whether they verify; and how they are renewed — by Google
 * on its own, by cert-manager on request, or by hand with the steps for the host.
 */
export interface CertificateGroup {
  member: string | null;
  checkedAt: number | null;
  checks: CertificateCheck[];
}

export interface RenewalView {
  state: RenewalState;
  message: string | null;
  requestedAt: number;
  by: string;
}

function tone(check: CertificateCheck, steps: ExpirySteps): 'ok' | 'warn' | 'crit' | 'info' {
  if (check.status === 'unreachable' || !check.ok) return 'info';
  if (check.status === 'problem') return 'crit';
  if (check.daysLeft === null) return 'ok';
  const level = expiryLevel(check.daysLeft, effectiveSteps(steps, check.alert) ?? steps);
  return level === 'CRIT' ? 'crit' : level === 'WARN' ? 'warn' : 'ok';
}

const RENEWAL_TONE: Record<RenewalState, 'ok' | 'warn' | 'crit' | 'info'> = { requested: 'info', issuing: 'info', renewed: 'ok', failed: 'crit', stalled: 'warn' };

function renewalHost(hostType: string): 'gce' | 'docker' | 'kubernetes' | 'aws' | 'azure' | 'other' {
  if (hostType === 'gce' || hostType === 'aws_ec2' || hostType === 'azure_vm') return 'gce';
  if (hostType === 'docker' || hostType === 'kubernetes') return hostType;
  return hostType.startsWith('aws_') ? 'aws' : hostType.startsWith('azure_') ? 'azure' : 'other';
}

function CheckFacts({ check }: { check: CertificateCheck }) {
  const t = useTranslator();
  return (
    <>
      <dt>{t('certs.identity')}</dt>
      <dd className="mono xs">
        {check.identity ?? '—'} · {check.sni ? t('certs.sni', { name: check.sni }) : t('certs.noSni')}
      </dd>
      <dt>{t('certs.trustLabel')}</dt>
      <dd className="xs">
        {check.verify ? t(`certs.trust.${check.trust ?? 'system'}` as MessageKey) : t('certs.trust.off')}
        {check.attempts > 1 ? ` · ${t('certs.attempts', { count: check.attempts })}` : ''}
      </dd>
    </>
  );
}

export function ProblemList({ check }: { check: CertificateCheck }) {
  const t = useTranslator();
  if (check.status === 'unreachable') {
    return (
      <Notice tone="info">
        <strong>{t(`certs.failure.${check.failure?.stage ?? 'tls'}` as MessageKey)}</strong> {check.error ?? ''}
        {check.failure?.code ? <span className="mono xs"> ({check.failure.code})</span> : null}
        <div className="xs faint">{t('certs.failure.note')}</div>
      </Notice>
    );
  }
  return (
    <>
      {(check.problems ?? []).map((problem) => (
        <Notice key={problem.code} tone={problem.code === 'weak-key' || problem.code === 'weak-signature' || problem.code === 'old-protocol' ? 'warn' : 'crit'}>
          <strong>{t(`certs.problem.${problem.code}` as MessageKey)}</strong> <span className="mono xs">{problem.detail}</span>
          {problem.code !== 'expired' && check.status === 'problem' && !check.confirmed ? <div className="xs faint">{t('certs.unconfirmed')}</div> : null}
        </Notice>
      ))}
      {check.recovered ? <div className="xs faint">{t('certs.recovered', { reason: check.recovered })}</div> : null}
      {check.status === 'valid' && check.error ? <Notice tone="warn">{check.error}</Notice> : null}
    </>
  );
}

function CertificateCard({ check, steps, slug }: { check: CertificateCheck; steps: ExpirySteps; slug: string }) {
  const t = useTranslator();
  const format = useFormat();
  const level = tone(check, steps);
  return (
    <section className={`panel cert-card ${level}`}>
      <header className="panel-head">
        <h3>
          <Icon name="lock" size={16} />
          <span className="mono">{check.address}</span>
          <Chip>{t(`certs.role.${check.role}` as MessageKey)}</Chip>
        </h3>
        {check.ok && check.daysLeft !== null ? (
          <Chip tone={level}>{check.daysLeft < 0 ? t('certs.expired') : t('certs.daysLeft', { days: Math.floor(check.daysLeft) })}</Chip>
        ) : (
          <Chip tone="info">{t('certs.failed')}</Chip>
        )}
      </header>
      <div className="panel-body stack">
        <ProblemList check={check} />
        {check.managedBy === 'google' ? <Notice tone="ok">{t('certs.googleManaged')}</Notice> : null}
        {check.alert && check.alert.mode !== 'default' ? (
          <div className="xs faint">
            {t(check.alert.mode === 'off' ? 'certs.alert.offNote' : 'certs.alert.customNote')} <Link href={`/p/${slug}/security?tab=certificates`}>{t('certs.alert.edit')}</Link>
          </div>
        ) : null}
        {check.subject ? (
          <dl className="kv">
            <dt>{t('certs.subject')}</dt>
            <dd className="mono xs">{check.subject}</dd>
            <dt>{t('certs.altNames')}</dt>
            <dd className="mono xs">{check.altNames.length ? check.altNames.join(', ') : '—'}</dd>
            <dt>{t('certs.issuer')}</dt>
            <dd className="mono xs">
              {check.issuer}
              {check.selfSigned ? <Chip tone="warn">{t('certs.selfSigned')}</Chip> : null}
            </dd>
            <dt>{t('certs.valid')}</dt>
            <dd>{t('certs.validRange', { from: check.validFrom ? format.dateTime(check.validFrom) : '—', to: check.validTo ? format.dateTime(check.validTo) : '—' })}</dd>
            <dt>{t('certs.protocol')}</dt>
            <dd className="mono xs">{[check.protocol, check.cipher].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>{t('certs.key')}</dt>
            <dd className="mono xs">
              {check.keyType ? `${check.keyType}${check.keyBits ? ` ${check.keyBits}` : ''}` : '—'}
              {check.signatureAlgorithm ? ` · ${check.signatureAlgorithm}` : ''}
            </dd>
            <CheckFacts check={check} />
            {check.ocsp ? (
              <>
                <dt>OCSP</dt>
                <dd className="xs">{t(`certs.ocsp.${check.ocsp}` as MessageKey)}</dd>
              </>
            ) : null}
            <dt>{t('certs.serial')}</dt>
            <dd className="mono xs">{check.serial ?? '—'}</dd>
            <dt>SHA-256</dt>
            <dd className="mono xs">{check.fingerprint256 ?? '—'}</dd>
            <dt>{t('certs.checked')}</dt>
            <dd>{format.ago(check.checkedAt)}</dd>
          </dl>
        ) : null}
        {check.chain.length ? (
          <div className="stack">
            <span className="eyebrow">{t('certs.chain')}</span>
            <ol className="cert-chain">
              {check.chain.map((link, index) => (
                <li key={`${link.subject}-${index}`}>
                  <span className="mono xs">{link.subject}</span>
                  <span className="faint xs">
                    {t('certs.chainIssuer', { issuer: link.issuer })}
                    {link.validTo ? ` · ${format.dateTime(link.validTo)}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function CertificatesScreen({
  resource,
  slug,
  groups,
  managed,
  managedOwner,
  renewals,
  steps,
  hostType,
}: {
  resource: { id: string; name: string };
  slug: string;
  groups: CertificateGroup[];
  managed: { certificates: ManagedCertificate[]; error: string | null } | null;
  managedOwner: string;
  renewals: Record<string, RenewalView>;
  steps: ExpirySteps;
  hostType: string;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const all = groups.flatMap((group) => group.checks);
  const soonest = all.filter((check) => check.ok && check.daysLeft !== null).sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))[0];
  const failing = all.filter((check) => check.status === 'problem' && check.confirmed).length;
  const unreachable = all.filter((check) => check.status === 'unreachable').length;
  const google = all.length > 0 && all.every((check) => check.managedBy === 'google');
  const renew = async (name: string) => {
    for (const dryRun of [true, false]) {
      const result = await renewCertificateAction(managedOwner, name, dryRun);
      if ('error' in result) throw new Error(/^certs\./.test(result.error) ? t(result.error as MessageKey) : result.error);
    }
    router.refresh();
  };
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />}
        title={resource.name}
        lede={t('certs.lede')}
        actions={
          allowed('resources.certificates.renew') ? (
            <ActionButton
              icon="refresh"
              action={async () => {
                await checkCertificatesAction(resource.id);
                router.refresh();
              }}
            >
              {t('certs.checkNow')}
            </ActionButton>
          ) : null
        }
      />
      <div className="grid cols-3">
        <div className={`panel tile ${soonest ? tone(soonest, steps) : ''}`}>
          <span className="tile-label">
            <Icon name="clock" size={14} />
            {t('certs.kpi.soonest')}
          </span>
          <span className="tile-value">{soonest?.daysLeft !== undefined && soonest.daysLeft !== null ? Math.floor(soonest.daysLeft) : '—'}<small>{t('certs.kpi.days')}</small></span>
          <span className="tile-sub mono xs">{soonest?.address ?? t('certs.kpi.none')}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="lock" size={14} />
            {t('certs.kpi.addresses')}
          </span>
          <span className="tile-value">{all.length}</span>
          <span className="tile-sub">
            {t('certs.kpi.checkedAt', { at: groups[0]?.checkedAt ? format.ago(groups[0].checkedAt) : '—' })}
            {unreachable ? ` · ${t('certs.kpi.unreachable', { count: unreachable })}` : ''}
          </span>
        </div>
        <div className={`panel tile ${failing ? 'crit' : ''}`}>
          <span className="tile-label">
            <Icon name="alert" size={14} />
            {t('certs.kpi.failing')}
          </span>
          <span className="tile-value">{failing}</span>
          <span className="tile-sub">{t('certs.kpi.failingSub')}</span>
        </div>
      </div>
      {groups.map((group) => (
        <div key={group.member ?? 'self'} className="stack">
          {group.member ? <span className="eyebrow">{group.member}</span> : null}
          {group.checks.length ? (
            <div className="grid cols-2 align-start">
              {group.checks.map((check) => (
                <CertificateCard key={`${check.address}-${check.role}`} check={check} steps={steps} slug={slug} />
              ))}
            </div>
          ) : (
            <div className="panel">
              <Empty title={t('certs.pending.title')} body={t('certs.pending.body')} />
            </div>
          )}
        </div>
      ))}
      <Panel title={t('certs.renew.title')} icon="refresh">
        <div className="stack">
          {google ? <Notice tone="ok">{t('certs.renew.google')}</Notice> : null}
          {managed ? (
            managed.error ? (
              <Notice tone="warn">{/^certs\./.test(managed.error) ? t(managed.error as MessageKey) : managed.error}</Notice>
            ) : managed.certificates.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('certs.manager.name')}</th>
                      <th>{t('certs.manager.names')}</th>
                      <th>{t('certs.manager.issuer')}</th>
                      <th>{t('certs.manager.ready')}</th>
                      <th>{t('certs.manager.notAfter')}</th>
                      <th>{t('certs.manager.renewal')}</th>
                      <th>{t('certs.renewal.status')}</th>
                      {allowed('resources.certificates.renew') ? <th /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {managed.certificates.map((certificate) => (
                      <tr key={certificate.name}>
                        <td className="mono xs">{certificate.name}</td>
                        <td className="mono xs">{certificate.dnsNames.join(', ') || '—'}</td>
                        <td className="mono xs">{certificate.issuer}</td>
                        <td>{certificate.issuing ? <Chip tone="info">{t('certs.manager.issuing')}</Chip> : certificate.ready === null ? '—' : certificate.ready ? <Chip tone="ok">{t('certs.manager.isReady')}</Chip> : <Chip tone="crit">{t('certs.manager.notReady')}</Chip>}</td>
                        <td className="xs">{certificate.notAfter ? format.dateTime(certificate.notAfter) : '—'}</td>
                        <td className="xs">{certificate.renewalTime ? format.dateTime(certificate.renewalTime) : '—'}</td>
                        <td className="xs">
                          {renewals[certificate.name] ? (
                            <>
                              <Chip tone={RENEWAL_TONE[renewals[certificate.name].state]}>{t(`certs.renewal.${renewals[certificate.name].state}` as MessageKey)}</Chip>
                              <div className="faint">{t('certs.renewal.requestedBy', { by: renewals[certificate.name].by || '—', at: format.ago(renewals[certificate.name].requestedAt) })}</div>
                              {renewals[certificate.name].message ? <div className="faint">{renewals[certificate.name].message}</div> : null}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        {allowed('resources.certificates.renew') ? (
                          <td>
                            <ConfirmButton small icon="refresh" disabled={certificate.issuing} label={t('certs.manager.renew')} title={t('certs.manager.renew')} body={t('certs.manager.renewBody', { name: certificate.name })} confirmLabel={t('certs.manager.renew')} onConfirm={() => renew(certificate.name)} />
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Notice>{t('certs.manager.none')}</Notice>
            )
          ) : null}
          {!google && !managed?.certificates.length ? <p className="muted small">{t(`certs.renew.manual.${renewalHost(hostType)}`)}</p> : null}
        </div>
      </Panel>
    </div>
  );
}
