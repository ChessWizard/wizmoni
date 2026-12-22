'use client';

import type { ReactNode } from 'react';
import { useState, useTransition } from 'react';
import type { ProviderId } from '@/core/providers/registry';
import { useTranslator } from '@/shared/i18n/provider';
import { DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import type { FormResult } from '../actions';
import { saveConnectionAction, saveCredentialAction } from '../actions';
import { FormResultLine } from './form-result';

interface ConnectionProps {
  projectId: string;
  title: string;
  onClose: () => void;
}

function ConnectionDialog({ title, onClose, pending, children }: { title: string; onClose: () => void; pending: boolean; children: ReactNode }) {
  const t = useTranslator();
  return (
    <Modal open onClose={onClose} title={title} size="lg" footer={<DialogButtons form="connection-form" onCancel={onClose} pending={pending} icon="plus" label={t('connection.add')} />}>
      {children}
    </Modal>
  );
}

function GcpForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [source, setSource] = useState<'key' | 'metadata'>('key');
  const [keyText, setKeyText] = useState('');
  const [quotaProject, setQuotaProject] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <ConnectionDialog title={title} onClose={onClose} pending={pending}>
      <form
        id="connection-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await saveCredentialAction(projectId, { name, source, keyText: source === 'key' ? keyText : undefined, quotaProject: quotaProject || undefined });
            setResult(outcome ?? null);
            if (outcome && 'ok' in outcome) onClose();
          });
        }}
      >
        <div className="form-grid">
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
        </div>
        <FormResultLine result={result} />
      </form>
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
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <ConnectionDialog title={title} onClose={onClose} pending={pending}>
      <form
        id="connection-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await saveConnectionAction(projectId, {
              kind: 'docker-engine',
              name,
              docker: mode === 'socket' ? { mode, socketPath } : { mode, host, tls: { ca: ca || undefined, cert: cert || undefined, serverName: serverName || undefined, insecure } },
              secret: mode === 'tcp' && key ? key : undefined,
            });
            setResult(outcome ?? null);
            if (outcome && 'ok' in outcome) onClose();
          });
        }}
      >
        <div className="form-grid">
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
        </div>
        <FormResultLine result={result} />
      </form>
    </ConnectionDialog>
  );
}

function KubernetesForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [apiUrl, setApiUrl] = useState('');
  const [token, setToken] = useState('');
  const [ca, setCa] = useState('');
  const [serverName, setServerName] = useState('');
  const [insecure, setInsecure] = useState(false);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <ConnectionDialog title={title} onClose={onClose} pending={pending}>
      <form
        id="connection-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await saveConnectionAction(projectId, {
              kind: 'kubernetes-cluster',
              name,
              kubernetes: { apiUrl, tls: { ca: ca || undefined, serverName: serverName || undefined, insecure } },
              secret: token || undefined,
            });
            setResult(outcome ?? null);
            if (outcome && 'ok' in outcome) onClose();
          });
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="k8s-name">{t('connection.field.name')}</label>
            <input id="k8s-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="k8s-api">{t('connection.field.apiUrl')}</label>
            <input id="k8s-api" className="input mono" value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} required autoComplete="off" />
            <span className="hint">{t('connection.kubernetes.apiHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="k8s-token">{t('connection.field.token')}</label>
            <textarea id="k8s-token" className="textarea mono" rows={3} value={token} onChange={(event) => setToken(event.target.value)} spellCheck={false} autoComplete="off" />
            <span className="hint">{t('connection.kubernetes.tokenHint')}</span>
          </div>
          <TlsBlock ca={ca} onCa={setCa} insecure={insecure} onInsecure={setInsecure} serverName={serverName} onServerName={setServerName} />
        </div>
        <FormResultLine result={result} />
      </form>
    </ConnectionDialog>
  );
}

/** The form for one provider's connection; each provider adds its own here. */
export function ConnectionForm({ provider, ...props }: ConnectionProps & { provider: ProviderId }) {
  if (provider === 'gcp') return <GcpForm {...props} />;
  if (provider === 'docker') return <DockerForm {...props} />;
  if (provider === 'kubernetes') return <KubernetesForm {...props} />;
  return null;
}
