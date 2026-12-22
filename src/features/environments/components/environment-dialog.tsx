'use client';

import { useState, useTransition } from 'react';
import type { Stage } from '@/core/environments/model';
import { STAGES } from '@/core/environments/model';
import type { EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteEnvironmentAction, saveEnvironmentAction } from '../actions';
import type { Flash } from './env-bits';
import { ErrorLine, StageDot } from './env-bits';

export function EnvironmentDialog({ data, environment, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView | null; onClose: () => void; onDone: (flash: Flash, key: string | null) => void }) {
  const t = useTranslator();
  const [name, setName] = useState(environment?.name ?? '');
  const [stage, setStage] = useState<Stage>(environment?.stage ?? (data.environments.length ? 'staging' : 'production'));
  const [description, setDescription] = useState(environment?.description ?? '');
  const [guarded, setGuarded] = useState(environment?.protected ?? false);
  const [revealable, setRevealable] = useState(environment?.revealable ?? false);
  const [storeId, setStoreId] = useState(environment?.storeId ?? '');
  const [removing, setRemoving] = useState(false);
  const [typed, setTyped] = useState('');
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();
  const lockedSecrets = !data.rights.secretsConfigure;
  const secrets = environment?.entries.filter((entry) => entry.kind === 'secret').length ?? 0;
  const movesStore = environment !== null && (environment.storeId ?? '') !== storeId && secrets > 0;

  const save = () =>
    start(async () => {
      setFailure(null);
      const outcome = await saveEnvironmentAction(data.project.id, environment?.id ?? null, { name, stage, description, protected: guarded, revealable, storeId: storeId || null });
      if ('error' in outcome) setFailure(outcome);
      else onDone({ tone: 'ok', text: outcome.moved ? t('env.moved', { count: outcome.moved }) : t(outcome.ok as MessageKey) }, outcome.key ?? null);
    });

  const remove = () =>
    start(async () => {
      if (!environment) return;
      setFailure(null);
      const outcome = await deleteEnvironmentAction(data.project.id, environment.id, typed);
      if (outcome && 'error' in outcome) setFailure(outcome);
      else onDone({ tone: 'ok', text: t('env.deleted') }, null);
    });

  return (
    <Modal
      open
      onClose={onClose}
      title={environment ? t('env.edit.title', { name: environment.name }) : t('env.new')}
      footer={
        <>
          {environment && !removing ? (
            <button type="button" className="btn btn-ghost env-foot-left" onClick={() => setRemoving(true)}>
              <Icon name="trash" size={15} />
              {t('env.delete.open')}
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          {removing ? (
            <button type="button" className="btn btn-danger" disabled={pending || typed.trim() !== environment?.name} onClick={remove}>
              {t('env.delete.confirm')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={pending || !name.trim()} onClick={save}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {environment ? t('common.save') : t('env.create')}
            </button>
          )}
        </>
      }
    >
      {removing && environment ? (
        <div className="stack">
          <Notice tone="crit">{t('env.delete.body', { name: environment.name, values: environment.entries.length + environment.hiddenSecrets, targets: environment.targets.length })}</Notice>
          <div className="field">
            <label htmlFor="env-delete-name">{t('env.delete.type', { name: environment.name })}</label>
            <input id="env-delete-name" className="input" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
          </div>
          <ErrorLine {...(failure ?? { error: null })} />
        </div>
      ) : (
        <div className="stack">
          <div className="field">
            <label htmlFor="env-name">{t('env.field.name')}</label>
            <input id="env-name" className="input" value={name} maxLength={60} autoFocus placeholder={t(`env.stage.${stage}`)} onChange={(event) => setName(event.target.value)} />
            {environment ? <span className="xs muted">{t('env.field.key', { key: environment.key })}</span> : null}
          </div>
          <div className="field">
            <span className="label">{t('env.field.stage')}</span>
            <div className="env-stages" role="radiogroup" aria-label={t('env.field.stage')}>
              {STAGES.map((item) => (
                <label key={item} className={cn('env-stage', item === stage && 'is-on')}>
                  <input
                    type="radio"
                    className="sr-only"
                    name="env-stage"
                    checked={item === stage}
                    onChange={() => {
                      if (!name.trim() || name === t(`env.stage.${stage}`)) setName(t(`env.stage.${item}`));
                      setStage(item);
                    }}
                  />
                  <StageDot stage={item} />
                  {t(`env.stage.${item}`)}
                </label>
              ))}
            </div>
            <span className="xs muted">{t(`env.stageHint.${stage}`)}</span>
          </div>
          <div className="field">
            <label htmlFor="env-description">{t('env.field.description')}</label>
            <input id="env-description" className="input" value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="env-store">{t('env.field.store')}</label>
            <SelectBox id="env-store" className="select" value={storeId} disabled={lockedSecrets} onChange={(event) => setStoreId(event.target.value)}>
              <option value="">{t('env.store.builtin')}</option>
              {data.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {`${store.name} · ${t(`env.store.kind.${store.kind}`)}`}
                </option>
              ))}
            </SelectBox>
            <span className="xs muted">{movesStore ? t('env.field.storeMoves', { count: secrets }) : t('env.field.storeHint')}</span>
          </div>
          <label className={cn('env-switch', lockedSecrets && 'is-disabled')}>
            <input type="checkbox" checked={guarded} disabled={lockedSecrets} onChange={(event) => setGuarded(event.target.checked)} />
            <span>
              <strong>{t('env.field.protected')}</strong>
              <span className="xs muted">{t('env.field.protectedHint')}</span>
            </span>
          </label>
          <label className={cn('env-switch', lockedSecrets && 'is-disabled')}>
            <input type="checkbox" checked={revealable} disabled={lockedSecrets} onChange={(event) => setRevealable(event.target.checked)} />
            <span>
              <strong>{t('env.field.revealable')}</strong>
              <span className="xs muted">{t('env.field.revealableHint')}</span>
            </span>
          </label>
          <ErrorLine {...(failure ?? { error: null })} />
        </div>
      )}
    </Modal>
  );
}
