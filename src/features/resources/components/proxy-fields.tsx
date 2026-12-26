'use client';

import type { ReactNode } from 'react';
import { DEFAULT_STATUS } from '@/core/proxies/status';
import type { ProxyConfig, TlsConfig } from '@/core/resources/kinds';
import { PROXY_ENGINES } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { Advanced, HttpAuthFields, TlsFields } from './access-fields';

function tlsSet(tls: TlsConfig): boolean {
  return Boolean(tls.ca || tls.cert || tls.serverName || tls.insecure);
}

export function ProxyFields({
  value,
  onChange,
  secret,
  stored,
  onSecret,
  host,
}: {
  value: ProxyConfig;
  onChange: (patch: Partial<ProxyConfig>) => void;
  secret: (field: string) => string;
  stored: Set<string>;
  onSecret: (field: string, value: string) => void;
  host: ReactNode;
}) {
  const t = useTranslator();
  const sites = value.sites.length ? value.sites : [{ url: '', expectStatus: '200-399' }];
  const setSite = (index: number, patch: Partial<ProxyConfig['sites'][number]>) => onChange({ sites: sites.map((site, at) => (at === index ? { ...site, ...patch } : site)) });
  const preset = DEFAULT_STATUS[value.engine];
  return (
    <>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="px-engine">{t('proxy.field.engine')}</label>
          <SelectBox id="px-engine" className="select" value={value.engine} onChange={(event) => onChange({ engine: event.target.value as ProxyConfig['engine'] })}>
            {PROXY_ENGINES.map((engine) => (
              <option key={engine} value={engine}>
                {t(`proxy.engine.${engine}`)}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="px-timeout">{t('endpoint.field.timeout')}</label>
          <input id="px-timeout" className="input" type="number" min={100} max={60_000} value={value.timeoutMs} onChange={(event) => onChange({ timeoutMs: Number(event.target.value) || 5_000 })} />
        </div>
        <div className="field full">
          <label htmlFor="px-status">{t('proxy.field.status')}</label>
          <input id="px-status" className="input mono" value={value.statusUrl} onChange={(event) => onChange({ statusUrl: event.target.value })} placeholder={preset ? `http://10.0.0.5:${preset.port}${preset.path}` : 'http://10.0.0.5/status'} />
          <span className="hint">{t(`proxy.statusHint.${value.engine}`)}</span>
        </div>
      </div>
      <fieldset className="fieldset">
        <legend className="label">{t('proxy.field.sites')}</legend>
        <span className="hint">{t('proxy.field.sitesHint')}</span>
        <ul className="site-rows">
          {sites.map((site, index) => (
            <li key={index}>
              <input className="input mono" aria-label={t('proxy.field.siteUrl')} value={site.url} onChange={(event) => setSite(index, { url: event.target.value })} placeholder="https://www.example.com" />
              <input className="input mono" aria-label={t('endpoint.field.expect')} title={t('endpoint.field.expect')} value={site.expectStatus} onChange={(event) => setSite(index, { expectStatus: event.target.value })} />
              <button type="button" className="btn btn-icon" aria-label={t('common.remove')} disabled={sites.length === 1 && !site.url} onClick={() => onChange({ sites: sites.filter((_site, at) => at !== index) })}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <div>
          <button type="button" className="btn btn-sm" disabled={sites.length >= 30} onClick={() => onChange({ sites: [...sites, { url: '', expectStatus: '200-399' }] })}>
            <Icon name="plus" size={14} />
            {t('proxy.field.addSite')}
          </button>
        </div>
      </fieldset>
      <div className="form-grid">
        {host}
        <div className="field full">
          <label className="check">
            <input type="checkbox" checked={value.accessLog} onChange={(event) => onChange({ accessLog: event.target.checked })} />
            {t('proxy.field.accessLog')}
          </label>
          <span className="hint">{t('proxy.field.accessLogHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="px-latency">{t('api.field.latency')}</label>
          <input id="px-latency" className="input" type="number" min={1} max={600_000} value={value.latencyMs} onChange={(event) => onChange({ latencyMs: Number(event.target.value) || 2_000 })} />
          <span className="hint">{t('proxy.field.latencyHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="px-errors">{t('api.field.errorPct')}</label>
          <input id="px-errors" className="input" type="number" min={0.01} max={100} step="any" value={value.errorPct} onChange={(event) => onChange({ errorPct: Number(event.target.value) || 1 })} />
          <span className="hint">{t('proxy.field.errorPctHint')}</span>
        </div>
      </div>
      <Advanced title={t('proxy.field.statusAccess')} open={value.statusAuth.mode !== 'none' || tlsSet(value.statusTls)}>
        <HttpAuthFields prefix="pxa" value={value.statusAuth} onChange={(statusAuth) => onChange({ statusAuth })} secret={{ password: secret('password'), token: secret('token'), header: secret('header') }} stored={{ password: stored.has('password'), token: stored.has('token'), header: stored.has('header') }} onSecret={(field, next) => onSecret(field, next)} />
        <TlsFields prefix="pxt" value={value.statusTls} onChange={(statusTls) => onChange({ statusTls })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(next) => onSecret('key', next)} />
      </Advanced>
    </>
  );
}
