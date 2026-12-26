'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { FlowDefinition } from '@/core/deployflow/model';
import type { Preflight } from '@/core/deployflow/preflight';
import type { ScheduleResult } from '@/core/deployflow/schedule';
import { CRON_PRESETS, MAX_SCHEDULE_LINKS, upcoming } from '@/core/deployflow/schedule';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowRow } from '@/services/deployflow/flows';
import type { ScheduleRow } from '@/services/deployflow/schedules';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Panel } from '@/shared/ui/primitives';
import { deleteScheduleAction, previewReleaseAction, saveScheduleAction } from '../actions';
import { FlowGraph, KIND_ICON } from './flow-graph';
import type { FlowCatalog } from './flow-parts';
import { IssueList, stepTarget, useIssueText } from './flow-parts';

const RESULT_TONE: Record<ScheduleResult, Tone> = { running: 'info', success: 'ok', failure: 'crit', cancelled: 'muted', skippedIncident: 'warn', skippedBusy: 'warn', blocked: 'crit', missed: 'warn', error: 'crit' };

interface Draft {
  name: string;
  mode: 'flow' | 'project';
  flowId: string;
  selection: string[];
  linkIds: string[];
  verify: boolean;
  timing: 'cron' | 'once';
  cron: string;
  runAt: string;
  timeZone: string;
  enabled: boolean;
  skipIfIncident: boolean;
}

function useWhen(): (at: number) => string {
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return (at) => new Date(at).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone });
}

