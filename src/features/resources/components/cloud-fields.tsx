'use client';

import { AWS_REGIONS } from '@/core/aws/places';
import type { AwsHostType, AzureHostType } from '@/core/hosts/target';
import type { AwsTarget, AzureTarget } from '@/core/resources/kinds';
import { AWS_TARGET_DEFAULT, AZURE_TARGET_DEFAULT } from '@/core/resources/kinds';
import type { PlaceId } from '@/core/resources/places';
import { placeGroups, placeOfType } from '@/core/resources/places';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';

/** Where something runs, chosen in two steps: the infrastructure first, then what it is there. */
export function PlacePicker<T extends string>({ id, label, value, types, typeLabel, hint, onChange }: { id: string; label: string; value: T; types: readonly T[]; typeLabel: (type: T) => string; hint: string; onChange: (type: T) => void }) {
  const t = useTranslator();
  const groups = placeGroups(types.includes(value) ? types : [...types, value]);
  const place = placeOfType(value);
  const current = groups.find((group) => group.place === place);
  const nameOf = (group: (typeof groups)[number]) => (group.types.length > 1 ? t(`provider.${group.place}` as MessageKey) : group.place === 'none' ? typeLabel(group.types[0]) : t(`provider.${group.place}` as MessageKey));
  return (
    <>
      <div className="field full">
        <span className="label">{label}</span>
        <Segmented
          value={place}
          onChange={(next: PlaceId) => {
            const [first] = groups.find((group) => group.place === next)?.types ?? [];
            if (first && next !== place) onChange(first);
          }}
          options={groups.map((group) => ({ value: group.place, label: nameOf(group) }))}
        />
        {current && current.types.length > 1 ? null : <span className="hint">{hint}</span>}
      </div>
      {current && current.types.length > 1 ? (
        <div className="field full">
          <label htmlFor={`${id}-type`}>{t('cloud.field.type')}</label>
          <SelectBox id={`${id}-type`} className="select" value={value} onChange={(event) => onChange(event.target.value as T)}>
            {current.types.map((type) => (
              <option key={type} value={type}>
                {typeLabel(type)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{hint}</span>
        </div>
      ) : null}
    </>
  );
}

const CLUSTERED: readonly AwsHostType[] = ['aws_ecs', 'aws_ecs_task'];
const HINTED: readonly string[] = ['aws_ec2', 'aws_ecs_task', 'aws_lambda', 'aws_rds', 'aws_elasticache', 'azure_app_service', 'azure_redis'];

export function AwsFields({ id, type, value, onChange }: { id: string; type: AwsHostType; value: AwsTarget | undefined; onChange: (value: AwsTarget) => void }) {
  const t = useTranslator();
  const target = { ...AWS_TARGET_DEFAULT, ...value };
  const patch = (change: Partial<AwsTarget>) => onChange({ ...target, ...change });
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-aws-name`}>{t(`cloud.name.${type}`)}</label>
        <input id={`${id}-aws-name`} className="input mono" value={target.name} onChange={(event) => patch({ name: event.target.value })} required />
        {HINTED.includes(type) ? <span className="hint">{t(`cloud.nameHint.${type}` as MessageKey)}</span> : null}
      </div>
      {CLUSTERED.includes(type) ? (
        <div className="field">
          <label htmlFor={`${id}-aws-cluster`}>{t('cloud.field.cluster')}</label>
          <input id={`${id}-aws-cluster`} className="input mono" value={target.cluster} onChange={(event) => patch({ cluster: event.target.value })} />
          <span className="hint">{t('cloud.field.clusterHint')}</span>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor={`${id}-aws-region`}>{t('cloud.field.region')}</label>
        <input id={`${id}-aws-region`} className="input mono" list={`${id}-aws-regions`} value={target.region} onChange={(event) => patch({ region: event.target.value })} />
        <datalist id={`${id}-aws-regions`}>
          {AWS_REGIONS.map((region) => (
            <option key={region} value={region} />
          ))}
        </datalist>
        <span className="hint">{t('cloud.field.regionHint')}</span>
      </div>
    </>
  );
}

export function AzureFields({ id, type, value, onChange }: { id: string; type: AzureHostType; value: AzureTarget | undefined; onChange: (value: AzureTarget) => void }) {
  const t = useTranslator();
  const target = { ...AZURE_TARGET_DEFAULT, ...value };
  const patch = (change: Partial<AzureTarget>) => onChange({ ...target, ...change });
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-az-name`}>{t(`cloud.name.${type}`)}</label>
        <input id={`${id}-az-name`} className="input mono" value={target.name} onChange={(event) => patch({ name: event.target.value })} required />
        {HINTED.includes(type) ? <span className="hint">{t(`cloud.nameHint.${type}` as MessageKey)}</span> : null}
      </div>
      <div className="field">
        <label htmlFor={`${id}-az-group`}>{t('cloud.field.group')}</label>
        <input id={`${id}-az-group`} className="input mono" value={target.group} onChange={(event) => patch({ group: event.target.value })} required />
      </div>
      <div className="field">
        <label htmlFor={`${id}-az-sub`}>{t('cloud.field.subscription')}</label>
        <input id={`${id}-az-sub`} className="input mono" value={target.subscription} onChange={(event) => patch({ subscription: event.target.value })} />
        <span className="hint">{t('cloud.field.subscriptionHint')}</span>
      </div>
    </>
  );
}
