'use client';

import type { ReactNode } from 'react';
import { describesRemote } from '@/core/remote/model';
import type { TlsConfig, WorkerConfig, WorkerPlatform } from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import { Advanced, RemotePlaceField, SecretInput, TlsFields } from './access-fields';
import { AwsFields, AzureFields, PlacePicker } from './cloud-fields';

export type PlatformValue = Pick<WorkerConfig, 'cloudRun' | 'kubernetes' | 'docker' | 'aws' | 'azure'> & { platform: WorkerPlatform };

function tlsSet(tls: TlsConfig): boolean {
  return Boolean(tls.ca || tls.cert || tls.serverName || tls.insecure);
}

/**
 * Where a service runs and how wizmoni reaches it, the same fields for a worker and an API.
 * `hintPrefix` picks the text that says what wizmoni reads on each platform, since a worker
 * and an API get different figures from the same platform.
 */
export function PlatformFields({
  value,
  platforms,
  hintPrefix,
  nameLabel,
  onChange,
  secret,
  stored,
  onSecret,
  credential,
  connected = false,
}: {
  value: PlatformValue;
  platforms: readonly WorkerPlatform[];
  hintPrefix: 'worker.platformHint' | 'api.platformHint';
  nameLabel: MessageKey;
  onChange: (patch: Partial<PlatformValue>) => void;
  secret: (field: string) => string;
  stored: Set<string>;
  onSecret: (field: string, value: string) => void;
  credential: ReactNode;
  /** A project connection supplies the engine's address and key, so those fields are not asked for. */
  connected?: boolean;
}) {
  const t = useTranslator();
  const { cloudRun, kubernetes, docker } = value;
  if (value.platform === 'docker' && describesRemote(docker.host)) return <RemotePlaceField label={t('worker.field.platform')} name={docker.composeService} unit={docker.unit} />;
  return (
    <>
      <PlacePicker id="w" label={t('worker.field.platform')} value={value.platform} types={platforms} typeLabel={(item) => t(`worker.platform.${item}`)} hint={t(`${hintPrefix}.${value.platform}` as MessageKey)} onChange={(platform) => onChange({ platform })} />
      {value.platform === 'cloud_run_service' || value.platform === 'cloud_run_worker_pool' || value.platform === 'cloud_run_job' ? (
        <>
          <div className="field">
            <label htmlFor="w-project">{t('gcp.field.project')}</label>
            <input id="w-project" className="input mono" value={cloudRun.project} onChange={(event) => onChange({ cloudRun: { ...cloudRun, project: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="w-region">{t('gcp.field.region')}</label>
            <input id="w-region" className="input mono" value={cloudRun.region} onChange={(event) => onChange({ cloudRun: { ...cloudRun, region: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="w-name">{t(nameLabel)}</label>
            <input id="w-name" className="input mono" value={cloudRun.name} onChange={(event) => onChange({ cloudRun: { ...cloudRun, name: event.target.value } })} />
          </div>
          {credential}
        </>
      ) : null}
      {value.platform === 'aws_ecs' || value.platform === 'aws_ecs_task' || value.platform === 'aws_lambda' ? (
        <>
          {credential}
          <AwsFields id="w" type={value.platform} value={value.aws} onChange={(aws) => onChange({ aws })} />
        </>
      ) : null}
      {value.platform === 'azure_container_app' || value.platform === 'azure_container_job' || value.platform === 'azure_app_service' ? (
        <>
          {credential}
          <AzureFields id="w" type={value.platform} value={value.azure} onChange={(azure) => onChange({ azure })} />
        </>
      ) : null}
      {value.platform === 'kubernetes' ? (
        <>
          {credential}
          {!connected ? (
            <div className="field full">
              <label htmlFor="k-api">{t('worker.field.kubeApi')}</label>
              <input id="k-api" className="input mono" value={kubernetes.apiUrl} onChange={(event) => onChange({ kubernetes: { ...kubernetes, apiUrl: event.target.value } })} />
              <span className="hint">{t('worker.field.kubeApiHint')}</span>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="k-ns">{t('worker.field.kubeNamespace')}</label>
            <input id="k-ns" className="input mono" value={kubernetes.namespace} onChange={(event) => onChange({ kubernetes: { ...kubernetes, namespace: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="k-kind">{t('worker.field.kubeWorkload')}</label>
            <SelectBox id="k-kind" className="select" value={kubernetes.workload} onChange={(event) => onChange({ kubernetes: { ...kubernetes, workload: event.target.value as WorkerConfig['kubernetes']['workload'] } })}>
              <option value="deployment">Deployment</option>
              <option value="statefulset">StatefulSet</option>
              {platforms.includes('cloud_run_job') ? <option value="cronjob">CronJob</option> : null}
            </SelectBox>
            {kubernetes.workload === 'cronjob' ? <span className="hint">{t('worker.field.kubeCronHint')}</span> : null}
          </div>
          <div className="field">
            <label htmlFor="k-name">{t('worker.field.kubeName')}</label>
            <input id="k-name" className="input mono" value={kubernetes.name} onChange={(event) => onChange({ kubernetes: { ...kubernetes, name: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="k-container">{t('worker.field.kubeContainer')}</label>
            <input id="k-container" className="input mono" value={kubernetes.container} onChange={(event) => onChange({ kubernetes: { ...kubernetes, container: event.target.value } })} />
          </div>
          {!connected ? (
            <>
              <SecretInput id="k-token" label={t('worker.field.kubeToken')} value={secret('kubeToken')} stored={stored.has('kubeToken')} onChange={(next) => onSecret('kubeToken', next)} hint={t('worker.field.kubeTokenHint')} />
              <Advanced title={t('access.tlsSection')} open={tlsSet(kubernetes.tls)}>
                <TlsFields prefix="kt" value={kubernetes.tls} onChange={(tls) => onChange({ kubernetes: { ...kubernetes, tls } })} keyValue={secret('kubeKey')} keyStored={stored.has('kubeKey')} onKey={(next) => onSecret('kubeKey', next)} />
              </Advanced>
            </>
          ) : null}
        </>
      ) : null}
      {value.platform === 'docker' ? (
        <>
          {credential}
          {!connected ? (
            <div className="field">
              <label htmlFor="w-dhost">{t('worker.field.dockerHost')}</label>
              <input id="w-dhost" className="input mono" value={docker.host} onChange={(event) => onChange({ docker: { ...docker, host: event.target.value } })} />
              <span className="hint">{t('worker.field.dockerHostHint')}</span>
            </div>
          ) : null}
          {!connected && !docker.host ? (
            <div className="field">
              <label htmlFor="w-socket">{t('worker.field.socket')}</label>
              <input id="w-socket" className="input mono" value={docker.socketPath} onChange={(event) => onChange({ docker: { ...docker, socketPath: event.target.value } })} />
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="w-container">{t('worker.field.container')}</label>
            <input id="w-container" className="input mono" value={docker.container} onChange={(event) => onChange({ docker: { ...docker, container: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="w-cproject">{t('worker.field.composeProject')}</label>
            <input id="w-cproject" className="input mono" value={docker.composeProject} onChange={(event) => onChange({ docker: { ...docker, composeProject: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="w-cservice">{t('worker.field.composeService')}</label>
            <input id="w-cservice" className="input mono" value={docker.composeService} onChange={(event) => onChange({ docker: { ...docker, composeService: event.target.value } })} />
          </div>
          <div className="field full">
            <label htmlFor="w-cfile">{t('worker.field.composeFile')}</label>
            <input id="w-cfile" className="input mono" value={docker.composeFile} onChange={(event) => onChange({ docker: { ...docker, composeFile: event.target.value } })} />
          </div>
          {!connected && docker.host ? (
            <Advanced title={t('access.tlsSection')} open={tlsSet(docker.tls)}>
              <TlsFields prefix="dt" value={docker.tls} onChange={(tls) => onChange({ docker: { ...docker, tls } })} keyValue={secret('dockerKey')} keyStored={stored.has('dockerKey')} onKey={(next) => onSecret('dockerKey', next)} />
            </Advanced>
          ) : null}
        </>
      ) : null}
    </>
  );
}