function localInput(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function draftOf(row: ScheduleRow | null, flows: FlowRow[], zone: string, now: number): Draft {
  if (row) {
    return {
      name: row.name,
      mode: row.mode,
      flowId: row.flowId ?? flows[0]?.id ?? '',
      selection: row.selection,
      linkIds: row.linkIds,
      verify: row.verify,
      timing: row.cron ? 'cron' : 'once',
      cron: row.cron ?? CRON_PRESETS[0].cron,
      runAt: localInput(row.runAt ?? now + 3_600_000),
      timeZone: row.timeZone,
      enabled: row.enabled,
      skipIfIncident: row.skipIfIncident,
    };
  }
  return {
    name: '',
    mode: flows.length ? 'flow' : 'project',
    flowId: flows[0]?.id ?? '',
    selection: [],
    linkIds: [],
    verify: true,
    timing: 'cron',
    cron: CRON_PRESETS[0].cron,
    runAt: localInput(now + 3_600_000),
    timeZone: zone,
    enabled: true,
    skipIfIncident: true,
  };
}

function ReleasePreview({ projectId, linkIds, verify, catalog }: { projectId: string; linkIds: string[]; verify: boolean; catalog: FlowCatalog }) {
  const t = useTranslator();
  const [preview, setPreview] = useState<{ key: string; definition: FlowDefinition; preflight: Preflight } | null>(null);
  const key = `${linkIds.join(',')}|${verify}`;
  useEffect(() => {
    if (!linkIds.length) return;
    let live = true;
    const timer = setTimeout(() => {
      void previewReleaseAction(projectId, linkIds, verify).then((result) => {
        if (live && 'ok' in result) setPreview({ key, definition: result.definition, preflight: result.preflight });
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [projectId, linkIds, verify, key]);
  if (!linkIds.length) return <p className="small muted">{t('deployflow.schedule.pickTargets')}</p>;
  if (!preview || preview.key !== key) return <p className="small muted">{t('deployflow.preflight.checking')}</p>;
  return (
    <div className="stack-xs">
      <span className="hint">{t('deployflow.schedule.orderHint')}</span>
      <FlowGraph steps={preview.definition.steps} label={t('deployflow.schedule.order')} selected={null} info={(step) => ({ title: step.name, sub: stepTarget(step, catalog, (count) => t('deployflow.minutes', { count })), status: null, issue: null })} />
      <IssueList issues={preview.preflight.issues} steps={preview.definition.steps} />
    </div>
  );
}

function ScheduleEditor({ project, row, flows, catalog, open, onClose }: { project: { id: string; slug: string }; row: ScheduleRow | null; flows: FlowRow[]; catalog: FlowCatalog; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const when = useWhen();
  const issueText = useIssueText();
  const zone = useTimeZone();
  const now = useNow();
  const [draft, setDraft] = useState<Draft>(() => draftOf(row, flows, zone, now));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (changes: Partial<Draft>) => setDraft((current) => ({ ...current, ...changes }));
  const flow = flows.find((item) => item.id === draft.flowId) ?? null;
  const runAt = new Date(draft.runAt).getTime();
  const runs = useMemo(
    () => (draft.timing === 'cron' ? upcoming({ cron: draft.cron.trim(), runAt: null, timeZone: draft.timeZone, enabled: true, lastRunAt: null }, now, 3) : Number.isFinite(runAt) && runAt > now ? [runAt] : []),
    [draft.timing, draft.cron, draft.timeZone, runAt, now],
  );

  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveScheduleAction(project.id, row?.id ?? null, {
        name: draft.name,
        mode: draft.mode,
        flowId: draft.mode === 'flow' ? draft.flowId : null,
        selection: draft.mode === 'flow' ? draft.selection : [],
        linkIds: draft.mode === 'project' ? draft.linkIds : [],
        verify: draft.verify,
        timing: draft.timing,
        cron: draft.timing === 'cron' ? draft.cron.trim() : null,
        runAt: draft.timing === 'once' && Number.isFinite(runAt) ? runAt : null,
        timeZone: draft.timeZone.trim() || zone,
        enabled: draft.enabled,
        skipIfIncident: draft.skipIfIncident,
      });
      if ('error' in result) {
        setError(result.error);
        return;
      }
      onClose();
      router.refresh();
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={row ? t('deployflow.schedule.editTitle') : t('deployflow.schedule.newTitle')}
      footer={
        <>
          {row ? (
            <ConfirmButton
              variant="danger"
              icon="trash"
              label={t('common.delete')}
              title={t('deployflow.schedule.deleteTitle', { name: row.name })}
              body={t('deployflow.schedule.deleteBody')}
              confirmLabel={t('common.delete')}
              onConfirm={async () => {
                const result = await deleteScheduleAction(project.id, row.id);
                if ('error' in result) setError(result.error);
                else {
                  onClose();
                  router.refresh();
                }
              }}
            />
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !draft.name.trim() || (draft.mode === 'flow' ? !draft.flowId : !draft.linkIds.length) || !runs.length} onClick={save}>
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="schedule-name">{t('deployflow.schedule.name')}</label>
          <input id="schedule-name" className="input" value={draft.name} maxLength={80} placeholder={t('deployflow.schedule.namePlaceholder')} onChange={(event) => set({ name: event.target.value })} />
        </div>

        <div className="stack-xs">
          <span className="label">{t('deployflow.schedule.what')}</span>
          <Segmented
            value={draft.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: 'flow', label: t('deployflow.schedule.mode.flow') },
              { value: 'project', label: t('deployflow.schedule.mode.project') },
            ]}
          />
        </div>

        {draft.mode === 'flow' ? (
          flows.length ? (
            <div className="stack-xs">
              <SelectBox className="select" value={draft.flowId} aria-label={t('deployflow.schedule.flow')} onChange={(event) => set({ flowId: event.target.value, selection: [] })}>
                {flows.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectBox>
              {flow ? (
                <>
                  <span className="hint">{t('deployflow.schedule.partialHint')}</span>
                  <div className="check-grid">
                    {flow.outline.map((step) => {
                      const on = !draft.selection.length || draft.selection.includes(step.id);
                      return (
                        <label key={step.id} className="check">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={(event) => {
                              const base = draft.selection.length ? draft.selection : flow.outline.map((item) => item.id);
                              const next = event.target.checked ? [...new Set([...base, step.id])] : base.filter((id) => id !== step.id);
                              set({ selection: next.length === flow.outline.length ? [] : next });
                            }}
                          />
                          <Icon name={KIND_ICON[step.kind]} size={13} /> {step.name}
                        </label>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <p className="small muted">{t('deployflow.schedule.noFlows')}</p>
          )
        ) : (
          <div className="stack-xs">
            <span className="hint">{t('deployflow.schedule.projectHint')}</span>
            {catalog.links.length ? (
              <div className="check-grid">
                {catalog.links.map((link) => (
                  <label key={link.id} className="check">
                    <input
                      type="checkbox"
                      checked={draft.linkIds.includes(link.id)}
                      disabled={!draft.linkIds.includes(link.id) && draft.linkIds.length >= MAX_SCHEDULE_LINKS}
                      onChange={(event) => set({ linkIds: event.target.checked ? [...draft.linkIds, link.id] : draft.linkIds.filter((id) => id !== link.id) })}
                    />
                    {link.resourceName}
                    <span className="xs faint">
                      {link.repository}
                      {link.environment ? ` · ${link.environment}` : ''}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="small muted">{t('deployflow.editor.noLinks')}</p>
            )}
            <label className="check">
              <input type="checkbox" checked={draft.verify} onChange={(event) => set({ verify: event.target.checked })} />
              {t('deployflow.schedule.verify')}
            </label>
            <ReleasePreview projectId={project.id} linkIds={draft.linkIds} verify={draft.verify} catalog={catalog} />
          </div>
        )}

        <div className="stack-xs">
          <span className="label">{t('deployflow.schedule.when')}</span>
          <Segmented
            value={draft.timing}
            onChange={(timing) => set({ timing })}
            options={[
              { value: 'cron', label: t('deployflow.schedule.timing.cron') },
              { value: 'once', label: t('deployflow.schedule.timing.once') },
            ]}
          />
          {draft.timing === 'cron' ? (
            <>
              <div className="row wrap flow-presets">
                {CRON_PRESETS.map((preset) => (
                  <button key={preset.key} type="button" className={`chip chip-button${draft.cron.trim() === preset.cron ? ' is-on' : ''}`} onClick={() => set({ cron: preset.cron })}>
                    {t(`deployflow.schedule.preset.${preset.key}`)}
                  </button>
                ))}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="schedule-cron">{t('deployflow.schedule.cron')}</label>
                  <input id="schedule-cron" className="input mono" value={draft.cron} onChange={(event) => set({ cron: event.target.value })} placeholder="0 2 * * *" />
                </div>
                <div className="field">
                  <label htmlFor="schedule-zone">{t('deployflow.schedule.timeZone')}</label>
                  <input id="schedule-zone" className="input mono" value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value })} placeholder={zone} />
                </div>
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="schedule-at">{t('deployflow.schedule.runAt')}</label>
              <input id="schedule-at" className="input" type="datetime-local" value={draft.runAt} onChange={(event) => set({ runAt: event.target.value })} />
              <span className="hint">{t('deployflow.schedule.runAtHint', { zone })}</span>
            </div>
          )}
          <span className={runs.length ? 'hint' : 'error-text'}>{runs.length ? t('deployflow.schedule.next', { runs: runs.map((at) => when(at)).join(' · ') }) : t('deployflow.schedule.never')}</span>
        </div>

        <div className="stack-xs">
          <label className="check">
            <input type="checkbox" checked={draft.skipIfIncident} onChange={(event) => set({ skipIfIncident: event.target.checked })} />
            {t('deployflow.schedule.skipIfIncident')}
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
            {t('deployflow.schedule.enabled')}
          </label>
          <span className="hint">{t('deployflow.schedule.safetyHint')}</span>
        </div>
        {error ? <div className="notice crit small">{issueText({ key: error })}</div> : null}
      </div>
    </Modal>
  );
}

export function SchedulesPanel({ project, schedules, flows, catalog }: { project: { id: string; slug: string }; schedules: ScheduleRow[]; flows: FlowRow[]; catalog: FlowCatalog }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const when = useWhen();
  const [editing, setEditing] = useState<{ row: ScheduleRow | null } | null>(null);
  const base = `/p/${project.slug}/delivery?tab=flows`;
  return (
    <Panel
      title={t('deployflow.schedule.title')}
      icon="calendar"
      actions={
        allowed('delivery.deployFlows.manage') ? (
          <button type="button" className="btn btn-sm" onClick={() => setEditing({ row: null })}>
            <Icon name="plus" size={13} /> {t('deployflow.schedule.new')}
          </button>
        ) : null
      }
    >
      {schedules.length ? (
        <div className="flow-list">
          {schedules.map((row) => (
            <div key={row.id} className="flow-list-item">
              <div className="row spread">
                <strong className="small">{row.name}</strong>
                <div className="row">
                  {!row.enabled ? <Chip tone="muted">{t('deployflow.schedule.off')}</Chip> : null}
                  {allowed('delivery.deployFlows.manage') ? (
                    <button type="button" className="icon-btn" aria-label={t('common.edit')} onClick={() => setEditing({ row })}>
                      <Icon name="edit" size={13} />
                    </button>
                  ) : null}
                </div>
              </div>
              <span className="xs faint">
                {row.mode === 'flow' ? (row.flowName ?? '—') : t('deployflow.schedule.projectRelease', { count: row.targets.length })}
                {row.selection.length ? ` · ${t('deployflow.runs.partial')}` : ''}
                {' · '}
                {row.cron ? (
                  <span className="mono">
                    {row.cron} {row.timeZone}
                  </span>
                ) : (
                  t('deployflow.schedule.onceAt', { at: row.runAt ? when(row.runAt) : '—' })
                )}
              </span>
              <span className="xs">{row.nextRunAt ? t('deployflow.schedule.nextAt', { at: when(row.nextRunAt) }) : t('deployflow.schedule.noNext')}</span>
              {row.lastResult ? (
                <span className="row xs">
                  <Chip tone={RESULT_TONE[row.lastResult]}>{t(`deployflow.schedule.result.${row.lastResult}`)}</Chip>
                  {row.lastRunAt ? <span className="faint">{when(row.lastRunAt)}</span> : null}
                  {row.lastRunId ? (
                    <Link href={`${base}${row.flowId ? `&flow=${row.flowId}` : ''}&run=${row.lastRunId}`}>{t('deployflow.schedule.openRun')}</Link>
                  ) : null}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="small muted">{t('deployflow.schedule.empty')}</p>
      )}
      {editing ? <ScheduleEditor key={editing.row?.id ?? 'new'} project={project} row={editing.row} flows={flows} catalog={catalog} open onClose={() => setEditing(null)} /> : null}
    </Panel>
  );
}
