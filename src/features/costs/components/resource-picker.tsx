'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type { ResourceKind } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { useDismiss } from '@/shared/lib/use-dismiss';
import { Icon } from '@/shared/ui/icons';
import { ResourceMark } from '@/shared/ui/tech-logos';

export interface PickableResource {
  id: string;
  name: string;
  kind: ResourceKind;
}

export function ResourcePicker({ resources, value, onChange, id }: { resources: PickableResource[]; value: string[]; onChange: (next: string[]) => void; id?: string }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, box);
  const chosen = new Set(value);
  const shown = useMemo(() => resources.filter((resource) => !filter || resource.name.toLowerCase().includes(filter.toLowerCase()) || resource.kind.includes(filter.toLowerCase())), [resources, filter]);
  const label = !value.length ? t('costs.picker.allResources') : value.length === 1 ? (resources.find((item) => item.id === value[0])?.name ?? value[0]) : t('costs.picker.selected', { count: value.length });
  const toggle = (resourceId: string) => onChange(chosen.has(resourceId) ? value.filter((item) => item !== resourceId) : [...value, resourceId]);
  return (
    <div className="picker" ref={box}>
      <button id={id} type="button" className="select picker-button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="picker-label">{label}</span>
        <Icon name="down" size={14} />
      </button>
      {open ? (
        <div className="menu-pop picker-pop" role="listbox" aria-multiselectable="true">
          <div className="picker-head">
            <input className="input input-sm" autoFocus value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('costs.picker.filterResources')} aria-label={t('costs.picker.filterResources')} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([])} disabled={!value.length}>
              {t('costs.picker.clear')}
            </button>
          </div>
          <div className="picker-list">
            {shown.map((resource) => (
              <label key={resource.id} className="picker-item">
                <input type="checkbox" checked={chosen.has(resource.id)} onChange={() => toggle(resource.id)} />
                <ResourceMark kind={resource.kind} platform={null} size={13} />
                <span className="grow truncate">{resource.name}</span>
                <span className="xs faint">{resource.kind}</span>
              </label>
            ))}
            {!shown.length ? <div className="empty small">{t('costs.picker.noResources')}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
