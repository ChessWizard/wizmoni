'use client';

import { useState } from 'react';
import type { RightArea, RightsPlace } from '@/core/cloud/rights';
import { FIRST_AREAS, RIGHT_AREAS, organizationRoles, rightsFiles } from '@/core/cloud/rights';
import type { CloudId } from '@/core/providers/registry';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { TextField } from './connection-dialog';

const FIELDS: Record<CloudId, readonly (keyof RightsPlace)[]> = { gcp: ['project', 'who'], aws: ['who', 'region'], azure: ['subscription', 'who'] };

/** Says exactly which rights a connection to a cloud needs for what one wants to do with it. */
export function CloudRights({ cloud, title, start }: { cloud: CloudId; title: string; start?: RightsPlace }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const [areas, setAreas] = useState<readonly RightArea[]>(FIRST_AREAS);
  const [place, setPlace] = useState<RightsPlace>(start ?? {});
  const fields = [...FIELDS[cloud], ...(cloud === 'aws' && areas.includes('backups') ? (['bucket'] as const) : [])];
  const clean = Object.fromEntries(Object.entries(place).map(([name, value]) => [name, value?.trim() ?? '']));
  return (
    <>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>
        <Icon name="shield" size={14} />
        {t('rights.button')}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('rights.title', { cloud: title })} size="lg">
        <div className="stack">
          <p className="small muted">{t('rights.lede')}</p>
          <div className="check-grid">
            {RIGHT_AREAS.map((area) => (
              <label key={area} className="check">
                <input type="checkbox" checked={areas.includes(area)} onChange={(event) => setAreas(event.target.checked ? [...areas, area] : areas.filter((item) => item !== area))} />
                <span className="check-two">
                  {t(`rights.area.${area}`)}
                  <small>{t(`rights.area.${area}.about`)}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="form-grid">
            {fields.map((field) => (
              <TextField key={field} id={`rights-${cloud}-${field}`} label={t(field === 'who' ? `rights.who.${cloud}` : `rights.field.${field}`)} value={place[field] ?? ''} onChange={(value) => setPlace({ ...place, [field]: value })} />
            ))}
          </div>
          {rightsFiles(cloud, areas, clean).map((file) => (
            <CodeBlock key={file.name} code={file.code} lang={file.lang} name={file.name} />
          ))}
          {!areas.length ? <span className="small muted">{t('rights.empty')}</span> : cloud !== 'gcp' || areas.includes('costs') || areas.includes('backups') ? <span className="hint">{t(`rights.note.${cloud}`)}</span> : null}
          {cloud === 'gcp' && organizationRoles(areas).length ? <span className="hint">{t('rights.note.organization')}</span> : null}
        </div>
      </Modal>
    </>
  );
}
