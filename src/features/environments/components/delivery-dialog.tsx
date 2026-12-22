'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import type { EntryType } from '@/core/environments/model';
import { ENTRY_TYPES, kindOf } from '@/core/environments/model';
import type { PlannedChange } from '@/core/environments/plan';
import type { FoundValue, TargetPreview } from '@/services/environments/deliver';
import type { EnvironmentView, EnvironmentsData, TargetView } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { adoptValuesAction, foundValuesAction, previewTargetAction } from '../actions';
import type { Flash } from './env-bits';
import { ApprovalFields, ErrorLine, NameList, SubmitButton, TargetMark, useChange } from './env-bits';

type Loaded = { preview: TargetPreview; warnings: string[]; containers: string[] };
const MARK = { add: '+', change: '~', remove: '−', same: '=' } as const;

function ChangeRow({ change, notes }: { change: PlannedChange; notes: string[] }) {
  const t = useTranslator();
  return (
    <li className="env-change" data-action={change.action}>
      <span className="env-change-mark" aria-label={t(`env.action.${change.action}`)}>
        {MARK[change.action]}
      </span>
      <span className="env-change-text">
        <span className="mono small break">{change.name}</span>
        <span className="xs muted">
          {change.reason ? t(`env.reason.${change.reason}`) : ''}
          {change.version ? ` · v${change.version}` : ''}
        </span>
        {notes.map((note) => (
          <span key={note} className="xs env-change-note">
            {t(`env.note.${note}` as MessageKey)}
          </span>
        ))}
      </span>
      <Chip>{t(`env.kind.${change.kind}`)}</Chip>
    </li>
  );
}

function Adopt({ data, target, onDone }: { data: EnvironmentsData; target: TargetView; onDone: (names: string[]) => void }) {
  const t = useTranslator();
  const [found, setFound] = useState<FoundValue[] | null>(null);
  const [types, setTypes] = useState<Record<string, EntryType>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void foundValuesAction(data.project.id, target.id).then((outcome) => {
      if (!live) return;
      if ('error' in outcome) setFailure(outcome);
      else setFound(outcome.values.filter((item) => !item.known));
    });
    return () => {
      live = false;
    };
  }, [data.project.id, target.id]);
  const rows = (found ?? []).map((item) => ({ ...item, type: types[item.name] ?? item.type }));
  const picks = rows.filter((row) => row.readable && !skipped[row.name]);
  const unreadable = rows.filter((row) => !row.readable);
  return (
    <div className="env-adopt">
      <p className="small muted">{t('env.adopt.lede')}</p>
      {found === null && !failure ? <p className="small muted">{t('common.loading')}</p> : null}
      <ul className="env-import">
        {rows
          .filter((row) => row.readable)
          .map((row) => (
            <li key={row.name} className={cn(skipped[row.name] && 'is-off')}>
              <input type="checkbox" checked={!skipped[row.name]} aria-label={row.name} onChange={(event) => setSkipped((current) => ({ ...current, [row.name]: !event.target.checked }))} />
              <span className="mono small break env-import-text">{row.name}</span>
              <SelectBox className="select select-sm" aria-label={t('env.entry.type')} value={row.type} onChange={(event) => setTypes((current) => ({ ...current, [row.name]: event.target.value as EntryType }))}>
                {ENTRY_TYPES.map((type) => (
                  <option key={type} value={type} disabled={kindOf(type) === 'secret' ? !target.secrets || !data.rights.secretsOperate : false}>
                    {t(`env.type.${type}`)}
                  </option>
                ))}
              </SelectBox>
            </li>
          ))}
      </ul>
      {unreadable.length ? (
        <p className="xs muted">
          {t('env.adopt.unreadable')} <NameList names={unreadable.map((row) => row.name)} />
        </p>
      ) : null}
      <ErrorLine {...(failure ?? { error: null })} />
      <button
        type="button"
        className="btn btn-sm btn-primary"
        disabled={!picks.length || pending}
        onClick={() =>
          start(async () => {
            const outcome = await adoptValuesAction(
              data.project.id,
              target.id,
              picks.map((row) => ({ name: row.name, type: row.type })),
            );
            if ('error' in outcome) setFailure(outcome);
            else onDone(outcome.names);
          })
        }
      >
        {t('env.adopt.submit', { count: picks.length })}
      </button>
    </div>
  );
}

