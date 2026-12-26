'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { Guardrails, LoadSettings, ScenarioInput, ScenarioSettings, ScenarioType, TestStep, TestTarget } from '@/core/tests/model';
import { SCENARIO_TYPES, isLoadType } from '@/core/tests/model';
import { blankScenario, isProtocolKind, loadDefaults, protocolSteps } from '@/core/tests/generate';
import { capStages, loadStages, peakRate, plannedRequests, stagesDuration } from '@/core/tests/load';
import { EXISTING_CAPS, defaultTarget, effectiveCaps, isRisky, scenarioRisk, scheduleAllowed } from '@/core/tests/risk';
import { useAllowed } from '@/features/access/components/access-provider';
import type { RunRow } from '@/services/tests/runs';
import type { ScenarioDetail } from '@/services/tests/scenarios';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { clearBaselineAction, deleteScenarioAction, saveScenarioAction } from '../actions';
import type { ResourceOption } from './scenarios-view';
import { RunDialog } from './run-dialog';
import { SandboxEditor } from './sandbox-editor';
import { RiskChip, errorText, typeLabel, useSeconds } from './shared';
import { StepEditor } from './step-editor';
import { RunTable } from './tests-overview';

const MAX_STEPS = 50;

function NumberField({ label, value, onChange, min, max, step = 1, hint }: { label: string; value: number | null; onChange: (value: number | null) => void; min?: number; max?: number; step?: number; hint?: string }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <input className="input" type="number" min={min} max={max} step={step} value={value ?? ''} onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function newStep(type: ScenarioType, resourceKind: string | null): TestStep {
  if (type === 'protocol') return resourceKind && isProtocolKind(resourceKind) ? protocolSteps(resourceKind)[0] : { kind: 'protocol', name: '', op: 'ping', subject: '', query: '', key: '', assertions: [] };
  return { kind: 'http', name: '', method: 'GET', url: '{{base}}/', headers: [], body: '', auth: 'none', assertions: [{ target: 'status', path: '', op: 'equals', value: '200-399' }], compare: type === 'regression' ? { headers: ['content-type'], values: [], ignore: [] } : null, contract: null };
}

function LoadFields({ type, load, onChange, steps }: { type: ScenarioType; load: LoadSettings; onChange: (load: LoadSettings) => void; steps: TestStep[] }) {
  const t = useTranslator();
  const set = (patch: Partial<LoadSettings>) => onChange({ ...load, ...patch });
  const num = (value: number | null, fallback: number) => (value === null || !Number.isFinite(value) ? fallback : value);
  return (
    <div className="form-grid">
      <div className="field full">
        <span className="label">{t('tests.load.step')}</span>
        <SelectBox className="select" value={load.step} onChange={(event) => set({ step: Number(event.target.value) })}>
          {steps.map((step, index) => (
            <option key={index} value={index} disabled={step.kind !== 'http'}>
              {t('tests.step.n', { n: index + 1 })} {step.name ? `· ${step.name}` : step.kind === 'http' ? `· ${step.method} ${step.url}` : ''}
            </option>
          ))}
        </SelectBox>
      </div>
      {type === 'spike' ? (
        <>
          <NumberField label={t('tests.load.rps')} value={load.rps} min={0.1} step={0.1} onChange={(value) => set({ rps: num(value, load.rps) })} />
          <NumberField label={t('tests.load.spikeRps')} value={load.spikeRps} min={0.1} step={0.1} onChange={(value) => set({ spikeRps: num(value, load.spikeRps) })} />
          <NumberField label={t('tests.load.spikeSec')} value={load.spikeSec} min={1} onChange={(value) => set({ spikeSec: num(value, load.spikeSec) })} />
          <NumberField label={t('tests.load.duration')} value={load.durationSec} min={5} onChange={(value) => set({ durationSec: num(value, load.durationSec) })} />
        </>
      ) : type === 'stress' ? (
        <>
          <NumberField label={t('tests.load.stepRps')} value={load.stepRps} min={0.1} step={0.1} onChange={(value) => set({ stepRps: num(value, load.stepRps) })} />
          <NumberField label={t('tests.load.stepSec')} value={load.stepSec} min={5} onChange={(value) => set({ stepSec: num(value, load.stepSec) })} />
          <NumberField label={t('tests.load.maxRps')} value={load.rps} min={0.1} step={0.1} onChange={(value) => set({ rps: num(value, load.rps) })} />
        </>
      ) : (
        <>
          <NumberField label={t('tests.load.rps')} value={load.rps} min={0.1} step={0.1} onChange={(value) => set({ rps: num(value, load.rps) })} />
          <NumberField label={t('tests.load.duration')} value={load.durationSec} min={5} onChange={(value) => set({ durationSec: num(value, load.durationSec) })} />
          <NumberField label={t('tests.load.ramp')} value={load.rampSec} min={0} onChange={(value) => set({ rampSec: num(value, load.rampSec) })} />
        </>
      )}
      <NumberField label={t('tests.load.concurrency')} value={load.concurrency} min={1} max={500} onChange={(value) => set({ concurrency: num(value, load.concurrency) })} />
      <NumberField label={t('tests.load.p95')} value={load.thresholds.p95Ms} min={1} onChange={(value) => set({ thresholds: { ...load.thresholds, p95Ms: value } })} hint={t('tests.load.thresholdHint')} />
      <NumberField label={t('tests.load.errors')} value={load.thresholds.errorPct} min={0} max={100} step={0.1} onChange={(value) => set({ thresholds: { ...load.thresholds, errorPct: value } })} />
    </div>
  );
}

function GuardrailFields({ rails, onChange }: { rails: Guardrails; onChange: (rails: Guardrails) => void }) {
  const t = useTranslator();
  const set = (patch: Partial<Guardrails>) => onChange({ ...rails, ...patch });
  const keep = (value: number | null, fallback: number) => (value === null || !Number.isFinite(value) ? fallback : value);
  return (
    <div className="form-grid">
      <NumberField label={t('tests.guard.maxRps')} value={rails.maxRps} min={1} onChange={(value) => set({ maxRps: keep(value, rails.maxRps) })} />
      <NumberField label={t('tests.guard.maxDuration')} value={rails.maxDurationSec} min={10} onChange={(value) => set({ maxDurationSec: keep(value, rails.maxDurationSec) })} />
      <NumberField label={t('tests.guard.errorPct')} value={rails.abortErrorPct} min={0.1} max={100} step={0.1} onChange={(value) => set({ abortErrorPct: keep(value, rails.abortErrorPct) })} />
      <NumberField label={t('tests.guard.p95')} value={rails.abortP95Ms} min={10} onChange={(value) => set({ abortP95Ms: keep(value, rails.abortP95Ms) })} />
    </div>
  );
}

export function ScenarioEditor({
  project,
  scenario,
  initial,
  resources,
  runs,
  openRun,
}: {
  project: { id: string; slug: string };
  scenario: ScenarioDetail | null;
  initial: ScenarioInput;
  resources: ResourceOption[];
  runs: RunRow[];
  openRun: boolean;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const seconds = useSeconds();
  const viewerZone = useTimeZone();
  const [input, setInput] = useState<ScenarioInput>(initial);
  const [dirty, setDirty] = useState(scenario === null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [running, setRunning] = useState(openRun && scenario !== null);
  const [pending, start] = useTransition();
  const resource = resources.find((item) => item.id === input.resourceId) ?? null;
  const risk = useMemo(() => scenarioRisk(input.type, input.steps), [input.type, input.steps]);
  const stages = isLoadType(input.type) ? capStages(loadStages(input.type, input.settings.load), effectiveCaps(input.target, input.settings.guardrails)) : null;
  const canSchedule = scheduleAllowed(risk.level, input.target);

  const update = (next: (current: ScenarioInput) => ScenarioInput) => {
    setInput(next);
    setDirty(true);
    setSaved(false);
  };
  const setSettings = (patch: Partial<ScenarioSettings>) => update((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  const setSteps = (steps: TestStep[]) => update((current) => ({ ...current, steps }));

  const changeType = (type: ScenarioType) =>
    update((current) => {
      const crossing = (current.type === 'protocol') !== (type === 'protocol');
      const steps = crossing ? (type === 'protocol' && resource && isProtocolKind(resource.kind) ? protocolSteps(resource.kind) : blankScenario(type, null, '').steps) : current.steps;
      const load = isLoadType(type) && type !== current.type ? loadDefaults(type, null) : current.settings.load;
      return { ...current, type, steps, target: defaultTarget(scenarioRisk(type, steps).level), settings: { ...current.settings, load: { ...load, step: Math.min(load.step, steps.length - 1) } } };
    });

  const moveStep = (index: number, by: -1 | 1) => {
    const steps = [...input.steps];
    const [item] = steps.splice(index, 1);
    steps.splice(index + by, 0, item);
    setSteps(steps);
  };

  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveScenarioAction(project.id, scenario?.id ?? null, { ...input, secrets: input.secrets.filter((secret) => secret.name.trim()) });
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setDirty(false);
      setSaved(true);
      setInput((current) => ({ ...current, secrets: current.secrets.filter((secret) => secret.name.trim()).map((secret) => ({ name: secret.name.trim(), value: '' })) }));
      if (!scenario) router.replace(`/p/${project.slug}/tests/scenarios/${result.id}`);
      else router.refresh();
    });

  const existingSecrets = new Set(scenario?.secretNames ?? []);
  const compareSteps = input.steps.filter((step) => step.kind === 'http' && step.compare).length;

  return (
    <div className="stack-lg">
      <div className="row spread wrap" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <RiskChip level={risk.level} />
          {risk.reasons.map((reason) => (
            <span key={reason} className="small muted">
              {t(`tests.riskReason.${reason}` as MessageKey)}
            </span>
          ))}
        </div>
        {allowed('tests.scenarios.manage') ? (
          <div className="row wrap" style={{ gap: 8 }}>
            {saved ? <span className="small ok-text">{t('tests.editor.saved')}</span> : null}
            {scenario ? (
              <ConfirmButton
                variant="ghost"
                small
                icon="trash"
                label={t('common.delete')}
                title={t('tests.editor.deleteTitle')}
                body={t('tests.editor.deleteBody', { name: scenario.name })}
                confirmLabel={t('common.delete')}
                onConfirm={async () => {
                  const result = await deleteScenarioAction(project.id, scenario.id);
                  if ('error' in result) setError(result.error);
                  else router.push(`/p/${project.slug}/tests?tab=scenarios`);
                }}
              />
            ) : null}
            {allowed('tests.runs.start') ? (
              <button type="button" className="btn btn-sm" disabled={!scenario || dirty || pending} title={dirty ? t('tests.editor.saveFirst') : undefined} onClick={() => setRunning(true)}>
                <Icon name="play" size={14} />
                {t('tests.scenarios.run')}
              </button>
            ) : null}
            <button type="button" className="btn btn-sm btn-primary" disabled={pending || !dirty} onClick={save}>
              <Icon name={pending ? 'refresh' : 'check'} size={14} className={pending ? 'spin' : undefined} />
              {t('common.save')}
            </button>
          </div>
        ) : null}
      </div>
      {dirty && scenario ? <Notice tone="info">{t('tests.editor.saveFirst')}</Notice> : null}
      {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}

      <Panel title={t('tests.editor.basics')} icon="settings">
        <div className="form">
          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="tests-name">
                {t('tests.field.name')}
              </label>
              <input id="tests-name" className="input" value={input.name} maxLength={120} onChange={(event) => update((current) => ({ ...current, name: event.target.value }))} disabled={!allowed('tests.scenarios.manage')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="tests-resource">
                {t('tests.field.resource')}
              </label>
              <SelectBox id="tests-resource" className="select" value={input.resourceId ?? ''} onChange={(event) => update((current) => ({ ...current, resourceId: event.target.value || null }))} disabled={!allowed('tests.scenarios.manage')}>
                <option value="">{t('tests.field.noResource')}</option>
                {resources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label className="label" htmlFor="tests-type">
                {t('tests.field.type')}
              </label>
              <SelectBox id="tests-type" className="select" value={input.type} onChange={(event) => changeType(event.target.value as ScenarioType)} disabled={!allowed('tests.scenarios.manage')}>
                {SCENARIO_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {typeLabel(t, type)}
                  </option>
                ))}
              </SelectBox>
              <span className="hint">{t(`tests.typeHint.${input.type}` as MessageKey)}</span>
            </div>
            <div className="field">
              <span className="label">{t('tests.field.target')}</span>
              <Segmented<TestTarget>
                value={input.target}
                options={[
                  { value: 'existing', label: t('tests.target.existing') },
                  { value: 'sandbox', label: t('tests.target.sandbox') },
                ]}
                onChange={(target) => update((current) => ({ ...current, target }))}
              />
              <span className="hint">{t(`tests.targetHint.${input.target}` as MessageKey)}</span>
            </div>
            {input.type !== 'protocol' ? (
              <div className="field full">
                <label className="label" htmlFor="tests-base">
                  {t('tests.field.baseUrl')}
                </label>
                <input id="tests-base" className="input mono" value={input.settings.baseUrl} onChange={(event) => setSettings({ baseUrl: event.target.value })} placeholder="https://orders-api.example.com" disabled={!allowed('tests.scenarios.manage')} />
                <span className="hint">{t('tests.field.baseUrlHint')}</span>
              </div>
            ) : null}
            <NumberField label={t('tests.field.timeout')} value={input.settings.timeoutMs} min={500} max={60_000} step={500} onChange={(value) => setSettings({ timeoutMs: value ?? input.settings.timeoutMs })} />
            <div className="field">
              <span className="label">{t('tests.field.onFailure')}</span>
              <label className="check small">
                <input type="checkbox" checked={input.settings.stopOnFailure} onChange={(event) => setSettings({ stopOnFailure: event.target.checked })} disabled={!allowed('tests.scenarios.manage')} />
                {t('tests.field.stopOnFailure')}
              </label>
            </div>
          </div>
        </div>
      </Panel>

      <Panel title={t('tests.steps.title')} icon="flows">
        <div className="step-list">
          {input.steps.map((step, index) => (
            <StepEditor
              key={index}
              step={step}
              index={index}
              resourceKind={resource?.kind ?? null}
              removable={input.steps.length > 1}
              last={index === input.steps.length - 1}
              onChange={(next) => setSteps(input.steps.map((item, at) => (at === index ? next : item)))}
              onRemove={() => setSteps(input.steps.filter((_, at) => at !== index))}
              onMove={(by) => moveStep(index, by)}
            />
          ))}
          {allowed('tests.scenarios.manage') && input.steps.length < MAX_STEPS ? (
            <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setSteps([...input.steps, newStep(input.type, resource?.kind ?? null)])}>
              <Icon name="plus" size={13} />
              {t('tests.steps.add')}
            </button>
          ) : null}
          <span className="hint">{t('tests.steps.hint')}</span>
        </div>
      </Panel>

      {isLoadType(input.type) ? (
        <Panel title={t('tests.load.title')} icon="gauge">
          <div className="stack" style={{ gap: 10 }}>
            <LoadFields type={input.type} load={input.settings.load} steps={input.steps} onChange={(load) => setSettings({ load })} />
            {stages ? <p className="small">{t('tests.load.preview', { rps: format.number(peakRate(stages), 1), duration: seconds(stagesDuration(stages)), requests: format.compact(plannedRequests(stages)) })}</p> : null}
          </div>
        </Panel>
      ) : null}

      {isRisky(risk.level) ? (
        <Panel title={t('tests.guard.title')} icon="shield">
          <div className="stack" style={{ gap: 10 }}>
            <p className="small muted">{t('tests.guard.lede')}</p>
            <GuardrailFields rails={input.settings.guardrails} onChange={(guardrails) => setSettings({ guardrails })} />
            <span className="hint">{t('tests.run.capsLimit', { rps: format.number(EXISTING_CAPS.maxRps), duration: seconds(EXISTING_CAPS.maxDurationSec) })}</span>
          </div>
        </Panel>
      ) : null}

      <Panel title={t('tests.sandbox.title')} icon="layers">
        <SandboxEditor project={project} resourceId={input.resourceId} spec={input.settings.sandbox} onChange={(sandbox) => setSettings({ sandbox })} />
      </Panel>

      <div className="grid cols-2 align-start">
        <Panel title={t('tests.secrets.title')} icon="key">
          <div className="stack" style={{ gap: 6 }}>
            <span className="hint">{t('tests.secrets.hint')}</span>
            {input.secrets.map((secret, index) => (
              <div key={index} className="row wrap" style={{ gap: 6 }}>
                <input className="input mono" style={{ width: 160 }} value={secret.name} onChange={(event) => update((current) => ({ ...current, secrets: current.secrets.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)) }))} placeholder="TOKEN" aria-label={t('tests.secrets.name')} />
                <PasswordInput
                  className="input mono grow"
                  value={secret.value}
                  autoComplete="new-password"
                  placeholder={existingSecrets.has(secret.name) ? t('tests.secrets.keep') : ''}
                  onChange={(event) => update((current) => ({ ...current, secrets: current.secrets.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)) }))}
                  aria-label={t('tests.secrets.value')}
                />
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => update((current) => ({ ...current, secrets: current.secrets.filter((_, at) => at !== index) }))} aria-label={t('common.remove')}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            {allowed('tests.scenarios.manage') && input.secrets.length < 20 ? (
              <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => update((current) => ({ ...current, secrets: [...current.secrets, { name: '', value: '' }] }))}>
                <Icon name="plus" size={13} />
                {t('tests.secrets.add')}
              </button>
            ) : null}
          </div>
        </Panel>
        <Panel title={t('tests.schedule.title')} icon="calendar">
          <div className="stack" style={{ gap: 8 }}>
            <div className="form-grid">
              <div className="field">
                <span className="label">{t('tests.schedule.cron')}</span>
                <input className="input mono" value={input.schedule.cron} onChange={(event) => update((current) => ({ ...current, schedule: { ...current.schedule, cron: event.target.value } }))} placeholder="*/30 * * * *" disabled={!allowed('tests.scenarios.manage')} />
              </div>
              <div className="field">
                <span className="label">{t('tests.schedule.timeZone')}</span>
                <input className="input mono" value={input.schedule.timeZone} onChange={(event) => update((current) => ({ ...current, schedule: { ...current.schedule, timeZone: event.target.value } }))} placeholder={viewerZone} disabled={!allowed('tests.scenarios.manage')} />
              </div>
            </div>
            <label className="check small">
              <input type="checkbox" checked={input.schedule.enabled && canSchedule} disabled={!canSchedule || !allowed('tests.scenarios.manage')} onChange={(event) => update((current) => ({ ...current, schedule: { ...current.schedule, enabled: event.target.checked } }))} />
              {t('tests.schedule.enabled')}
            </label>
            {!canSchedule ? <span className="hint">{t('tests.schedule.riskyHint')}</span> : <span className="hint">{t('tests.schedule.hint')}</span>}
          </div>
        </Panel>
      </div>

      {scenario && compareSteps ? (
        <Panel title={t('tests.baseline.title')} icon="bookmark">
          <div className="stack" style={{ gap: 8 }}>
            {scenario.baseline && scenario.baselineAt ? (
              <>
                <p className="small">{t('tests.baseline.at', { at: format.dateTime(scenario.baselineAt) })}</p>
                <div className="stack" style={{ gap: 2 }}>
                  {Object.entries(scenario.baseline.steps).map(([key, observation]) => (
                    <span key={key} className="xs mono">
                      {key} · {observation.status ?? '—'} · {t('tests.baseline.values', { count: Object.keys(observation.values).length })}
                    </span>
                  ))}
                </div>
                {allowed('tests.runs.baselines') ? (
                  <div>
                    <ConfirmButton
                      small
                      variant="ghost"
                      icon="refresh"
                      label={t('tests.baseline.clear')}
                      title={t('tests.baseline.clearTitle')}
                      body={t('tests.baseline.clearBody')}
                      confirmLabel={t('tests.baseline.clear')}
                      onConfirm={async () => {
                        const result = await clearBaselineAction(project.id, scenario.id);
                        if ('error' in result) setError(result.error);
                        else router.refresh();
                      }}
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <p className="small muted">{t('tests.baseline.none')}</p>
            )}
          </div>
        </Panel>
      ) : null}

      {scenario ? (
        <Panel title={t('tests.editor.runs')} icon="logs">
          {runs.length ? <RunTable project={project} rows={runs} /> : <Empty title={t('tests.overview.noRuns')} body={t('tests.editor.noRunsBody')} />}
        </Panel>
      ) : null}

      {resource ? (
        <p className="xs faint">
          <Link href={`/p/${project.slug}/resources/${resource.id}`}>{resource.name}</Link>
        </p>
      ) : null}

      {running && scenario ? (
        <RunDialog
          project={project}
          subject={{ id: scenario.id, name: input.name, type: input.type, level: risk.level, reasons: risk.reasons, target: input.target, expected: scenario.resourceName ?? scenario.name, settings: input.settings }}
          onClose={() => setRunning(false)}
        />
      ) : null}
    </div>
  );
}
