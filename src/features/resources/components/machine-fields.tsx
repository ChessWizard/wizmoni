'use client';

import type { ReactNode } from 'react';
import type { GceTarget, MachineConfig, VmHost } from '@/core/resources/kinds';
import { VM_HOSTS } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { AwsFields, AzureFields, PlacePicker } from './cloud-fields';

export const GCE_DEFAULT: GceTarget = { project: '', zone: '', instance: '', disks: [] };
export const MACHINE_DEFAULT: MachineConfig = { host: 'gce', address: '', gce: GCE_DEFAULT };

export function GceFields({ id, value, onChange }: { id: string; value: GceTarget; onChange: (value: GceTarget) => void }) {
  const t = useTranslator();
  const list = (text: string) => text.split(',').map((item) => item.trim()).filter(Boolean);
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-gce-project`}>{t('gcp.field.project')}</label>
        <input id={`${id}-gce-project`} className="input mono" value={value.project} onChange={(event) => onChange({ ...value, project: event.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-gce-zone`}>{t('gcp.field.zone')}</label>
        <input id={`${id}-gce-zone`} className="input mono" value={value.zone} onChange={(event) => onChange({ ...value, zone: event.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-gce-instance`}>{t('server.field.instance')}</label>
        <input id={`${id}-gce-instance`} className="input mono" value={value.instance} onChange={(event) => onChange({ ...value, instance: event.target.value })} />
        <span className="hint">{t('server.field.instanceHint')}</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-gce-disks`}>{t('gcp.field.disks')}</label>
        <input id={`${id}-gce-disks`} className="input mono" value={value.disks.join(', ')} onChange={(event) => onChange({ ...value, disks: list(event.target.value) })} />
        <span className="hint">{t('server.field.disksHint')}</span>
      </div>
    </>
  );
}

/** A machine read through its cloud; one the agent runs on is added from its server's page, so only its address is shown. */
export function MachineFields({ value, onChange, credential }: { value: MachineConfig; onChange: (value: MachineConfig) => void; credential: (host: VmHost) => ReactNode }) {
  const t = useTranslator();
  const { host } = value;
  if (!host || host === 'agent') {
    return (
      <div className="form-grid">
        <div className="field full">
          <label htmlFor="m-address">{t('machine.field.address')}</label>
          <input id="m-address" className="input mono" value={value.address} readOnly />
          <span className="hint">{t('machine.field.addressHint')}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="form-grid">
      <PlacePicker id="m" label={t('server.field.host')} value={host} types={VM_HOSTS} typeLabel={(type) => t(`server.host.${type}`)} hint={t(`machine.hostHint.${host}`)} onChange={(next) => onChange({ ...value, host: next })} />
      {credential(host)}
      {host === 'gce' ? <GceFields id="m" value={value.gce ?? GCE_DEFAULT} onChange={(gce) => onChange({ ...value, gce })} /> : null}
      {host === 'aws_ec2' ? <AwsFields id="m" type={host} value={value.aws} onChange={(aws) => onChange({ ...value, aws })} /> : null}
      {host === 'azure_vm' ? <AzureFields id="m" type={host} value={value.azure} onChange={(azure) => onChange({ ...value, azure })} /> : null}
    </div>
  );
}