export function DeliveryDialog({ data, environment, target, readOnly = false, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; target: TargetView; readOnly?: boolean; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [showSame, setShowSame] = useState(false);
  const change = useChange(data, environment, onDone);
  const load = useCallback(async () => {
    setFailure(null);
    setLoaded(null);
    const outcome = await previewTargetAction(data.project.id, target.id);
    if ('error' in outcome) setFailure(outcome);
    else setLoaded(outcome);
  }, [data.project.id, target.id]);
  useEffect(() => {
    let live = true;
    void previewTargetAction(data.project.id, target.id).then((outcome) => {
      if (!live) return;
      if ('error' in outcome) setFailure(outcome);
      else setLoaded(outcome);
    });
    return () => {
      live = false;
    };
  }, [data.project.id, target.id]);
  const plan = loaded?.preview;
  const count = (action: PlannedChange['action']) => plan?.changes.filter((item) => item.action === action).length ?? 0;
  const pending = plan?.changes.filter((item) => item.action !== 'same') ?? [];
  const blocked = plan?.notes.filter((note) => note.blocked && pending.some((item) => item.name === note.name)) ?? [];
  const notesOf = (name: string) => plan?.notes.find((note) => note.name === name)?.notes ?? [];
  const mayDeliver = !readOnly && data.rights.operate && (!target.secrets || data.rights.secretsOperate) && (!target.runtime || data.rights.runtime);
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={
        <span className="row">
          <TargetMark kind={target.kind} />
          {t('env.deliver.title', { target: target.name })}
        </span>
      }
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.close')}
          </button>
          {mayDeliver && pending.length ? (
            <SubmitButton pending={change.pending} disabled={blocked.length > 0} asks={change.asks} icon="send" onClick={() => change.run({ op: 'deliver', targetId: target.id })}>
              {t('env.deliver.submit', { count: pending.length })}
            </SubmitButton>
          ) : null}
        </>
      }
    >
      <div className="stack">
        <p className="xs muted mono break">{target.place}</p>
        {!loaded && !failure ? (
          <p className="row small muted">
            <Icon name="refresh" size={14} className="spin" />
            {t('env.deliver.reading')}
          </p>
        ) : null}
        <ErrorLine {...(failure ?? { error: null })} />
        {failure ? (
          <button type="button" className="btn btn-sm" onClick={() => void load()}>
            {t('common.retry')}
          </button>
        ) : null}
        {plan ? (
          <>
            <div className="env-plan-sum">
              {(['add', 'change', 'remove', 'same'] as const).map((action) => (
                <span key={action} data-action={action}>
                  <strong>{count(action)}</strong> {t(`env.sum.${action}`)}
                </span>
              ))}
            </div>
            {!plan.exists ? <Notice tone="info">{t('env.deliver.creates', { place: target.place })}</Notice> : null}
            {plan.restarts ? (
              <Notice tone="warn">
                {loaded.containers.length ? t('env.deliver.restartsNames', { names: loaded.containers.join(', ') }) : t('env.deliver.restarts')}
                {loaded.containers.length && !loaded.warnings.includes('env.warning.autoRemove') ? ` ${t('env.deliver.comesBack')}` : null}
              </Notice>
            ) : null}
            {loaded.warnings.map((warning) => (
              <Notice key={warning} tone="warn">
                {t(warning as MessageKey)}
              </Notice>
            ))}
            {plan.shadowed.length ? (
              <Notice tone="warn">
                {t('env.warning.shadowed')} <NameList names={plan.shadowed} />
              </Notice>
            ) : null}
            {pending.length ? (
              <ul className="env-changes">
                {pending.map((item) => (
                  <ChangeRow key={`${item.kind}:${item.name}`} change={item} notes={notesOf(item.name)} />
                ))}
              </ul>
            ) : (
              <Notice tone="ok">{t('env.deliver.nothing')}</Notice>
            )}
            {count('same') ? (
              <button type="button" className="link-btn" onClick={() => setShowSame((current) => !current)}>
                {showSame ? t('env.deliver.hideSame') : t('env.deliver.showSame', { count: count('same') })}
              </button>
            ) : null}
            {showSame ? <NameList names={plan.changes.filter((item) => item.action === 'same').map((item) => item.name)} max={200} /> : null}
            {plan.unmanaged.length ? (
              <div className="env-unmanaged">
                <div className="row spread wrap">
                  <p className="small">{t('env.deliver.unmanaged', { count: plan.unmanaged.length })}</p>
                  {!readOnly && data.rights.operate && data.rights.secretsView && !environment.protected ? (
                    <button type="button" className="btn btn-sm" onClick={() => setAdopting((current) => !current)}>
                      <Icon name="download" size={14} />
                      {t('env.adopt.open')}
                    </button>
                  ) : null}
                </div>
                {adopting ? (
                  <Adopt data={data} target={target} onDone={(names) => onDone({ tone: 'ok', text: t('env.adopt.done', { count: names.length }) })} />
                ) : (
                  <NameList names={plan.unmanaged.map((item) => item.name)} max={12} />
                )}
              </div>
            ) : null}
            {pending.length && mayDeliver ? <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} /> : null}
            {pending.length && !mayDeliver && !readOnly ? <p className="small muted">{t('env.deliver.noRight')}</p> : null}
            <ErrorLine {...(change.failure ?? { error: null })} />
          </>
        ) : null}
      </div>
    </Modal>
  );
}
