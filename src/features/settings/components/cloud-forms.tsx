'use client';

import { useState } from 'react';
import { AWS_REGIONS } from '@/core/aws/places';
import type { AzureCloud } from '@/core/azure/places';
import { AZURE_CLOUDS } from '@/core/azure/places';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { saveConnectionAction } from '../actions';
import type { ConnectionProps } from './connection-dialog';
import { ConnectionDialog, KeyText, TextField } from './connection-dialog';

const filled = (value: string): string | undefined => value.trim() || undefined;

export function AwsForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [source, setSource] = useState<'key' | 'environment'>('key');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [region, setRegion] = useState('');
  const [roleArn, setRoleArn] = useState('');
  const [externalId, setExternalId] = useState('');
  const save = () =>
    saveConnectionAction(projectId, {
      kind: 'aws',
      name,
      aws: { source, region: region.trim(), accessKeyId: source === 'key' ? filled(accessKeyId) : undefined, roleArn: filled(roleArn), externalId: roleArn.trim() ? filled(externalId) : undefined },
      secret: source === 'key' ? filled(secret) : undefined,
    });
  return (
    <ConnectionDialog title={title} onClose={onClose} save={save}>
      <TextField id="aws-name" label={t('connection.field.name')} value={name} onChange={setName} mono={false} required />
      <TextField id="aws-region" label={t('connection.field.region')} value={region} onChange={setRegion} hint={t('connection.aws.regionHint')} list={AWS_REGIONS} placeholder="eu-central-1" required />
      <div className="field full">
        <span className="label">{t('connection.field.signIn')}</span>
        <Segmented
          value={source}
          onChange={setSource}
          options={[
            { value: 'key', label: t('connection.aws.key') },
            { value: 'environment', label: t('connection.aws.environment') },
          ]}
        />
        <span className="hint">{t(source === 'key' ? 'connection.aws.keyHint' : 'connection.aws.environmentHint')}</span>
      </div>
      {source === 'key' ? (
        <>
          <TextField id="aws-key" label={t('connection.field.accessKeyId')} value={accessKeyId} onChange={setAccessKeyId} required />
          <TextField id="aws-secret" type="password" label={t('connection.field.secretAccessKey')} value={secret} onChange={setSecret} hint={t('connection.field.keyHint')} required />
        </>
      ) : null}
      <TextField id="aws-role" label={t('connection.field.roleArn')} value={roleArn} onChange={setRoleArn} hint={t('connection.aws.roleHint')} full={!roleArn.trim()} />
      {roleArn.trim() ? <TextField id="aws-external" label={t('connection.field.externalId')} value={externalId} onChange={setExternalId} hint={t('connection.aws.externalHint')} /> : null}
    </ConnectionDialog>
  );
}

export function AzureForm({ projectId, title, onClose }: ConnectionProps) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [source, setSource] = useState<'application' | 'identity'>('application');
  const [cloud, setCloud] = useState<AzureCloud>('public');
  const [tenantId, setTenantId] = useState('');
  const [clientId, setClientId] = useState('');
  const [proof, setProof] = useState<'secret' | 'certificate'>('secret');
  const [secret, setSecret] = useState('');
  const [certificate, setCertificate] = useState('');
  const [key, setKey] = useState('');
  const [subscription, setSubscription] = useState('');
  const application = source === 'application';
  const save = () =>
    saveConnectionAction(projectId, {
      kind: 'azure',
      name,
      azure: { source, cloud, tenantId: application ? filled(tenantId) : undefined, clientId: filled(clientId), subscription: filled(subscription), certificate: application && proof === 'certificate' ? filled(certificate) : undefined },
      secret: application ? filled(proof === 'secret' ? secret : key) : undefined,
    });
  return (
    <ConnectionDialog title={title} onClose={onClose} save={save}>
      <TextField id="az-name" label={t('connection.field.name')} value={name} onChange={setName} mono={false} required />
      <div className="field">
        <label htmlFor="az-cloud">{t('connection.field.azureCloud')}</label>
        <SelectBox id="az-cloud" className="select" value={cloud} onChange={(event) => setCloud(event.target.value as AzureCloud)}>
          {AZURE_CLOUDS.map((item) => (
            <option key={item} value={item}>
              {t(`connection.azure.cloud.${item}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </div>
      <div className="field full">
        <span className="label">{t('connection.field.signIn')}</span>
        <Segmented
          value={source}
          onChange={setSource}
          options={[
            { value: 'application', label: t('connection.azure.application') },
            { value: 'identity', label: t('connection.azure.identity') },
          ]}
        />
        <span className="hint">{t(application ? 'connection.azure.applicationHint' : 'connection.azure.identityHint')}</span>
      </div>
      {application ? <TextField id="az-tenant" label={t('connection.field.tenantId')} value={tenantId} onChange={setTenantId} required /> : null}
      <TextField id="az-client" label={t('connection.field.clientId')} value={clientId} onChange={setClientId} hint={application ? undefined : t('connection.azure.identityClientHint')} required={application} />
      {application ? (
        <div className="field full">
          <span className="label">{t('connection.field.proof')}</span>
          <Segmented
            value={proof}
            onChange={setProof}
            options={[
              { value: 'secret', label: t('connection.azure.secret') },
              { value: 'certificate', label: t('connection.azure.certificate') },
            ]}
          />
        </div>
      ) : null}
      {application && proof === 'secret' ? <TextField id="az-secret" type="password" label={t('connection.azure.secret')} value={secret} onChange={setSecret} hint={t('connection.azure.secretHint')} full required /> : null}
      {application && proof === 'certificate' ? (
        <>
          <KeyText id="az-cert" label={t('connection.field.cert')} value={certificate} onChange={setCertificate} required />
          <KeyText id="az-key" label={t('connection.field.key')} value={key} onChange={setKey} hint={t('connection.field.keyHint')} required />
        </>
      ) : null}
      <TextField id="az-subscription" label={t('connection.field.subscription')} value={subscription} onChange={setSubscription} hint={t('connection.azure.subscriptionHint')} full />
    </ConnectionDialog>
  );
}
