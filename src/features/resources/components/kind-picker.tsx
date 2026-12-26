'use client';

import type { KeyboardEvent } from 'react';
import { useRef } from 'react';
import type { ResourceKind } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { ResourceMark } from '@/shared/ui/tech-logos';

const GROUPS: readonly { id: 'data' | 'apps' | 'edge' | 'watch' | 'groups'; kinds: readonly ResourceKind[] }[] = [
  { id: 'data', kinds: ['postgres', 'clickhouse', 'redis', 'nats'] },
  { id: 'apps', kinds: ['api', 'webapp', 'worker'] },
  { id: 'edge', kinds: ['proxy', 'zitadel'] },
  { id: 'watch', kinds: ['endpoint', 'machine'] },
  { id: 'groups', kinds: ['cluster', 'stack'] },
];

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function KindPicker({ value, kinds, onChange }: { value: ResourceKind; kinds: readonly ResourceKind[]; onChange: (kind: ResourceKind) => void }) {
  const t = useTranslator();
  const root = useRef<HTMLDivElement>(null);
  const shown = GROUPS.map((group) => ({ ...group, kinds: group.kinds.filter((kind) => kinds.includes(kind)) })).filter((group) => group.kinds.length);
  const order = shown.flatMap((group) => group.kinds);
  const onKey = (event: KeyboardEvent) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = order[(order.indexOf(value) + step + order.length) % order.length];
    onChange(next);
    root.current?.querySelector<HTMLButtonElement>(`[data-kind="${next}"]`)?.focus();
  };
  return (
    <div className="kind-picker" role="radiogroup" aria-label={t('resources.field.kind')} ref={root} onKeyDown={onKey}>
      {shown.map((group) => (
        <div key={group.id} className="kind-picker-group">
          {shown.length > 1 ? <span className="kind-picker-title">{t(`resources.kindGroup.${group.id}`)}</span> : null}
          <div className="kind-picker-items">
            {group.kinds.map((kind) => (
              <button key={kind} type="button" role="radio" aria-checked={kind === value} tabIndex={kind === value ? 0 : -1} data-kind={kind} className={cn('kind-choice', kind === value && 'is-on')} onClick={() => onChange(kind)}>
                <ResourceMark kind={kind} size={18} />
                <span>{t(`kind.${kind}`)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
