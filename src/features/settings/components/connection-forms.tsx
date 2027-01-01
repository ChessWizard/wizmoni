'use client';

import { useState, useTransition } from 'react';
import type { ClusterThrough, ProviderId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import type { CloudClusterRow, FormResult } from '../actions';
import { cloudClustersAction, saveConnectionAction, saveCredentialAction } from '../actions';
import { AwsForm, AzureForm } from './cloud-forms';
import type { ConnectionProps } from './connection-dialog';
import { ConnectionDialog } from './connection-dialog';
import { FormResultLine } from './form-result';

function GcpForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [source, setSource] = useState<'key' | 'metadata'>('key');
  const [keyText, setKeyText] = useState('');
  const [quotaProject, setQuotaProject] = useState('');
  return (
    <ConnectionDialog title={title} onClose={onClose} save={() => saveCredentialAction(projectId, { name, source, keyText: source === 'key' ? keyText : undefined, quotaProject: quotaProject || undefined })}>
      <div className="field">
        <label htmlFor="cred-name">{t('credential.field.name')}</label>
        <input id="cred-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" />
      </div>
      <div className="field">
        <span className="label">{t('credential.field.source')}</span>
        <Segmented
          value={source}
          onChange={setSource}
          options={[
            { value: 'key', label: t('credential.source.key') },
            { value: 'metadata', label: t('credential.source.metadata') },
          ]}
        />
      </div>
      {source === 'key' ? (
        <>
          <div className="field full">
            <label htmlFor="cred-key">{t('credential.field.key')}</label>
            <textarea id="cred-key" className="textarea mono" rows={6} value={keyText} onChange={(event) => setKeyText(event.target.value)} autoComplete="off" spellCheck={false} />
            <span className="hint">{t('credential.field.keyHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cred-quota">{t('credential.field.quota')}</label>
            <input id="cred-quota" className="input mono" value={quotaProject} onChange={(event) => setQuotaProject(event.target.value)} autoComplete="off" />
            <span className="hint">{t('credential.field.quotaHint')}</span>
          </div>
        </>
      ) : (
        <div className="field full">
          <span className="hint">{t('credential.source.metadataHint')}</span>
        </div>
      )}
    </ConnectionDialog>
  );
}

function TlsBlock({ ca, onCa, insecure, onInsecure, serverName, onServerName }: { ca: string; onCa: (value: string) => void; insecure: boolean; onInsecure: (value: boolean) => void; serverName: string; onServerName: (value: string) => void }) {
  const t = useTranslator();
  return (
    <details className="field full">
      <summary className="small muted" style={{ cursor: 'pointer' }}>
        {t('access.tlsSection')}
      </summary>
      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field full">
          <label htmlFor="conn-ca">{t('connection.field.ca')}</label>
          <textarea id="conn-ca" className="textarea mono" rows={4} value={ca} onChange={(event) => onCa(event.target.value)} spellCheck={false} />
        </div>
        <div className="field">
          <label htmlFor="conn-sni">{t('connection.field.serverName')}</label>
          <input id="conn-sni" className="input mono" value={serverName} onChange={(event) => onServerName(event.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={insecure} onChange={(event) => onInsecure(event.target.checked)} />
            {t('connection.field.insecure')}
          </label>
        </div>
      </div>
    </details>
  );
}

function DockerForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'socket' | 'tcp'>('socket');
  const [socketPath, setSocketPath] = useState('');
  const [host, setHost] = useState('');
  const [ca, setCa] = useState('');
  const [cert, setCert] = useState('');
  const [key, setKey] = useState('');
  const [serverName, setServerName] = useState('');
  const [insecure, setInsecure] = useState(false);
  const save = () =>
    saveConnectionAction(projectId, {
      kind: 'docker-engine',
      name,
      docker: mode === 'socket' ? { mode, socketPath } : { mode, host, tls: { ca: ca || undefined, cert: cert || undefined, serverName: serverName || undefined, insecure } },
      secret: mode === 'tcp' && key ? key : undefined,
    });
  return (
    <ConnectionDialog title={title} onClose={onClose} save={save}>
      <div className="field">
        <label htmlFor="docker-name">{t('connection.field.name')}</label>
        <input id="docker-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" />
      </div>
      <div className="field">
        <span className="label">{t('connection.field.dockerMode')}</span>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'socket', label: t('connection.docker.socket') },
            { value: 'tcp', label: t('connection.docker.tcp') },
          ]}
        />
      </div>
      {mode === 'socket' ? (
        <div className="field full">
          <label htmlFor="docker-socket">{t('connection.field.socketPath')}</label>
          <input id="docker-socket" className="input mono" value={socketPath} onChange={(event) => setSocketPath(event.target.value)} required autoComplete="off" />
          <span className="hint">{t('connection.docker.socketHint')}</span>
        </div>
      ) : (
        <>
          <div className="field full">
            <label htmlFor="docker-host">{t('connection.field.host')}</label>
            <input id="docker-host" className="input mono" value={host} onChange={(event) => setHost(event.target.value)} required autoComplete="off" />
            <span className="hint">{t('connection.docker.hostHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="docker-cert">{t('connection.field.cert')}</label>
            <textarea id="docker-cert" className="textarea mono" rows={3} value={cert} onChange={(event) => setCert(event.target.value)} spellCheck={false} />
          </div>
          <div className="field full">
            <label htmlFor="docker-key">{t('connection.field.key')}</label>
            <textarea id="docker-key" className="textarea mono" rows={3} value={key} onChange={(event) => setKey(event.target.value)} spellCheck={false} autoComplete="off" />
            <span className="hint">{t('connection.field.keyHint')}</span>
          </div>
          <TlsBlock ca={ca} onCa={setCa} insecure={insecure} onInsecure={setInsecure} serverName={serverName} onServerName={setServerName} />
        </>
      )}
    </ConnectionDialog>
  );
}

interface CloudAccount {
  id: string;
  name: string;
  kind: string;
}

function ClusterPicker({ projectId, accounts, picked, onPick }: { projectId: string; accounts: readonly CloudAccount[]; picked: string; onPick: (cluster: CloudClusterRow, credentialId: string) => void }) {
  const t = useTranslator();
  const [credentialId, setCredentialId] = useState(accounts[0]?.id ?? '');
  const [found, setFound] = useState<CloudClusterRow[] | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const list = () =>
    start(async () => {
      const answer = await cloudClustersAction(projectId, credentialId);
      setFound('clusters' in answer ? answer.clusters : null);
      setResult('clusters' in answer ? null : answer);
    });
  return (
    <>
      <div className="field">
        <label htmlFor="k8s-account">{t('connection.kubernetes.account')}</label>
        <SelectBox
          id="k8s-account"
          className="select"
          value={credentialId}
          onChange={(event) => {
            setCredentialId(event.target.value);
            setFound(null);
          }}
        >
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} · {t(`provider.${cloudOfConnection(account.kind) ?? 'gcp'}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
        <span className="hint">{t('connection.kubernetes.accountHint')}</span>
      </div>
      <div className="field" style={{ alignSelf: 'end' }}>
        <button type="button" className="btn" disabled={pending || !credentialId} onClick={list}>
          <Icon name={pending ? 'refresh' : 'search'} size={14} className={pending ? 'spin' : undefined} />
          {t('connection.kubernetes.list')}
        </button>
      </div>
      {found ? (
        <div className="field full">
          <span className="label">{t('connection.kubernetes.clusters')}</span>
          {found.length ? (
            <div className="stack" style={{ gap: 6 }}>
              {found.map((cluster) => (
                <label key={`${cluster.account}/${cluster.place}/${cluster.name}`} className="check">
                  <input type="radio" name="k8s-cluster" checked={picked === `${cluster.place}/${cluster.name}`} onChange={() => onPick(cluster, credentialId)} />
                  <span>
                    <b>{cluster.name}</b> <span className="xs faint">{[cluster.place, cluster.version, cluster.state].filter(Boolean).join(' · ')}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <span className="hint">{t('connection.kubernetes.noClusters')}</span>
          )}
        </div>
      ) : null}
      {result ? (
        <div className="field full">
          <FormResultLine result={result} />
        </div>
      ) : null}
    </>
  );
}

function KubernetesForm({ projectId, title, onClose, accounts }: ConnectionProps & { accounts: readonly CloudAccount[] }) {
  const t = useTranslator();
  const [way, setWay] = useState<'token' | 'cloud'>('token');
  const [through, setThrough] = useState<ClusterThrough | null>(null);
  const [name, setName] = useState('');
  const [apiUrl, setApiUrl] = useState('');
  const [token, setToken] = useState('');
  const [ca, setCa] = useState('');
  const [serverName, setServerName] = useState('');
  const [insecure, setInsecure] = useState(false);
  const cloud = way === 'cloud';
  const save = (): Promise<FormResult> => {
    if (cloud && !through) return Promise.resolve({ error: 'connection.error.noCluster' });
    return saveConnectionAction(projectId, {
      kind: 'kubernetes-cluster',
      name,
      kubernetes: { apiUrl, tls: { ca: ca || undefined, serverName: serverName || undefined, insecure }, through: cloud && through ? through : undefined },
      secret: !cloud && token ? token : undefined,
    });
  };
  const pick = (cluster: CloudClusterRow, credentialId: string) => {
    setThrough({ credentialId, provider: cluster.provider, place: cluster.place, cluster: cluster.name, account: cluster.account || undefined });
    setApiUrl(cluster.apiUrl);
    setCa(cluster.ca);
    if (!name.trim()) setName(cluster.name);
  };
  return (
    <ConnectionDialog title={title} onClose={onClose} save={save}>
      {accounts.length ? (
        <div className="field full">
          <span className="label">{t('connection.field.signIn')}</span>
          <Segmented
            value={way}
            onChange={setWay}
            options={[
              { value: 'token', label: t('connection.kubernetes.byToken') },
              { value: 'cloud', label: t('connection.kubernetes.byCloud') },
            ]}
          />
          <span className="hint">{t(cloud ? 'connection.kubernetes.byCloudHint' : 'connection.kubernetes.byTokenHint')}</span>
        </div>
      ) : null}
      {cloud ? <ClusterPicker projectId={projectId} accounts={accounts} picked={through ? `${through.place}/${through.cluster}` : ''} onPick={pick} /> : null}
      <div className="field">
        <label htmlFor="k8s-name">{t('connection.field.name')}</label>
        <input id="k8s-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" />
      </div>
      <div className="field">
        <label htmlFor="k8s-api">{t('connection.field.apiUrl')}</label>
        <input id="k8s-api" className="input mono" value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} required autoComplete="off" />
        <span className="hint">{t('connection.kubernetes.apiHint')}</span>
      </div>
      {cloud ? null : (
        <div className="field full">
          <label htmlFor="k8s-token">{t('connection.field.token')}</label>
          <textarea id="k8s-token" className="textarea mono" rows={3} value={token} onChange={(event) => setToken(event.target.value)} spellCheck={false} autoComplete="off" />
          <span className="hint">{t('connection.kubernetes.tokenHint')}</span>
        </div>
      )}
      <TlsBlock ca={ca} onCa={setCa} insecure={insecure} onInsecure={setInsecure} serverName={serverName} onServerName={setServerName} />
    </ConnectionDialog>
  );
}

/** The form for one provider's connection; each provider adds its own here. */
export function ConnectionForm({ provider, connections, ...props }: ConnectionProps & { provider: ProviderId; connections: readonly CloudAccount[] }) {
  if (provider === 'gcp') return <GcpForm {...props} />;
  if (provider === 'aws') return <AwsForm {...props} />;
  if (provider === 'azure') return <AzureForm {...props} />;
  if (provider === 'docker') return <DockerForm {...props} />;
  return <KubernetesForm {...props} accounts={connections.filter((item) => cloudOfConnection(item.kind))} />;
}
