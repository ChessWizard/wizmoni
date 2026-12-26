'use client';

import type { ReactNode } from 'react';
import type { ApiConfig, TlsConfig } from '@/core/resources/kinds';
import { API_PLATFORMS } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import { Advanced, HttpAuthFields, TlsFields } from './access-fields';
import type { PlatformValue } from './platform-fields';
import { PlatformFields } from './platform-fields';

function tlsSet(tls: TlsConfig): boolean {
  return Boolean(tls.ca || tls.cert || tls.serverName || tls.insecure);
}

export function HttpServiceFields({
  value,
  onChange,
  secret,
  stored,
  onSecret,
  credential,
  connected,
  headersText,
  onHeadersText,
}: {
  value: ApiConfig;
  onChange: (patch: Partial<ApiConfig>) => void;
  secret: (field: string) => string;
  stored: Set<string>;
  onSecret: (field: string, value: string) => void;
  credential: (platform: string) => ReactNode;
  connected: (platform: string) => boolean;
  headersText: string;
  onHeadersText: (value: string) => void;
}) {
  const t = useTranslator();
  const patchHealth = (patch: Partial<ApiConfig['health']>) => onChange({ health: { ...value.health, ...patch } });
  return (
    <>
      <div className="form-grid">
        <PlatformFields
          value={value}
          platforms={API_PLATFORMS}
          hintPrefix="api.platformHint"
          nameLabel="api.field.serviceName"
          onChange={(patch: Partial<PlatformValue>) => onChange(patch as Partial<ApiConfig>)}
          secret={secret}
          stored={stored}
          onSecret={onSecret}
          credential={credential(value.platform)}
          connected={connected(value.platform)}
        />
        <div className="field">
          <label htmlFor="a-latency">{t('api.field.latency')}</label>
          <input id="a-latency" className="input" type="number" min={1} max={600_000} value={value.latencyMs} onChange={(event) => onChange({ latencyMs: Number(event.target.value) || 1 })} />
          <span className="hint">{t('api.field.latencyHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="a-errors">{t('api.field.errorPct')}</label>
          <input id="a-errors" className="input" type="number" min={0.01} max={100} step="any" value={value.errorPct} onChange={(event) => onChange({ errorPct: Number(event.target.value) || 1 })} />
          <span className="hint">{t('api.field.errorPctHint')}</span>
        </div>
        {value.platform !== 'cloud_run_service' ? (
          <div className="field">
            <label htmlFor="a-concurrency">{t('api.field.concurrency')}</label>
            <input
              id="a-concurrency"
              className="input"
              type="number"
              min={1}
              value={value.concurrency ?? ''}
              onChange={(event) => onChange({ concurrency: event.target.value ? Number(event.target.value) : undefined })}
            />
            <span className="hint">{t('api.field.concurrencyHint')}</span>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="a-rate">{t('api.field.perInstanceRate')}</label>
          <input
            id="a-rate"
            className="input"
            type="number"
            min={0}
            step="any"
            value={value.perInstanceRate ?? ''}
            onChange={(event) => onChange({ perInstanceRate: Number(event.target.value) > 0 ? Number(event.target.value) : undefined })}
          />
          <span className="hint">{t('api.field.perInstanceRateHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="a-conn">{t('worker.field.connectionName')}</label>
          <input id="a-conn" className="input mono" value={value.natsConnectionName} onChange={(event) => onChange({ natsConnectionName: event.target.value })} />
          <span className="hint">{t('api.field.connectionNameHint')}</span>
        </div>
      </div>
      <div className="form-grid">
        <div className="field full">
          <span className="label">{t('api.health.section')}</span>
          <span className="hint">{t('api.health.sectionHint')}</span>
        </div>
        <div className="field full">
          <label htmlFor="a-health">{t('api.field.healthTarget')}</label>
          <input id="a-health" className="input mono" value={value.health.target} onChange={(event) => patchHealth({ target: event.target.value })} />
          <span className="hint">{t('api.field.healthTargetHint')}</span>
        </div>
        {value.health.target ? (
          <>
            <div className="field">
              <label htmlFor="a-hmethod">{t('endpoint.field.method')}</label>
              <SelectBox id="a-hmethod" className="select" value={value.health.method} onChange={(event) => patchHealth({ method: event.target.value as ApiConfig['health']['method'] })}>
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="a-hexpect">{t('endpoint.field.expect')}</label>
              <input id="a-hexpect" className="input mono" value={value.health.expectStatus} onChange={(event) => patchHealth({ expectStatus: event.target.value })} />
              <span className="hint">{t('endpoint.field.expectHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="a-hbody">{t('endpoint.field.bodyContains')}</label>
              <input id="a-hbody" className="input mono" value={value.health.bodyContains} onChange={(event) => patchHealth({ bodyContains: event.target.value })} placeholder='"status":"ok"' />
            </div>
            <div className="field">
              <label htmlFor="a-htimeout">{t('endpoint.field.timeout')}</label>
              <input id="a-htimeout" className="input" type="number" min={100} max={60_000} value={value.health.timeoutMs} onChange={(event) => patchHealth({ timeoutMs: Number(event.target.value) })} />
            </div>
          </>
        ) : null}
      </div>
      {value.health.target ? (
        <Advanced title={t('access.requestSection')} open={value.health.auth.mode !== 'none' || tlsSet(value.health.tls) || Boolean(headersText)}>
          <div className="field full">
            <label htmlFor="a-hheaders">{t('endpoint.field.headers')}</label>
            <textarea id="a-hheaders" className="textarea" value={headersText} onChange={(event) => onHeadersText(event.target.value)} placeholder="Accept: application/json" spellCheck={false} />
            <span className="hint">{t('endpoint.field.headersHint')}</span>
          </div>
          <HttpAuthFields
            prefix="ha"
            value={value.health.auth}
            onChange={(value) => patchHealth({ auth: value })}
            secret={{ password: secret('healthPassword'), token: secret('healthToken'), header: secret('healthHeader') }}
            stored={{ password: stored.has('healthPassword'), token: stored.has('healthToken'), header: stored.has('healthHeader') }}
            onSecret={(field, value) => onSecret(field === 'password' ? 'healthPassword' : field === 'token' ? 'healthToken' : 'healthHeader', value)}
          />
          <TlsFields prefix="ht" value={value.health.tls} onChange={(value) => patchHealth({ tls: value })} keyValue={secret('healthKey')} keyStored={stored.has('healthKey')} onKey={(value) => onSecret('healthKey', value)} />
        </Advanced>
      ) : null}
    </>
  );
}
