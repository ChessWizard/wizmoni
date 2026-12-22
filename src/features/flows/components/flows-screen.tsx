'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { FlowAction, FlowCondition, FlowTrigger } from '@/core/flows/types';
import { ROLLBACK_FROM_TRIGGER, isSloCondition } from '@/core/flows/types';
import type { FlowRunView } from '@/services/flows/history';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, LoadMore } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, PageHead, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteFlowAction, flowRunsAction, rotateFlowTokenAction, runFlowNowAction, setFlowFlagAction } from '../actions';

export interface FlowRow {
  id: string;
  name: string;
  enabled: boolean;
  dryRun: boolean;
  trigger: FlowTrigger | null;
  condition: FlowCondition | null;
  action: FlowAction | null;
  cooldownSec: number;
  token: string | null;
  lastRunAt: number | null;
  lastActedAt: number | null;
}

export type FlowRunRow = FlowRunView;

const OUTCOME_TONE = { SKIPPED: 'muted', DRY_RUN: 'info', ACTED: 'ok', FAILED: 'crit' } as const;

function RunNow({ flowId }: { flowId: string }) {
  const t = useTranslator();
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<string | null>(null);
  return (
    <span className="row" style={{ gap: 6 }}>
      <button
        type="button"
        className="btn btn-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const outcome = await runFlowNowAction(flowId);
            setResult(outcome ? `${outcome.outcome} · ${translateDynamic(locale, outcome.reasonKey, outcome.params, outcome.reasonKey)}` : t('flow.busy'));
          })
        }
      >
        {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="play" size={13} />}
        {t('flow.runNow')}
      </button>
      {result ? <span className="xs muted">{result}</span> : null}
    </span>
  );
}

