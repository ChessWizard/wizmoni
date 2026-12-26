'use client';

import type { ReactNode } from 'react';
import type { TlsConfig, ZitadelConfig } from '@/core/resources/kinds';
import { ZITADEL_HOSTINGS } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';
import { Advanced, SecretInput, TlsFields } from './access-fields';

function tlsSet(tls: TlsConfig): boolean {
  return Boolean(tls.ca || tls.cert || tls.serverName || tls.insecure);
}

export function ZitadelFields({
  value,
  onChange,
  secret,
  stored,
  onSecret,
  host,
}: {
  value: ZitadelConfig;
  onChange: (patch: Partial<ZitadelConfig>) => void;
  secret: (field: string) => string;
  stored: Set<string>;
  onSecret: (field: string, value: string) => void;
  host: ReactNode;
}) {
  const t = useTranslator();
  const own = value.hosting === 'self_hosted';
  return (
    <>
      <div className="form-grid">
        <div className="field full">
          <span className="label">{t('zitadel.field.hosting')}</span>
          <Segmented value={value.hosting} onChange={(hosting) => onChange({ hosting })} options={ZITADEL_HOSTINGS.map((hosting) => ({ value: hosting, label: t(`zitadel.hosting.${hosting}`) }))} />
          <span className="hint">{t(`zitadel.hostingHint.${value.hosting}`)}</span>
        </div>
        <div className="field full">
          <label htmlFor="zt-url">{t('zitadel.field.url')}</label>
          <input id="zt-url" className="input mono" value={value.url} onChange={(event) => onChange({ url: event.target.value })} placeholder={own ? 'https://auth.example.com' : 'https://example-abc123.eu1.zitadel.cloud'} required />
          <span className="hint">{t('zitadel.field.urlHint')}</span>
        </div>
        <SecretInput id="zt-token" label={t('zitadel.field.token')} value={secret('token')} stored={stored.has('token')} onChange={(next) => onSecret('token', next)} hint={t('zitadel.field.tokenHint')} />
        <div className="field">
          <label htmlFor="zt-timeout">{t('endpoint.field.timeout')}</label>
          <input id="zt-timeout" className="input" type="number" min={500} max={60_000} value={value.timeoutMs} onChange={(event) => onChange({ timeoutMs: Number(event.target.value) || 10_000 })} />
        </div>
      </div>
      <details className="env-details">
        <summary>{t('zitadel.how.title')}</summary>
        <ol className="steps op-numbered">
          <li>{t('zitadel.how.account')}</li>
          <li>{t('zitadel.how.role')}</li>
          <li>{t('zitadel.how.token')}</li>
          <li>{t('zitadel.how.paste')}</li>
        </ol>
      </details>
      {own ? (
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="zt-internal">{t('zitadel.field.internalUrl')}</label>
            <input id="zt-internal" className="input mono" value={value.internalUrl} onChange={(event) => onChange({ internalUrl: event.target.value })} placeholder="http://zitadel:8080" />
            <span className="hint">{t('zitadel.field.internalUrlHint')}</span>
          </div>
          <div className="field full">
            <label className="check">
              <input type="checkbox" checked={value.metrics} onChange={(event) => onChange({ metrics: event.target.checked })} />
              {t('zitadel.field.metrics')}
            </label>
            <span className="hint">{t('zitadel.field.metricsHint')}</span>
          </div>
          {host}
        </div>
      ) : null}
      <Advanced title={t('access.tlsSection')} open={tlsSet(value.tls)}>
        <TlsFields prefix="ztt" value={value.tls} onChange={(tls) => onChange({ tls })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(next) => onSecret('key', next)} />
      </Advanced>
    </>
  );
}
