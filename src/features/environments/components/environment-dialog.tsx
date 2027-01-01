'use client';

import { useState } from 'react';
import type { Stage } from '@/core/environments/model';
import { STAGES, stageOf } from '@/core/environments/model';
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
import { CopySecrets, ErrorLine, StageDot, useCall } from './env-bits';

export function EnvironmentDialog({ data, environment, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView | null; onClose: () => void; onDone: (flash: Flash, key: string | null) => void }) {
  const t = useTranslator();
  const [name, setName] = useState(environment?.name ?? '');
  const usual: Stage = data.environments.length ? 'staging' : 'production';
  const [stage, setStage] = useState<Stage>(environment?.stage ?? usual);
  const [staged, setStaged] = useState(environment !== null);
  const [description, setDescription] = useState(environment?.description ?? '');
  const [guarded, setGuarded] = useState(environment?.protected ?? false);
  const [revealable, setRevealable] = useState(environment?.revealable ?? false);
  const [storeId, setStoreId] = useState(environment?.storeId ?? '');
  const [removing, setRemoving] = useState(false);
  const [typed, setTyped] = useState('');
  const [from, setFrom] = useState('');
  const [withSecrets, setWithSecrets] = useState(false);
  const { pending, failure, setFailure, call } = useCall();
  const sources = !environment && (data.rights.values || data.rights.secretValues) ? data.environments.filter((item) => item.entries.length) : [];
  const source = sources.find((item) => item.id === from) ?? null;
  const lockedSecrets = !data.rights.protect;
  const secrets = environment?.entries.filter((entry) => entry.kind === 'secret').length ?? 0;
  const movesStore = environment !== null && (environment.storeId ?? '') !== storeId && secrets > 0;

  const rename = (next: string) => {
    setName(next);
    if (!staged) setStage(stageOf(next) ?? usual);
  };

  const save = () =>
    call(
      () => saveEnvironmentAction(data.project.id, environment?.id ?? null, { name, stage, description, protected: guarded, revealable, storeId: storeId || null }, source ? { from: source.id, secrets: withSecrets } : null),
      ({ ok, key, moved, copied, waiting, copyFailure }) => {
        const said = copied !== undefined ? t(waiting ? 'env.created.waiting' : 'env.created.filled', { count: copied, waiting: waiting ?? 0 }) : moved ? t('env.moved', { count: moved }) : t(ok as MessageKey);
        onDone(copyFailure ? { tone: 'warn', text: t('env.created.notFilled', { reason: [t(copyFailure.error as MessageKey), copyFailure.detail].filter(Boolean).join(' · ') }) } : { tone: 'ok', text: said }, key ?? null);
      },
    );

  const remove = () => {
    if (!environment) return;
    call(
      () => deleteEnvironmentAction(data.project.id, environment.id, typed),
      () => onDone({ tone: 'ok', text: t('env.deleted') }, null),
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={environment ? t('env.edit.title', { name: environment.name }) : t('env.new')}
      footer={
        <>
          {environment && !removing ? (
            <button
              type="button"
              className="btn btn-ghost env-foot-left"
              onClick={() => {
                setFailure(null);
                setRemoving(true);
              }}
            >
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
            <input id="env-name" className="input" value={name} maxLength={60} autoFocus placeholder={t(`env.stage.${stage}`)} onChange={(event) => rename(event.target.value)} />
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
                      setStaged(true);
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
          {sources.length ? (
            <div className="field">
              <label htmlFor="env-from">{t('env.field.from')}</label>
              <SelectBox
                id="env-from"
                className="select"
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setWithSecrets(false);
                }}
              >
                <option value="">{t('env.from.empty')}</option>
                {sources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {t('env.from.copy', { name: item.name })}
                  </option>
                ))}
              </SelectBox>
              {source ? <span className="xs muted">{withSecrets ? t('env.from.hintAll', { name: source.name }) : t('env.from.hint', { name: source.name })}</span> : null}
            </div>
          ) : null}
          <CopySecrets rights={data.rights} source={source} on={withSecrets} onChange={setWithSecrets} />
          <div className="field">
            <label htmlFor="env-store">{t('env.field.store')}</label>
            <SelectBox id="env-store" className="select" value={storeId} disabled={!data.rights.stores} onChange={(event) => setStoreId(event.target.value)}>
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