export function FlowsScreen({
  project,
  flows,
  runs: firstRuns,
  runFilter,
  names,
  canOperate,
  canConfigure,
  publicBase,
}: {
  project: { id: string; slug: string };
  flows: FlowRow[];
  runs: PageOf<FlowRunRow>;
  runFilter: string | null;
  names: Record<string, string>;
  canOperate: boolean;
  canConfigure: boolean;
  publicBase: string;
}) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const paged = usePaged(firstRuns, (cursor) => flowRunsAction(project.id, { flowId: runFilter, cursor }));
  const runs = paged.items;
  const filterRuns = (flowId: string) => router.push(`/p/${project.slug}/flows${flowId ? `?flow=${encodeURIComponent(flowId)}` : ''}`, { scroll: false });
  const add = canConfigure ? <ButtonLink href={`/p/${project.slug}/flows/new`} variant="primary" icon="plus">{t('flow.create')}</ButtonLink> : null;

  const describeTrigger = (trigger: FlowTrigger | null) => {
    if (!trigger) return '—';
    if (trigger.type === 'interval') return t('flow.summary.interval', { every: format.duration(trigger.everySec) });
    if (trigger.type === 'finding') return t('flow.summary.finding', { count: trigger.ruleKeys.length || t('flow.summary.any'), severity: t(`severity.${trigger.minSeverity}`) });
    if (trigger.type === 'schedule') return t('flow.summary.schedule', { cron: trigger.cron, zone: trigger.timeZone });
    if (trigger.type === 'regression') return trigger.resourceIds.length ? t('flow.summary.regression', { targets: trigger.resourceIds.map((id) => names[id] ?? '?').join(', ') }) : t('flow.summary.regressionAny');
    if (trigger.type === 'deploy') return trigger.resourceIds.length ? t('flow.summary.deploy', { targets: trigger.resourceIds.map((id) => names[id] ?? '?').join(', ') }) : t('flow.summary.deployAny');
    return t('flow.summary.external');
  };
  const describeAction = (action: FlowAction | null) => {
    if (!action) return '—';
    switch (action.type) {
      case 'scale_fixed':
        return t('flow.summary.scaleFixed', { worker: names[action.workerId] ?? '?', instances: action.instances });
      case 'scale_auto':
        return t('flow.summary.scaleAuto', { worker: names[action.workerId] ?? '?', min: action.min, max: action.max, util: Math.round(action.targetUtilization * 100) });
      case 'notify':
        return t('flow.summary.notify', { message: action.message });
      case 'webhook':
        return t('flow.summary.webhook', { host: action.url.replace(/^https?:\/\//, '').split('/')[0] });
      case 'backup':
        return t('flow.summary.backup', { policy: names[action.policyId] ?? '?' });
      case 'resize':
        return t('flow.summary.resize', { worker: names[action.workerId] ?? '?', cpu: action.cpu, memory: action.memory });
      case 'pipeline':
        return t('flow.summary.pipeline', { workflow: action.workflow.split('/').pop() ?? action.workflow, repository: names[action.repositoryId] ?? '?', ref: action.ref ?? t('flow.summary.defaultRef') });
      case 'slo_limit':
        return t('flow.summary.sloLimit', { slo: names[action.sloId] ?? '?', factor: action.factor, min: action.min, max: action.max, window: Math.round(action.windowSec / 60) });
      case 'rollback':
        return action.linkId === ROLLBACK_FROM_TRIGGER ? t('flow.summary.rollbackTrigger') : t('flow.summary.rollback', { target: names[action.linkId] ?? '?' });
    }
  };

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.operate')} title={t('flows.title')} lede={t('flows.lede')} actions={add} />
      {flows.length === 0 ? (
        <div className="panel">
          <Empty title={t('flows.empty.title')} body={t('flows.empty.body')} action={add} />
        </div>
      ) : (
        <div className="grid cols-2">
          {flows.map((flow) => (
            <Panel
              key={flow.id}
              title={flow.name}
              icon="flows"
              actions={
                <>
                  <Chip tone={flow.enabled ? 'ok' : 'muted'}>{flow.enabled ? t('flow.on') : t('flow.off')}</Chip>
                  {flow.dryRun ? <Chip tone="info">{t('flow.dryRun')}</Chip> : <Chip tone="warn">{t('flow.live')}</Chip>}
                </>
              }
            >
              <div className="stack">
                <div className="row small">
                  <Icon name="clock" size={14} />
                  {describeTrigger(flow.trigger)}
                </div>
                {flow.condition ? (
                  <div className="row small">
                    <Icon name="filter" size={14} />
                    {isSloCondition(flow.condition) ? (
                      <span className="small">{t('flow.summary.sloGate', { slo: names[flow.condition.sloId] ?? '?', min: flow.condition.minRemainingPct })}</span>
                    ) : (
                      <span className="mono xs">
                        {names[flow.condition.resourceId] ?? '?'} · {flow.condition.metric} {flow.condition.op} {flow.condition.value}
                        {flow.condition.forSec ? ` (${format.duration(flow.condition.forSec)})` : ''}
                      </span>
                    )}
                  </div>
                ) : null}
                <div className="row small">
                  <Icon name="zap" size={14} />
                  {describeAction(flow.action)}
                </div>
                <div className="faint xs">
                  {flow.lastRunAt ? t('flow.lastRun', { ago: format.ago(flow.lastRunAt) }) : t('flow.neverRun')} · {flow.lastActedAt ? t('flow.lastActed', { ago: format.ago(flow.lastActedAt) }) : t('flow.neverActed')}
                </div>
                {flow.trigger?.type === 'external' && flow.token && canConfigure ? (
                  <details>
                    <summary className="small muted" style={{ cursor: 'pointer' }}>
                      {t('flow.external.show')}
                    </summary>
                    <div className="stack" style={{ marginTop: 8 }}>
                      <span className="hint">{t('flow.external.curl')}</span>
                      <CommandBlock command={`curl -X POST -H "x-wizmoni-token: ${flow.token}" ${publicBase}/api/flows/${flow.id}/trigger`} />
                      <span className="hint">{t('flow.external.scheduler')}</span>
                      <CommandBlock
                        command={`gcloud scheduler jobs create http wizmoni-${flow.id.slice(-8)} --location=<REGION> --schedule="*/5 * * * *" --http-method=POST --uri="${publicBase}/api/flows/${flow.id}/trigger" --headers="x-wizmoni-token=${flow.token}"`}
                      />
                      <span className="hint">{t('flow.external.cron')}</span>
                      <CommandBlock command={`*/5 * * * * curl -fsS -X POST -H "x-wizmoni-token: ${flow.token}" ${publicBase}/api/flows/${flow.id}/trigger >/dev/null`} />
                      <span className="hint">{t('flow.external.kubernetes')}</span>
                      <CommandBlock
                        command={`kubectl create cronjob wizmoni-${flow.id.slice(-8)} --image=curlimages/curl --schedule="*/5 * * * *" -- curl -fsS -X POST -H "x-wizmoni-token: ${flow.token}" ${publicBase}/api/flows/${flow.id}/trigger`}
                      />
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => rotateFlowTokenAction(flow.id)}>
                        <Icon name="key" size={13} />
                        {t('flow.external.rotate')}
                      </button>
                    </div>
                  </details>
                ) : null}
                <div className="row wrap">
                  {canOperate ? <RunNow flowId={flow.id} /> : null}
                  {canConfigure ? (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => setFlowFlagAction(flow.id, 'enabled', !flow.enabled)}>
                        <Icon name={flow.enabled ? 'stop' : 'play'} size={13} />
                        {flow.enabled ? t('flow.disable') : t('flow.enable')}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setFlowFlagAction(flow.id, 'dryRun', !flow.dryRun)}>
                        <Icon name="shield" size={13} />
                        {flow.dryRun ? t('flow.goLive') : t('flow.backToDry')}
                      </button>
                      <Link href={`/p/${project.slug}/flows/${flow.id}`} className="btn btn-sm btn-ghost">
                        <Icon name="settings" size={13} />
                        {t('common.edit')}
                      </Link>
                      <ConfirmButton
                        label=""
                        small
                        variant="ghost"
                        icon="trash"
                        title={t('flow.delete.title', { name: flow.name })}
                        body={t('flow.delete.body')}
                        confirmLabel={t('common.delete')}
                        onConfirm={() => deleteFlowAction(flow.id)}
                      />
                    </>
                  ) : null}
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}

      <Panel
        title={t('flows.runs')}
        icon="activity"
        actions={
          flows.length > 1 ? (
            <SelectBox className="select select-sm" aria-label={t('flows.runs.filter')} value={runFilter ?? ''} onChange={(event) => filterRuns(event.target.value)}>
              <option value="">{t('flows.runs.all')}</option>
              {flows.map((flow) => (
                <option key={flow.id} value={flow.id}>
                  {flow.name}
                </option>
              ))}
            </SelectBox>
          ) : null
        }
      >
        {runs.length === 0 ? (
          <div className="muted small">{t('flows.noRuns')}</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('flows.col.when')}</th>
                  <th>{t('flows.col.flow')}</th>
                  <th>{t('flows.col.outcome')}</th>
                  <th>{t('flows.col.reason')}</th>
                  <th>{t('flows.col.cause')}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td className="faint small">{format.dateTime(run.at)}</td>
                    <td>
                      <b>{run.flowName}</b>
                    </td>
                    <td>
                      <Chip tone={OUTCOME_TONE[run.outcome]}>{t(`flow.outcome.${run.outcome}` as MessageKey)}</Chip>
                    </td>
                    <td className="small">
                      {translateDynamic(locale, run.reasonKey, run.params, run.reasonKey)}
                      {run.error ? <div className="error-text xs">{run.error}</div> : null}
                    </td>
                    <td className="xs faint">{run.cause ? translateDynamic(locale, `flow.cause.${run.cause}`, undefined, run.cause) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMore shown={runs.length} next={paged.next} pending={paged.pending} error={paged.error} onMore={paged.loadMore} />
      </Panel>
    </div>
  );
}
