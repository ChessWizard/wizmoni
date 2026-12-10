'use client';

import { useRouter } from 'next/navigation';
import type { CertificateCheck } from '@/core/certs/types';
import type { ManagedCertificate } from '@/services/certs/cert-manager';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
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

function tone(check: CertificateCheck): 'ok' | 'warn' | 'crit' {
  if (!check.ok || check.daysLeft === null) return 'crit';
  if (check.daysLeft < 7) return 'crit';
  if (check.daysLeft < 21) return 'warn';
  return 'ok';
}

function CertificateCard({ check }: { check: CertificateCheck }) {
  const t = useTranslator();
  const format = useFormat();
  const level = tone(check);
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
          <Chip tone="crit">{t('certs.failed')}</Chip>
        )}
      </header>
      <div className="panel-body stack">
        {check.error ? <Notice tone="crit">{check.error}</Notice> : null}
        {check.authorized === false ? <Notice tone="warn">{t('certs.notTrusted', { reason: check.authorizationError ?? '—' })}</Notice> : null}
        {check.managedBy === 'google' ? <Notice tone="ok">{t('certs.googleManaged')}</Notice> : null}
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
            <dd className="mono xs">{check.keyType ? `${check.keyType}${check.keyBits ? ` ${check.keyBits}` : ''}` : '—'}</dd>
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
  groups,
  managed,
  managedOwner,
  hostType,
  canOperate,
}: {
  resource: { id: string; name: string };
  groups: CertificateGroup[];
  managed: { certificates: ManagedCertificate[]; error: string | null } | null;
  managedOwner: string;
  hostType: string;
  canOperate: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const all = groups.flatMap((group) => group.checks);
  const soonest = all.filter((check) => check.ok && check.daysLeft !== null).sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))[0];
  const failing = all.filter((check) => !check.ok).length;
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
        eyebrow={t('certs.eyebrow')}
        title={resource.name}
        lede={t('certs.lede')}
        actions={
          canOperate ? (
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
        <div className={`panel tile ${soonest ? tone(soonest) : ''}`}>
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
          <span className="tile-sub">{t('certs.kpi.checkedAt', { at: groups[0]?.checkedAt ? format.ago(groups[0].checkedAt) : '—' })}</span>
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
                <CertificateCard key={`${check.address}-${check.role}`} check={check} />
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
                      {canOperate ? <th /> : null}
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
                        {canOperate ? (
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
          {!google && !managed?.certificates.length ? <p className="muted small">{t(`certs.renew.manual.${hostType === 'gce' || hostType === 'docker' || hostType === 'kubernetes' ? hostType : 'other'}` as MessageKey)}</p> : null}
        </div>
      </Panel>
    </div>
  );
}
