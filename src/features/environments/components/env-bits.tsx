'use client';

import { useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { EntryType, Stage, TargetKind } from '@/core/environments/model';
import type { TargetState } from '@/core/environments/plan';
import type { EnvChange } from '@/services/environments/requests';
import type { EntryView, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import type { Tech } from '@/shared/ui/tech-logos';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { ChangeOutcome } from '../actions';
import { changeEnvironmentAction } from '../actions';

export const TYPE_ICON: Record<EntryType, IconName> = { config: 'settings', password: 'lock', connection: 'database', token: 'key', signing: 'edit', certificate: 'shield', ci: 'rocket' };

export function needsAttention(entry: EntryView): boolean {
  return entry.warnings.length > 0 || entry.age !== 'fresh';
}

const TARGET_ICON: Partial<Record<TargetKind, IconName>> = { env_file: 'terminal', customer_server: 'server' };
const TARGET_TECH: Partial<Record<TargetKind, Tech>> = { github: 'github', gitlab: 'gitlab', cloud_run: 'gcp', kubernetes: 'kubernetes', docker: 'docker' };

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

export type Flash = { tone: 'ok' | 'info' | 'warn'; text: string } | null;

export function useChange(data: EnvironmentsData, environment: EnvironmentView, onDone: (flash: Flash) => void) {
  const t = useTranslator();
  const [pending, start] = useTransition();
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [options, setOptions] = useState<ChangeOptions>(NO_OPTIONS);
  const run = (change: EnvChange, chosen: ChangeOptions = options, done?: (outcome: Exclude<ChangeOutcome, { error: string }>) => void) =>
    start(async () => {
      setFailure(null);
      const outcome = await changeEnvironmentAction(data.project.id, environment.id, change, chosen);
      if ('error' in outcome) {
        setFailure(outcome);
        return;
      }
      if ('requested' in outcome) onDone({ tone: 'info', text: t('env.requested') });
      else onDone({ tone: outcome.ok === 'env.delivering' ? 'info' : 'ok', text: t(outcome.ok as MessageKey) });
      setOptions(NO_OPTIONS);
      done?.(outcome);
    });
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
