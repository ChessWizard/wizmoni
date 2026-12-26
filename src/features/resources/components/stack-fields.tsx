'use client';

import { useMemo, useState } from 'react';
import type { StackConfig, StackTemplate } from '@/core/resources/kinds';
import { STACK_TEMPLATES, UNSTACKABLE_KINDS } from '@/core/resources/kinds';
import { STACK_NEEDS, stackRole } from '@/core/stacks/derive';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { MemberCandidate } from './resource-form';

export function StackFields({
  value,
  onChange,
  own,
  candidates,
  members,
  onMembers,
}: {
  value: StackConfig;
  onChange: (patch: Partial<StackConfig>) => void;
  own: string | null;
  candidates: MemberCandidate[];
  members: string[];
  onMembers: (update: (current: string[]) => string[]) => void;
}) {
  const t = useTranslator();
  const [filter, setFilter] = useState('');
  const possible = useMemo(() => candidates.filter((candidate) => candidate.id !== own && !(UNSTACKABLE_KINDS as readonly string[]).includes(candidate.kind) && !candidate.clusterId), [candidates, own]);
  const roleOf = (candidate: MemberCandidate) => stackRole(value.template, { kind: candidate.kind as Parameters<typeof stackRole>[1]['kind'], memberKind: null, name: candidate.name });
  const text = filter.trim().toLowerCase();
  const shown = possible.filter((candidate) => members.includes(candidate.id) || !text || candidate.name.toLowerCase().includes(text) || t(`kind.${candidate.kind}`).toLowerCase().includes(text));
  const present = new Set(possible.filter((candidate) => members.includes(candidate.id)).map(roleOf));
  const missing = STACK_NEEDS[value.template].filter((role) => !present.has(role));
  return (
    <div className="form-grid">
      <div className="field full">
        <span className="label">{t('stack.field.template')}</span>
        <Segmented value={value.template} onChange={(template: StackTemplate) => onChange({ template })} options={STACK_TEMPLATES.map((template) => ({ value: template, label: t(`stack.template.${template}`) }))} />
        <span className="hint">{t(`stack.templateHint.${value.template}`)}</span>
      </div>
      <div className="field full">
        <div className="row spread wrap">
          <span className="label">{t('stack.field.members', { count: members.length })}</span>
          {possible.length > 8 ? <input className="input stack-filter" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('select.search')} aria-label={t('select.search')} /> : null}
        </div>
        {possible.length ? (
          <ul className="kind-review stack-members">
            {shown.map((candidate) => {
              const elsewhere = Boolean(candidate.stackId && candidate.stackId !== own);
              const on = members.includes(candidate.id);
              return (
                <li key={candidate.id} data-on={on}>
                  <label className={`check${elsewhere ? ' is-disabled' : ''}`}>
                    <input type="checkbox" disabled={elsewhere} checked={on} onChange={(event) => onMembers((current) => (event.target.checked ? [...current, candidate.id] : current.filter((id) => id !== candidate.id)))} />
                    <ResourceMark kind={candidate.kind} variant={candidate.variant} size={18} />
                    <span className="kind-review-name">
                      <strong className="break">{candidate.name}</strong>
                      <span className="xs muted">{elsewhere ? t('stack.field.inOther', { stack: candidate.stackName ?? '—' }) : t(`kind.${candidate.kind}`)}</span>
                    </span>
                  </label>
                  {on ? (
                    <div className="kind-review-change">
                      <Chip>{t(`stack.role.${roleOf(candidate)}`)}</Chip>
                      <label className="check xs">
                        <input type="checkbox" checked={!value.optional.includes(candidate.id)} onChange={(event) => onChange({ optional: event.target.checked ? value.optional.filter((id) => id !== candidate.id) : [...value.optional, candidate.id] })} />
                        {t('stack.field.required')}
                      </label>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <span className="hint">{t('stack.field.noCandidates')}</span>
        )}
        <span className="hint">{t('stack.field.membersHint')}</span>
        {members.length && missing.length ? <span className="hint warn-text">{t('stack.field.missing', { roles: missing.map((role) => t(`stack.role.${role}`)).join(', ') })}</span> : null}
      </div>
      <div className="field full">
        <label htmlFor="st-note">{t('stack.field.note')}</label>
        <input id="st-note" className="input" value={value.note} maxLength={200} onChange={(event) => onChange({ note: event.target.value })} />
      </div>
    </div>
  );
}
