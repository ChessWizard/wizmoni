'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Condition, ConditionOp, Fault } from '@/core/planning/chaos';
import type { PlanningSettings } from '@/core/planning/forecast';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ExperimentRow, RunRow } from '@/services/planning/chaos';
import { runsOnPlatform } from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteExperimentAction, metricKeysAction, saveExperimentAction, setChaosEnabledAction, startRunAction, stopRunAction } from '../actions';
import { VerdictChip } from './shared';

type Resource = { id: string; name: string; kind: string; platform: string | null };

function ConditionsEditor({ project, resources, value, onChange, label, hint }: { project: { id: string }; resources: Resource[]; value: Condition[]; onChange: (next: Condition[]) => void; label: string; hint: string }) {
  const t = useTranslator();
  const [keys, setKeys] = useState<Record<string, string[]>>({});
  const load = async (resourceId: string) => {
    if (!resourceId || keys[resourceId]) return;
    const list = await metricKeysAction(project.id, resourceId);
    setKeys((current) => ({ ...current, [resourceId]: list }));
  };
  const patch = (index: number, change: Partial<Condition>) => onChange(value.map((item, position) => (position === index ? { ...item, ...change } : item)));
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="stack" style={{ gap: 6 }}>
        {value.map((condition, index) => (
          <div key={index} className="row wrap" style={{ gap: 6 }}>
            <SelectBox
              className="select"
              style={{ width: 170 }}
              value={condition.resourceId}
              onChange={(event) => {
                patch(index, { resourceId: event.target.value });
                void load(event.target.value);
              }}
            >
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
            <input className="input mono" style={{ width: 190 }} list={`keys-${condition.resourceId}`} value={condition.key} onFocus={() => void load(condition.resourceId)} onChange={(event) => patch(index, { key: event.target.value.trim() })} placeholder="api.error_pct" />
            <datalist id={`keys-${condition.resourceId}`}>
              {(keys[condition.resourceId] ?? []).map((key) => (
                <option key={key} value={key} />
              ))}
            </datalist>
            <SelectBox className="select" style={{ width: 80 }} value={condition.op} onChange={(event) => patch(index, { op: event.target.value as ConditionOp })}>
              <option value="lte">≤</option>
              <option value="gte">≥</option>
            </SelectBox>
            <input className="input" style={{ width: 100 }} type="number" step="any" value={Number.isFinite(condition.value) ? condition.value : ''} onChange={(event) => patch(index, { value: Number(event.target.value) })} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(value.filter((_, position) => position !== index))} aria-label={t('common.delete')}>
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="btn btn-sm" disabled={!resources.length || value.length >= 20} onClick={() => onChange([...value, { resourceId: resources[0]?.id ?? '', key: '', op: 'lte', value: 0 }])}>
            <Icon name="plus" size={13} />
            {t('chaos.condition.add')}
          </button>
        </div>
      </div>
      <span className="hint">{hint}</span>
    </div>
  );
}

function ExperimentEditor({ project, resources, initial, presetTarget, onClose }: { project: { id: string }; resources: Resource[]; initial: ExperimentRow | null; presetTarget: string | null; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(initial?.name ?? '');
  const [targetId, setTargetId] = useState(initial?.targetId ?? presetTarget ?? resources[0]?.id ?? '');
  const [hypothesis, setHypothesis] = useState(initial?.hypothesis ?? '');
  const [type, setType] = useState<Fault['type']>(initial?.fault?.type ?? 'manual');
  const [steps, setSteps] = useState(initial?.fault?.type === 'manual' ? initial.fault.steps : '');
  const [undo, setUndo] = useState(initial?.fault?.type === 'manual' ? initial.fault.undo : '');
  const [instances, setInstances] = useState(initial?.fault?.type === 'scale' ? String(initial.fault.instances) : '0');
  const [duration, setDuration] = useState(String(initial?.durationMin ?? 5));
  const [recovery, setRecovery] = useState(String(initial?.recoveryMin ?? 15));
  const [expectations, setExpectations] = useState<Condition[]>(initial?.expectations ?? []);
  const [guardrails, setGuardrails] = useState<Condition[]>(initial?.guardrails ?? []);
  const [quiet, setQuiet] = useState(initial?.quietAlerts ?? true);
  const [error, setError] = useState<string | null>(null);
  const target = resources.find((resource) => resource.id === targetId) ?? null;
  const scalable = Boolean(target && runsOnPlatform(target.kind) && target.platform && target.platform !== 'none');
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={initial ? t('chaos.edit') : t('chaos.new')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <ActionButton
            variant="primary"
            action={async () => {
              const fault = type === 'scale' ? { type: 'scale' as const, instances: Number(instances) } : { type: 'manual' as const, steps, undo };
              const result = await saveExperimentAction(project.id, initial?.id ?? null, { name, targetId, hypothesis, fault, durationMin: Number(duration), recoveryMin: Number(recovery), expectations, guardrails, quietAlerts: quiet });
              if ('error' in result) setError(result.error);
              else onClose();
            }}
          >
            {t('common.save')}
          </ActionButton>
        </>
      }
    >
      <div className="stack">
        <div className="grid cols-2">
          <label className="field">
            <span className="label">{t('chaos.field.name')}</span>
            <input className="input" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} placeholder={t('chaos.field.namePlaceholder')} />
          </label>
          <label className="field">
            <span className="label">{t('chaos.field.target')}</span>
            <SelectBox className="select" value={targetId} onChange={(event) => setTargetId(event.target.value)}>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </label>
        </div>
        <label className="field">
          <span className="label">{t('chaos.field.hypothesis')}</span>
          <textarea className="input" rows={2} maxLength={2000} value={hypothesis} onChange={(event) => setHypothesis(event.target.value)} placeholder={t('chaos.field.hypothesisPlaceholder')} />
        </label>
        <div className="field">
          <span className="label">{t('chaos.field.fault')}</span>
          <Segmented<Fault['type']>
            value={type}
            onChange={setType}
            options={[
              { value: 'manual', label: t('chaos.fault.manual') },
              { value: 'scale', label: t('chaos.fault.scale') },
            ]}
          />
          {type === 'manual' ? (
            <div className="grid cols-2" style={{ marginTop: 8 }}>
              <label className="field">
                <span className="label">{t('chaos.field.steps')}</span>
                <textarea className="input" rows={3} maxLength={2000} value={steps} onChange={(event) => setSteps(event.target.value)} placeholder={t('chaos.field.stepsPlaceholder')} />
              </label>
              <label className="field">
                <span className="label">{t('chaos.field.undo')}</span>
                <textarea className="input" rows={3} maxLength={2000} value={undo} onChange={(event) => setUndo(event.target.value)} placeholder={t('chaos.field.undoPlaceholder')} />
              </label>
            </div>
          ) : (
            <div className="stack" style={{ marginTop: 8 }}>
              <label className="field">
                <span className="label">{t('chaos.field.instances')}</span>
                <input className="input" style={{ width: 120 }} type="number" min={0} max={1000} value={instances} onChange={(event) => setInstances(event.target.value)} />
              </label>
              <span className="hint">{scalable ? t('chaos.field.instancesHint') : t('chaos.field.notScalable')}</span>
            </div>
          )}
        </div>
        <div className="grid cols-2">
          <label className="field">
            <span className="label">{t('chaos.field.duration')}</span>
            <input className="input" type="number" min={1} max={60} value={duration} onChange={(event) => setDuration(event.target.value)} />
          </label>
          <label className="field">
            <span className="label">{t('chaos.field.recovery')}</span>
            <input className="input" type="number" min={1} max={120} value={recovery} onChange={(event) => setRecovery(event.target.value)} />
          </label>
        </div>
        <ConditionsEditor project={project} resources={resources} value={expectations} onChange={setExpectations} label={t('chaos.field.expectations')} hint={t('chaos.field.expectationsHint')} />
        <ConditionsEditor project={project} resources={resources} value={guardrails} onChange={setGuardrails} label={t('chaos.field.guardrails')} hint={t('chaos.field.guardrailsHint')} />
        <label className="check">
          <input type="checkbox" checked={quiet} onChange={(event) => setQuiet(event.target.checked)} />
          {t('chaos.field.quiet')}
        </label>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Modal>
  );
}

