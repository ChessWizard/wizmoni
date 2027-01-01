'use client';

import type { ReactNode } from 'react';
import { describesRemote } from '@/core/remote/model';
import type { ResourceKind, ServerHost, ServerHostConfig } from '@/core/resources/kinds';
import { CLOUD_SQL_DEFAULT, KUBERNETES_WORKLOADS } from '@/core/resources/kinds';
import { hostsFor, placeOfType } from '@/core/resources/places';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';
import { RemotePlaceField } from './access-fields';
import { AwsFields, AzureFields, PlacePicker } from './cloud-fields';
import { GceFields } from './machine-fields';

/**
 * Where a server runs: a virtual machine, a container service or a managed database of a cloud,
 * a Docker container or a Kubernetes workload. It is what the explorer, the logs, the
 * certificates and the backups reach the server through, beyond its own protocol; the
 * connection chosen here is the way in.
 */
export function ServerHostFields({
  kind,
  prefix,
  value,
  onChange,
  credential,
}: {
  kind: ResourceKind;
  prefix: string;
  value: ServerHostConfig;
  onChange: (patch: Partial<ServerHostConfig>) => void;
  credential: (host: ServerHost) => ReactNode;
}) {
  const t = useTranslator();
  const { gce, docker, kubernetes, cloudSql = CLOUD_SQL_DEFAULT } = value;
  if (value.host === 'docker' && describesRemote(docker.host)) return <RemotePlaceField label={t('server.field.host')} name={docker.composeService} unit={docker.unit} />;
  return (
    <>
      <PlacePicker id={prefix} label={t('server.field.host')} value={value.host} types={hostsFor(kind)} typeLabel={(host) => t(`server.host.${host}`)} hint={t(`server.hostHint.${value.host}`)} onChange={(host) => onChange({ host })} />
      {placeOfType(value.host) === 'none' || value.host === 'docker' || value.host === 'kubernetes' ? null : credential(value.host)}
      {value.host === 'gce' ? <GceFields id={prefix} value={gce} onChange={(next) => onChange({ gce: next })} /> : null}
      {value.host === 'cloud_sql' ? (
        <>
          <div className="field">
            <label htmlFor={`${prefix}-sql-project`}>{t('gcp.field.project')}</label>
            <input id={`${prefix}-sql-project`} className="input mono" value={cloudSql.project} onChange={(event) => onChange({ cloudSql: { ...cloudSql, project: event.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-sql-instance`}>{t('server.field.instance')}</label>
            <input id={`${prefix}-sql-instance`} className="input mono" value={cloudSql.instance} onChange={(event) => onChange({ cloudSql: { ...cloudSql, instance: event.target.value } })} />
            <span className="hint">{t('server.field.cloudSqlHint')}</span>
          </div>
        </>
      ) : null}
      {value.host === 'aws_ec2' || value.host === 'aws_ecs' || value.host === 'aws_rds' ? <AwsFields id={prefix} type={value.host} value={value.aws} onChange={(aws) => onChange({ aws })} /> : null}
      {value.host === 'azure_vm' || value.host === 'azure_container_app' || value.host === 'azure_postgres' ? <AzureFields id={prefix} type={value.host} value={value.azure} onChange={(azure) => onChange({ azure })} /> : null}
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
