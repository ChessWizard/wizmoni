'use client';

import { useEffect, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { EntryType, Stage, TargetKind } from '@/core/environments/model';
import type { TargetState } from '@/core/environments/plan';
import type { EnvChange } from '@/services/environments/requests';
import type { EntryView, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { Failure } from '@/shared/lib/reach';
import { isFailure, reach } from '@/shared/lib/reach';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import type { Tech } from '@/shared/ui/tech-logos';
import { TechLogo } from '@/shared/ui/tech-logos';
import { changeEnvironmentAction } from '../actions';
import { mayCopySecrets } from '../bring';

export const TYPE_ICON: Record<EntryType, IconName> = { config: 'settings', password: 'lock', connection: 'database', token: 'key', signing: 'edit', certificate: 'shield', ci: 'rocket' };

export function needsAttention(entry: EntryView): boolean {
  return entry.version === 0 || entry.warnings.length > 0 || entry.age !== 'fresh';
}

type Answer<T> = Exclude<T, { error: string }>;

/** One question to the server at a time: a refusal and an answer that never came both end up beside the form. */
export function useCall() {
  const [pending, start] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(null);
  const call = <T,>(ask: () => Promise<T>, done: (answer: Answer<T>) => void) =>
    start(async () => {
      setFailure(null);
      const answer = await reach(ask);
      if (isFailure(answer)) setFailure(answer);
      else done(answer as Answer<T>);
    });
  return { pending, failure, setFailure, call };
}

/** For a question that names its own button, such as a deletion: a refusal becomes the text beside that button. */
export function useDemand() {
  const t = useTranslator();
  return async <T,>(ask: () => Promise<T>): Promise<Answer<T>> => {
    const answer = await reach(ask);
    if (isFailure(answer)) throw new Error(`${t(answer.error as MessageKey)}${answer.detail ? ` · ${answer.detail}` : ''}`);
    return answer as Answer<T>;
  };
}

/** Asks the server once when it opens, and again when told to or when the turn changes. */
export function useAsked<T extends object>(ask: () => Promise<T>, turn: string | number = 0) {
  const [round, setRound] = useState(0);
  const [held, setHeld] = useState<{ answer: Answer<T> | null; failure: Failure | null }>({ answer: null, failure: null });
  useEffect(() => {
    let live = true;
    void reach(ask).then((answer) => {
      if (live) setHeld((now) => (isFailure(answer) ? { ...now, failure: answer } : { answer: answer as Answer<T>, failure: null }));
    });
    return () => {
      live = false;
    };
  }, [ask, turn, round]);
  const again = () => {
    setHeld((now) => ({ ...now, failure: null }));
    setRound((count) => count + 1);
  };
  return { ...held, again };
}

const TARGET_ICON: Partial<Record<TargetKind, IconName>> = { env_file: 'terminal', customer_server: 'server' };
const TARGET_TECH: Partial<Record<TargetKind, Tech>> = { github: 'github', gitlab: 'gitlab', cloud_run: 'gcp', aws_ecs: 'aws', aws_lambda: 'aws', azure_container_app: 'azure', azure_app_service: 'azure', kubernetes: 'kubernetes', docker: 'docker' };

export function useAgo(): (at: number) => string {
  const t = useTranslator();
  const format = useFormat();
  return (at) => t('delivery.ago', { time: format.ago(at) });
}

export function TargetMark({ kind, size = 18 }: { kind: TargetKind; size?: number }) {
  const tech = TARGET_TECH[kind];
  return tech ? <TechLogo tech={tech} size={size} /> : <Icon name={TARGET_ICON[kind] ?? 'terminal'} size={size} />;
}

export function StageDot({ stage }: { stage: Stage }) {
  return <span className="stage-dot" data-stage={stage} aria-hidden="true" />;
}

export function StageChip({ stage }: { stage: Stage }) {
  const t = useTranslator();
  return (
    <span className="chip stage-chip">
      <StageDot stage={stage} />
      {t(`env.stage.${stage}`)}
    </span>
  );
}

const STATE_TONE: Record<TargetState, Tone> = { new: 'muted', synced: 'ok', waiting: 'info', drift: 'warn', failed: 'crit' };

export function StateChip({ state, count }: { state: TargetState; count?: number }) {
  const t = useTranslator();
  return <Chip tone={STATE_TONE[state]}>{state === 'waiting' ? t('env.state.waiting', { count: count ?? 0 }) : state === 'drift' ? t('env.state.drift', { count: count ?? 0 }) : t(`env.state.${state}`)}</Chip>;
}

export function ErrorLine({ error, detail }: { error: string | null | undefined; detail?: string | null }) {
  const t = useTranslator();
  if (!error) return null;
  const [key, ...rest] = error.split('|');
  const more = detail ?? (rest.length ? rest.join('|') : null);
  return (
    <div className="error-text small" role="alert">
      {t(key as MessageKey)}
      {more ? <span className="mono xs break"> · {more}</span> : null}
    </div>
  );
}

export interface ChangeOptions {
  note: string;
  direct: boolean;
}

export const NO_OPTIONS: ChangeOptions = { note: '', direct: false };

export function ApprovalFields({ environment, owner, value, onChange }: { environment: EnvironmentView; owner: boolean; value: ChangeOptions; onChange: (value: ChangeOptions) => void }) {
  const t = useTranslator();
  if (!environment.protected) return null;
  return (
    <div className="env-approval">
      <div className="row top">
        <Icon name="lock" size={15} />
        <p className="small">{value.direct ? t('env.approval.directLede') : t('env.approval.lede', { name: environment.name })}</p>
      </div>
      <div className="field">
        <label htmlFor="env-approval-note">{value.direct ? t('env.approval.reason') : t('env.approval.note')}</label>
        <input id="env-approval-note" className="input" value={value.note} maxLength={500} onChange={(event) => onChange({ ...value, note: event.target.value })} placeholder={t('env.approval.notePlaceholder')} />
      </div>
      {owner ? (
        <label className="check">
          <input type="checkbox" checked={value.direct} onChange={(event) => onChange({ ...value, direct: event.target.checked })} />
          {t('env.approval.direct')}
        </label>
      ) : null}
    </div>
  );
}

/** Secrets leave another environment with their values only when this is on; the hint says why it may be closed. */
export function CopySecrets({ rights, source, on, onChange }: { rights: EnvironmentsData['rights']; source: EnvironmentView | null; on: boolean; onChange: (on: boolean) => void }) {
  const t = useTranslator();
  if (!source || !rights.secretValues || !source.entries.some((entry) => entry.kind === 'secret' && entry.version > 0)) return null;
  const open = mayCopySecrets(rights, source);
  return (
    <label className={cn('env-switch', !open && 'is-disabled')}>
      <input type="checkbox" checked={on} disabled={!open} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <strong>{t('env.copy.secrets')}</strong>
        <span className="xs muted">{open ? t('env.copy.secretsHint') : t('env.copy.secretsLocked', { name: source.name })}</span>
      </span>
    </label>
  );
}

export type Flash = { tone: 'ok' | 'info' | 'warn'; text: string } | null;

export function useChange(data: EnvironmentsData, environment: EnvironmentView, onDone: (flash: Flash) => void) {
  const t = useTranslator();
  const { pending, failure, setFailure, call } = useCall();
  const [options, setOptions] = useState<ChangeOptions>(NO_OPTIONS);
  const run = (change: EnvChange) =>
    call(
      () => changeEnvironmentAction(data.project.id, environment.id, change, options),
      (outcome) => {
        if ('requested' in outcome) onDone({ tone: 'info', text: t('env.requested') });
        else onDone({ tone: outcome.ok === 'env.delivering' ? 'info' : 'ok', text: t(outcome.ok as MessageKey, { count: outcome.names.length }) });
        setOptions(NO_OPTIONS);
      },
    );
  const asks = environment.protected && !options.direct;
  return { pending, failure, setFailure, options, setOptions, run, asks };
}

export function SubmitButton({ pending, disabled, asks, icon, children, onClick }: { pending: boolean; disabled?: boolean; asks?: boolean; icon?: IconName; children: ReactNode; onClick: () => void }) {
  const t = useTranslator();
  return (
    <button type="button" className="btn btn-primary" disabled={pending || disabled} onClick={onClick}>
      {pending ? <Icon name="refresh" size={14} className="spin" /> : icon ? <Icon name={asks ? 'send' : icon} size={15} /> : null}
      {asks ? t('env.approval.ask') : children}
    </button>
  );
}

export function NameList({ names, max = 6 }: { names: readonly string[]; max?: number }) {
  const t = useTranslator();
  const more = names.length - max;
  return (
    <span className="env-names">
      {names.slice(0, max).map((name) => (
        <code key={name} className="env-name">
          {name}
        </code>
      ))}
      {more > 0 ? (
        <span className="xs muted" title={names.slice(max).join(', ')}>
          {t('env.more', { count: more })}
        </span>
      ) : null}
    </span>
  );
}