function StartModal({ project, experiment, onClose }: { project: { id: string; slug: string }; experiment: ExperimentRow; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('chaos.startTitle', { name: experiment.name })}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <ActionButton
            variant="danger"
            disabled={confirm.trim() !== (experiment.targetName ?? '')}
            action={async () => {
              const result = await startRunAction(project.id, experiment.id, confirm);
              if ('error' in result) setError(result.error);
              else router.push(`/p/${project.slug}/tests/chaos/${result.runId}`);
            }}
          >
            {t('chaos.start')}
          </ActionButton>
        </>
      }
    >
      <div className="stack">
        <Notice tone="warn">{experiment.fault?.type === 'scale' ? t('chaos.startScale', { target: experiment.targetName ?? '', instances: experiment.fault.instances, minutes: experiment.durationMin }) : t('chaos.startManual', { target: experiment.targetName ?? '', minutes: experiment.durationMin })}</Notice>
        <label className="field">
          <span className="label">{t('chaos.confirmTarget', { name: experiment.targetName ?? '' })}</span>
          <input className="input" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" />
        </label>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Modal>
  );
}

function EnableForm({ project }: { project: { id: string; slug: string } }) {
  const t = useTranslator();
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="stack">
      <label className="field">
        <span className="label">{t('chaos.enableConfirm', { slug: project.slug })}</span>
        <input className="input" style={{ maxWidth: 320 }} value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" />
      </label>
      <div>
        <ActionButton
          variant="danger"
          disabled={confirm.trim() !== project.slug}
          action={async () => {
            const result = await setChaosEnabledAction(project.id, true, confirm);
            setError('error' in result ? result.error : null);
          }}
        >
          {t('chaos.enable')}
        </ActionButton>
      </div>
      {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
    </div>
  );
}

