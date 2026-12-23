'use client';

import { useMemo, useState } from 'react';
import type { FlowDefinition, StepKind } from '@/core/botflow/model';
import { JUMPS } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { KIND_GROUPS, KIND_ICON, KIND_TONE, stepName, stepSnippet, targetName } from './bits';

export function StepPicker({ open, title, definition, current, skip, targets, onKind, onTarget, onClose }: { open: boolean; title: string; definition: FlowDefinition; current?: string; skip?: string; targets: boolean; onKind: (kind: StepKind) => void; onTarget: (to: string) => void; onClose: () => void }) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLocaleLowerCase();
  const close = () => {
    setQuery('');
    onClose();
  };
  const groups = useMemo(() => KIND_GROUPS.map((group) => ({ id: group.id, kinds: (group.kinds as readonly StepKind[]).filter((kind) => !wanted || `${t(`botflow.kind.${kind}`)} ${t(`botflow.kindHint.${kind}`)}`.toLocaleLowerCase().includes(wanted)) })).filter((group) => group.kinds.length), [t, wanted]);
  const steps = targets ? definition.steps.filter((step) => step.id !== skip && (!wanted || `${stepName(step, t)} ${stepSnippet(step, t)}`.toLocaleLowerCase().includes(wanted))) : [];
  const jumps = targets ? ['', ...JUMPS.filter((jump) => jump !== '@end')].filter((jump) => !wanted || targetName(definition, jump, t).toLocaleLowerCase().includes(wanted)) : [];
  return (
    <Modal open={open} onClose={close} title={title} size="lg" className="bf-picker">
      <div className="stack">
        <span className="bf-search">
          <Icon name="search" size={15} />
          <input className="input" autoFocus value={query} placeholder={t('botflow.picker.search')} aria-label={t('botflow.picker.search')} onChange={(event) => setQuery(event.target.value)} />
        </span>
        {groups.map((group) => (
          <section key={group.id}>
            <h4 className="bf-picker-title">{t(`botflow.group.${group.id}`)}</h4>
            <div className="bf-kinds">
              {group.kinds.map((kind) => (
                <button key={kind} type="button" className={cn('bf-kind', `is-${KIND_TONE[kind]}`)} onClick={() => (setQuery(''), onKind(kind))}>
                  <span className="bf-node-icon">
                    <Icon name={KIND_ICON[kind]} size={16} />
                  </span>
                  <span className="bf-node-text">
                    <strong>{t(`botflow.kind.${kind}`)}</strong>
                    <small>{t(`botflow.kindHint.${kind}`)}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {steps.length || jumps.length ? (
          <section>
            <h4 className="bf-picker-title">{t('botflow.picker.existing')}</h4>
            <div className="bf-goes">
              {jumps.map((jump) => (
                <button key={jump || 'end'} type="button" className={cn('chip-btn', jump === current && 'is-on')} onClick={() => (setQuery(''), onTarget(jump))}>
                  <Icon name="reply" size={11} />
                  {targetName(definition, jump, t)}
                </button>
              ))}
            </div>
            <div className="bf-kinds is-steps">
              {steps.map((step) => (
                <button key={step.id} type="button" className={cn('bf-kind', `is-${KIND_TONE[step.kind]}`, step.id === current && 'is-on')} onClick={() => (setQuery(''), onTarget(step.id))}>
                  <span className="bf-node-icon">
                    <Icon name={KIND_ICON[step.kind]} size={14} />
                  </span>
                  <span className="bf-node-text">
                    <strong>{stepName(step, t)}</strong>
                    <small>{stepSnippet(step, t)}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {!groups.length && !steps.length && !jumps.length ? <p className="muted small">{t('botflow.picker.nothing')}</p> : null}
      </div>
    </Modal>
  );
}
