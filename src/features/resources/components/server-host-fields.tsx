'use client';

import type { ReactNode } from 'react';
import { describesRemote } from '@/core/remote/model';
import type { ServerHost, ServerHostConfig } from '@/core/resources/kinds';
import { KUBERNETES_WORKLOADS, SERVER_HOSTS } from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import { RemotePlaceField } from './access-fields';

function list(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Where a server runs: a Compute Engine VM, a Docker container or a Kubernetes workload. It is
 * what the explorer, the logs, the certificates and the backups reach the server through,
 * beyond its own protocol; the project connection or Google Cloud key chosen here is the way in.
 */
export function ServerHostFields({
  prefix,
  value,
  onChange,
  credential,
}: {
  prefix: string;
  value: ServerHostConfig;
  onChange: (patch: Partial<ServerHostConfig>) => void;
  credential: (host: ServerHost) => ReactNode;
}) {
  const t = useTranslator();
  const { gce, docker, kubernetes } = value;
  if (value.host === 'docker' && describesRemote(docker.host)) return <RemotePlaceField label={t('server.field.host')} name={docker.composeService} unit={docker.unit} />;
  return (
    <>
      <div className="field full">
        <label htmlFor={`${prefix}-host`}>{t('server.field.host')}</label>
        <SelectBox id={`${prefix}-host`} className="select" value={value.host} onChange={(event) => onChange({ host: event.target.value as ServerHost })}>
          {SERVER_HOSTS.map((host) => (
            <option key={host} value={host}>
              {t(`server.host.${host}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
        <span className="hint">{t(`server.hostHint.${value.host}` as MessageKey)}</span>
      </div>
      {value.host === 'gce' ? (
        <>
          <div className="field">
            <label htmlFor={`${prefix}-gce-project`}>{t('gcp.field.project')}</label>
            <input id={`${prefix}-gce-project`} className="input mono" value={gce.project} onChange={(event) => onChange({ gce: { ...gce, project: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-gce-zone`}>{t('gcp.field.zone')}</label>
            <input id={`${prefix}-gce-zone`} className="input mono" value={gce.zone} onChange={(event) => onChange({ gce: { ...gce, zone: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-gce-instance`}>{t('server.field.instance')}</label>
            <input id={`${prefix}-gce-instance`} className="input mono" value={gce.instance} onChange={(event) => onChange({ gce: { ...gce, instance: event.target.value } })} />
            <span className="hint">{t('server.field.instanceHint')}</span>
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-gce-disks`}>{t('gcp.field.disks')}</label>
            <input id={`${prefix}-gce-disks`} className="input mono" value={gce.disks.join(', ')} onChange={(event) => onChange({ gce: { ...gce, disks: list(event.target.value) } })} />
            <span className="hint">{t('server.field.disksHint')}</span>
          </div>
          {credential('gce')}
        </>
      ) : null}
      {value.host === 'docker' ? (
        <>
          {credential('docker')}
          <div className="field">
            <label htmlFor={`${prefix}-container`}>{t('worker.field.container')}</label>
            <input id={`${prefix}-container`} className="input mono" value={docker.container} onChange={(event) => onChange({ docker: { ...docker, container: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-cproject`}>{t('worker.field.composeProject')}</label>
            <input id={`${prefix}-cproject`} className="input mono" value={docker.composeProject} onChange={(event) => onChange({ docker: { ...docker, composeProject: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-cservice`}>{t('worker.field.composeService')}</label>
            <input id={`${prefix}-cservice`} className="input mono" value={docker.composeService} onChange={(event) => onChange({ docker: { ...docker, composeService: event.target.value } })} />
          </div>
        </>
      ) : null}
      {value.host === 'kubernetes' ? (
        <>
          {credential('kubernetes')}
          <div className="field">
            <label htmlFor={`${prefix}-k-ns`}>{t('worker.field.kubeNamespace')}</label>
            <input id={`${prefix}-k-ns`} className="input mono" value={kubernetes.namespace} onChange={(event) => onChange({ kubernetes: { ...kubernetes, namespace: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-k-kind`}>{t('worker.field.kubeWorkload')}</label>
            <SelectBox id={`${prefix}-k-kind`} className="select" value={kubernetes.workload} onChange={(event) => onChange({ kubernetes: { ...kubernetes, workload: event.target.value as ServerHostConfig['kubernetes']['workload'] } })}>
              {KUBERNETES_WORKLOADS.map((workload) => (
                <option key={workload} value={workload}>
                  {workload === 'deployment' ? 'Deployment' : 'StatefulSet'}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-k-name`}>{t('worker.field.kubeName')}</label>
            <input id={`${prefix}-k-name`} className="input mono" value={kubernetes.name} onChange={(event) => onChange({ kubernetes: { ...kubernetes, name: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-k-container`}>{t('worker.field.kubeContainer')}</label>
            <input id={`${prefix}-k-container`} className="input mono" value={kubernetes.container} onChange={(event) => onChange({ kubernetes: { ...kubernetes, container: event.target.value } })} />
          </div>
        </>
      ) : null}
    </>
  );
}