function faultText(t: ReturnType<typeof useTranslator>, fault: Fault | null): string {
  if (!fault) return '—';
  return fault.type === 'scale' ? t('chaos.fault.scaleTo', { instances: fault.instances }) : t('chaos.fault.manual');
}

export function ActiveRunBanner({ project, run }: { project: { id: string; slug: string }; run: RunRow }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const left = Math.max(0, Math.round((run.endsAt - now) / 1000));
  return (
    <Notice tone="warn">
      <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
        <span>
          <b>{t(`chaos.status.${run.status}` as MessageKey)}</b> · {run.experimentName} → {run.targetName} · {run.status === 'running' ? t('chaos.endsIn', { time: format.duration(left) }) : t('chaos.recovering')}
        </span>
        <span className="row" style={{ gap: 6 }}>
          <Link className="btn btn-sm" href={`/p/${project.slug}/tests/chaos/${run.id}`}>
            {t('chaos.open')}
          </Link>
          {run.status === 'running' && allowed('tests.chaos.stop') ? (
            <ActionButton small variant="danger" icon="stop" action={async () => void (await stopRunAction(project.id, run.id))}>
              {t('chaos.stop')}
            </ActionButton>
          ) : null}
        </span>
      </div>
    </Notice>
  );
}

export function ChaosView({
  project,
  settings,
  experiments,
  runs,
  active,
  resources,
  presetTarget,
}: {
  project: { id: string; slug: string };
  settings: PlanningSettings;
  experiments: ExperimentRow[];
  runs: RunRow[];
  active: RunRow | null;
  resources: Resource[];
  presetTarget: string | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<ExperimentRow | 'new' | null>(presetTarget && allowed('tests.chaos.manage') ? 'new' : null);
  const [starting, setStarting] = useState<ExperimentRow | null>(null);
  return (
    <div className="stack-lg">
      {active ? <ActiveRunBanner project={project} run={active} /> : null}
      <Panel title={t('chaos.safety')} icon="shield">
        <div className="stack">
          <p className="small muted">{t('chaos.safetyBody')}</p>
          {settings.chaosEnabled ? (
            <div className="row wrap" style={{ gap: 10 }}>
              <Chip tone="warn">{t('chaos.enabledSince', { at: settings.chaosEnabledAt ? format.dateTime(settings.chaosEnabledAt) : '—' })}</Chip>
              {allowed('tests.chaos.manage') ? (
                <ActionButton small action={async () => void (await setChaosEnabledAction(project.id, false, ''))} disabled={Boolean(active)}>
                  {t('chaos.disable')}
                </ActionButton>
              ) : null}
            </div>
          ) : allowed('tests.chaos.manage') ? (
            <EnableForm project={project} />
          ) : (
            <Chip tone="muted">{t('chaos.disabled')}</Chip>
          )}
        </div>
      </Panel>

      <Panel
        title={t('chaos.experiments')}
        icon="flask"
        actions={
          allowed('tests.chaos.manage') ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')} disabled={!resources.length}>
              <Icon name="plus" size={14} />
              {t('chaos.new')}
            </button>
          ) : null
        }
      >
        {!experiments.length ? (
          <Empty title={t('chaos.empty')} body={t('chaos.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('chaos.col.name')}</th>
                  <th>{t('chaos.col.target')}</th>
                  <th>{t('chaos.col.fault')}</th>
                  <th className="num">{t('chaos.col.duration')}</th>
                  <th>{t('chaos.col.last')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {experiments.map((experiment) => (
                  <tr key={experiment.id}>
                    <td>
                      {experiment.name}
                      {experiment.hypothesis ? <div className="xs faint">{experiment.hypothesis.slice(0, 140)}</div> : null}
                    </td>
                    <td className="small">{experiment.targetName ?? <span className="faint">{t('chaos.targetRemoved')}</span>}</td>
                    <td className="small">{faultText(t, experiment.fault)}</td>
                    <td className="num">{t('chaos.minutes', { value: experiment.durationMin })}</td>
                    <td>
                      {experiment.lastRun ? (
                        <Link href={`/p/${project.slug}/tests/chaos/${experiment.lastRun.id}`}>
                          <VerdictChip verdict={experiment.lastRun.verdict} />
                        </Link>
                      ) : (
                        <span className="faint xs">{t('chaos.never')}</span>
                      )}
                    </td>
                    <td className="num">
                      <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                        {allowed('tests.chaos.run') ? (
                          <button type="button" className="btn btn-sm btn-primary" disabled={!settings.chaosEnabled || Boolean(active) || !experiment.targetName} onClick={() => setStarting(experiment)}>
                            <Icon name="play" size={13} />
                            {t('chaos.run')}
                          </button>
                        ) : null}
                        {allowed('tests.chaos.manage') ? (
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(experiment)}>
                            <Icon name="edit" size={13} />
                          </button>
                        ) : null}
                        {allowed('tests.chaos.manage') ? (
                          <ConfirmButton small variant="ghost" icon="trash" label="" title={t('chaos.deleteTitle')} body={t('chaos.deleteBody', { name: experiment.name })} confirmLabel={t('common.delete')} onConfirm={() => deleteExperimentAction(project.id, experiment.id)} />
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title={t('chaos.runs')} icon="clock">
        {!runs.length ? (
          <div className="small muted">{t('chaos.noRuns')}</div>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('chaos.col.started')}</th>
                  <th>{t('chaos.col.name')}</th>
                  <th>{t('chaos.col.status')}</th>
                  <th>{t('chaos.col.verdict')}</th>
                  <th className="num">{t('chaos.col.recovery')}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td className="small">
                      <Link href={`/p/${project.slug}/tests/chaos/${run.id}`}>{format.dateTime(run.startedAt)}</Link>
                    </td>
                    <td className="small">
                      {run.experimentName} → {run.targetName}
                      {run.abortDetail ? <div className="xs faint">{run.abortDetail}</div> : null}
                    </td>
                    <td>
                      <Chip tone={run.status === 'completed' ? 'muted' : 'warn'}>{t(`chaos.status.${run.status}` as MessageKey)}</Chip>
                      {run.rollback.needed && run.rollback.doneAt === null && run.status !== 'running' ? <Chip tone="crit">{t('chaos.rollbackPending')}</Chip> : null}
                    </td>
                    <td>{run.status === 'completed' ? <VerdictChip verdict={run.verdict} /> : <span className="faint xs">—</span>}</td>
                    <td className="num">{run.recoveredAt && run.endedAt ? format.duration((run.recoveredAt - run.endedAt) / 1000) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {editing ? <ExperimentEditor project={project} resources={resources} initial={editing === 'new' ? null : editing} presetTarget={presetTarget} onClose={() => setEditing(null)} /> : null}
      {starting ? <StartModal project={project} experiment={starting} onClose={() => setStarting(null)} /> : null}
    </div>
  );
}
