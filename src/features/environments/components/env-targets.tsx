'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { EnvironmentView, EnvironmentsData, TargetView } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty } from '@/shared/ui/primitives';
import { deleteEnvTargetAction } from '../actions';
import { DeliveryDialog } from './delivery-dialog';
import type { Flash } from './env-bits';
import { ErrorLine, NameList, StateChip, TargetMark, useAgo } from './env-bits';
import { GithubRulesDialog } from './github-rules-dialog';
import { TargetDialog } from './target-dialog';

type Open = { kind: 'new' } | { kind: 'edit' | 'deliver' | 'rules'; target: TargetView } | null;

function carries(environment: EnvironmentView, target: TargetView): { variables: number; secrets: number } {
  const taken = environment.entries.filter((entry) => (target.takesAll || target.picked.includes(entry.key)) && (entry.kind === 'variable' || target.secrets));
  return { variables: taken.filter((entry) => entry.kind === 'variable').length, secrets: taken.filter((entry) => entry.kind === 'secret').length };
}

function TargetCard({ data, environment, target, onOpen, onFlash }: { data: EnvironmentsData; environment: EnvironmentView; target: TargetView; onOpen: (open: Open) => void; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const ago = useAgo();
  const counts = carries(environment, target);
  const mayLook = data.rights.operate && (!target.secrets || data.rights.secretsView);
  const mayEdit = data.rights.configure && (!target.secrets || data.rights.secretsConfigure);
  const behind = target.state === 'waiting' || target.state === 'new' || target.state === 'drift' || target.state === 'failed';
  return (
    <article className="panel env-target" data-state={target.state}>
      <header className="env-target-head">
        <span className="env-target-mark">
          <TargetMark kind={target.kind} size={20} />
        </span>
        <div className="grow">
          <h3 className="trunc">{target.name}</h3>
          <p className="xs muted break">
            {t(`env.target.${target.kind}`)} · {target.place}
          </p>
        </div>
        {target.busy ? <Chip tone="info">{t('env.target.busy')}</Chip> : <StateChip state={target.state} count={target.state === 'drift' ? target.drift.length : target.waiting.length} />}
      </header>
      <div className="env-target-body">
        <p className="small">
          {t('env.target.carries', { variables: counts.variables, secrets: counts.secrets })}
          {!target.secrets ? <span className="muted"> · {t('env.target.noSecrets')}</span> : null}
        </p>
        {target.waiting.length && target.state !== 'new' ? (
          <div className="env-target-line">
            <span className="xs muted">{t('env.target.waitingNames')}</span>
            <NameList names={target.waiting} max={5} />
          </div>
        ) : null}
        {target.drift.length ? (
          <div className="env-target-line">
            <span className="xs muted">{t('env.target.driftNames')}</span>
            <NameList names={target.drift} max={5} />
          </div>
        ) : null}
        {target.state === 'failed' && !target.busy ? <ErrorLine error={target.error ?? 'env.error.deliver'} /> : null}
        <p className="xs muted">
          {target.deliveredAt ? t('env.target.delivered', { time: ago(target.deliveredAt) }) : t('env.target.never')}
          {target.checkedAt ? ` · ${t('env.target.checked', { time: ago(target.checkedAt) })}` : ''}
        </p>
      </div>
      <footer className="env-target-foot">
        {mayLook ? (
          <button type="button" className={`btn btn-sm${behind ? ' btn-primary' : ''}`} disabled={target.busy} onClick={() => onOpen({ kind: 'deliver', target })}>
            <Icon name={target.busy ? 'refresh' : behind ? 'send' : 'search'} size={14} className={target.busy ? 'spin' : undefined} />
            {target.busy ? t('env.target.busy') : behind ? t('env.target.deliver') : t('env.target.check')}
          </button>
        ) : null}
        {mayEdit && target.kind === 'github' && target.config.scope === 'environment' ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen({ kind: 'rules', target })}>
            <Icon name="shield" size={14} />
            {t('env.github.rules')}
          </button>
        ) : null}
        {mayEdit ? (
          <button type="button" className="btn btn-sm btn-ghost env-foot-right" onClick={() => onOpen({ kind: 'edit', target })}>
            <Icon name="settings" size={14} />
            {t('common.edit')}
          </button>
        ) : null}
        {mayEdit ? (
          <ConfirmButton
            small
            variant="ghost"
            icon="trash"
            label={t('common.remove')}
            title={t('env.target.delete.title', { name: target.name })}
            body={t('env.target.delete.body', { place: target.place })}
            confirmLabel={t('env.target.delete.confirm')}
            onConfirm={async () => {
              const outcome = await deleteEnvTargetAction(data.project.id, target.id);
              if (outcome && 'error' in outcome && outcome.error) throw new Error(t(outcome.error as MessageKey));
              onFlash({ tone: 'ok', text: t('env.target.deleted') });
            }}
          />
        ) : null}
      </footer>
    </article>
  );
}

export function EnvTargets({ data, environment, onFlash }: { data: EnvironmentsData; environment: EnvironmentView; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const sending = environment.targets.some((target) => target.busy);
  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => router.refresh(), 4_000);
    return () => window.clearInterval(timer);
  }, [router, sending]);
  const close = () => setOpen(null);
  const done = (flash: Flash) => {
    close();
    onFlash(flash);
  };
  const waiting = environment.targets.filter((target) => target.state === 'waiting' || target.state === 'drift').length;
  const add = data.rights.configure ? (
    <button type="button" className="btn btn-primary" onClick={() => setOpen({ kind: 'new' })}>
      <Icon name="plus" size={15} />
      {t('env.target.new')}
    </button>
  ) : null;
  return (
    <>
      <div className="env-tools">
        <div className="env-tools-left">
          <p className="small muted">{t('env.target.lede', { name: environment.name })}</p>
          {waiting ? <Chip tone="info">{t('env.target.behind', { count: waiting })}</Chip> : null}
        </div>
        {environment.targets.length ? add : null}
      </div>
      {environment.targets.length ? (
        <div className="env-targets">
          {environment.targets.map((target) => (
            <TargetCard key={target.id} data={data} environment={environment} target={target} onOpen={setOpen} onFlash={onFlash} />
          ))}
        </div>
      ) : (
        <div className="panel">
          <Empty title={t('env.target.empty.title')} body={t('env.target.empty.body')} action={add} />
        </div>
      )}
      {open?.kind === 'new' ? <TargetDialog data={data} environment={environment} target={null} onClose={close} onDone={done} /> : null}
      {open?.kind === 'edit' ? <TargetDialog data={data} environment={environment} target={open.target} onClose={close} onDone={done} /> : null}
      {open?.kind === 'deliver' ? <DeliveryDialog data={data} environment={environment} target={open.target} onClose={close} onDone={done} /> : null}
      {open?.kind === 'rules' ? <GithubRulesDialog projectId={data.project.id} target={open.target} onClose={close} onDone={done} /> : null}
    </>
  );
}
