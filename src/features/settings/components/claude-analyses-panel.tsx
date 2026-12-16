'use client';

import { useState, useTransition } from 'react';
import useSWR from 'swr';
import type { ModelOption } from '@/core/claude/models';
import { effortFor, modelTraits } from '@/core/claude/models';
import type { NotifyLevel, PeriodicAnalysis, PeriodicInput } from '@/core/claude/periodic';
import { NOTIFY_LEVELS, PERIODIC_ANALYSES, PERIODIC_DEFAULTS, PERIODIC_LIMITS } from '@/core/claude/periodic';
import type { Effort, OutputLanguage } from '@/core/claude/prompts';
import { DEFAULT_MODEL, EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { describeError } from '@/core/format/errors';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import type { ClaudeAnalysesData } from '../claude-analyses-actions';
import { loadClaudeAnalysesAction, saveClaudeAnalysesAction } from '../claude-analyses-actions';
import { FormResultLine } from './form-result';

type Item = PeriodicInput[PeriodicAnalysis];

function defaultsOf(analysis: PeriodicAnalysis): Item {
  const base = PERIODIC_DEFAULTS[analysis];
  return { enabled: base.enabled, everyHours: base.everyHours, model: DEFAULT_MODEL, effort: base.effort, dailyLimit: base.dailyLimit, language: 'en', notifyRisk: 'high', skipUnchanged: true, projectIds: [], resourceIds: [] };
}

function toggle(list: string[], id: string, on: boolean): string[] {
  return on ? [...new Set([...list, id])] : list.filter((item) => item !== id);
}

function ScopePicker({ analysis, item, projects, hidden, onChange }: { analysis: PeriodicAnalysis; item: Item; projects: ClaudeAnalysesData['projects']; hidden: number; onChange: (next: Partial<Item>) => void }) {
  const t = useTranslator();
  const shown = item.projectIds.length ? projects.filter((project) => item.projectIds.includes(project.id)) : projects;
  return (
    <div className="field full">
      <span className="label">{t('claudeAnalyses.scope')}</span>
      <details className="scope-picker">
        <summary className="small">
          {item.projectIds.length ? t('claudeAnalyses.projectsPicked', { count: item.projectIds.length }) : t('claudeAnalyses.allProjects')}
          {' · '}
          {item.resourceIds.length ? t('claudeAnalyses.resourcesPicked', { count: item.resourceIds.length }) : t('claudeAnalyses.allResources')}
        </summary>
        <div className="stack scope-picker-body">
          <span className="eyebrow">{t('claudeAnalyses.projects')}</span>
          <div className="check-list">
            {projects.map((project) => (
              <label key={project.id} className="check">
                <input
                  type="checkbox"
                  checked={item.projectIds.includes(project.id)}
                  onChange={(event) => {
                    const projectIds = toggle(item.projectIds, project.id, event.target.checked);
                    const allowed = new Set(projects.filter((candidate) => !projectIds.length || projectIds.includes(candidate.id)).flatMap((candidate) => candidate.resources.map((resource) => resource.id)));
                    onChange({ projectIds, resourceIds: item.resourceIds.filter((id) => allowed.has(id)) });
                  }}
                />
                <span className="scope-name">{project.name}</span>
              </label>
            ))}
          </div>
          <span className="hint">{t('claudeAnalyses.projectsHint')}</span>
          <span className="eyebrow">{t('claudeAnalyses.resources')}</span>
          {shown.map((project) =>
            project.resources.length ? (
              <div key={project.id} className="stack" style={{ gap: 4 }}>
                <span className="xs faint">{project.name}</span>
                <div className="check-list">
                  {project.resources.map((resource) => (
                    <label key={resource.id} className="check">
                      <input type="checkbox" checked={item.resourceIds.includes(resource.id)} onChange={(event) => onChange({ resourceIds: toggle(item.resourceIds, resource.id, event.target.checked) })} />
                      <span className="scope-name">{resource.name}</span>
                      <span className="faint xs">{t(`kind.${resource.kind}` as MessageKey)}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null,
          )}
          <span className="hint">{t(`claudeAnalyses.resourcesHint.${analysis}` as MessageKey)}</span>
        </div>
      </details>
      {hidden ? <span className="hint">{t('claudeAnalyses.hiddenProjects', { count: hidden })}</span> : null}
    </div>
  );
}

function AnalysisCard({ analysis, item, usage, projects, hidden, onChange }: { analysis: PeriodicAnalysis; item: Item; usage: ClaudeAnalysesData['usage'][number] | undefined; projects: ClaudeAnalysesData['projects']; hidden: number; onChange: (next: Partial<Item>) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const id = `periodic-${analysis}`;
  const sent = effortFor(item.model, item.effort);
  const traits = modelTraits(item.model);
  const effortHint = !traits.efforts.length ? t('scope.effort.none') : sent && sent !== item.effort ? t('scope.effort.mapped', { wanted: t(`settings.effort.${item.effort}` as MessageKey), sent: t(`settings.effort.${sent}` as MessageKey) }) : t('scope.model.hint');
  return (
    <fieldset className="scope-card">
      <legend>
        <span className="row wrap" style={{ gap: 8 }}>
          <b>{t(`claudeAnalyses.name.${analysis}` as MessageKey)}</b>
          <Chip tone="info">{t('scope.background')}</Chip>
          {usage ? <Chip tone={usage.used >= item.dailyLimit ? 'warn' : 'muted'}>{t('claudeAnalyses.usage', { used: usage.used, limit: item.dailyLimit })}</Chip> : null}
        </span>
      </legend>
      <p className="hint">{t(`claudeAnalyses.about.${analysis}` as MessageKey)}</p>
      <div className="form-grid">
        <div className="field full">
          <label className="check">
            <input type="checkbox" checked={item.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
            {t('claudeAnalyses.enabled')}
          </label>
          <span className="hint">{usage?.lastAt ? t('claudeAnalyses.last', { ago: format.ago(usage.lastAt), status: t(`analyses.status.${usage.lastStatus ?? 'SUCCEEDED'}` as MessageKey) }) : t('claudeAnalyses.never')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-every`}>{t('claudeAnalyses.everyHours')}</label>
          <input id={`${id}-every`} className="input" type="number" min={PERIODIC_LIMITS.everyHours.min} max={PERIODIC_LIMITS.everyHours.max} value={item.everyHours} onChange={(event) => onChange({ everyHours: Number(event.target.value) })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-limit`}>{t('claudeAnalyses.dailyLimit')}</label>
          <input id={`${id}-limit`} className="input" type="number" min={PERIODIC_LIMITS.dailyLimit.min} max={PERIODIC_LIMITS.dailyLimit.max} value={item.dailyLimit} onChange={(event) => onChange({ dailyLimit: Number(event.target.value) })} />
          <span className="hint">{t('claudeAnalyses.dailyLimitHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-model`}>{t('settings.model')}</label>
          <input id={`${id}-model`} className="input mono" list="claude-analyses-models" value={item.model} onChange={(event) => onChange({ model: event.target.value })} autoComplete="off" spellCheck={false} />
          <span className="hint">{t('claudeAnalyses.modelHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-effort`}>{t('scope.effort')}</label>
          <SelectBox id={`${id}-effort`} className="select" value={item.effort} onChange={(event) => onChange({ effort: event.target.value as Effort })}>
            {EFFORTS.map((value) => (
              <option key={value} value={value}>
                {t(`settings.effort.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{effortHint}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-language`}>{t('analysis.language')}</label>
          <SelectBox id={`${id}-language`} className="select" value={item.language} onChange={(event) => onChange({ language: event.target.value as OutputLanguage })}>
            {OUTPUT_LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {t(`analysis.languageName.${language}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor={`${id}-notify`}>{t('claudeAnalyses.notifyRisk')}</label>
          <SelectBox id={`${id}-notify`} className="select" value={item.notifyRisk} onChange={(event) => onChange({ notifyRisk: event.target.value as NotifyLevel })}>
            {NOTIFY_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level === 'never' ? t('claudeAnalyses.notifyNever') : t(`analysis.risk.${level}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('claudeAnalyses.notifyHint')}</span>
        </div>
        <div className="field full">
          <label className="check">
            <input type="checkbox" checked={item.skipUnchanged} onChange={(event) => onChange({ skipUnchanged: event.target.checked })} />
            {t('claudeAnalyses.skipUnchanged')}
          </label>
          <span className="hint">{t('claudeAnalyses.skipUnchangedHint')}</span>
        </div>
        <ScopePicker analysis={analysis} item={item} projects={projects} hidden={hidden} onChange={onChange} />
      </div>
    </fieldset>
  );
}

function Editor({ data, models, onSaved }: { data: ClaudeAnalysesData; models: ModelOption[]; onSaved: () => void }) {
  const t = useTranslator();
  const [value, setValue] = useState<PeriodicInput>(() => ({ system: { ...data.settings.system }, forecast: { ...data.settings.forecast }, whatif: { ...data.settings.whatif } }));
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const patch = (analysis: PeriodicAnalysis, next: Partial<Item>) => setValue((current) => ({ ...current, [analysis]: { ...current[analysis], ...next } }));
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          try {
            const outcome = await saveClaudeAnalysesAction(value);
            setResult(outcome ?? null);
            if (outcome && 'ok' in outcome) onSaved();
          } catch (failed) {
            setResult({ error: 'form.error.invalid', detail: describeError(failed) });
          }
        });
      }}
    >
      <datalist id="claude-analyses-models">
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </datalist>
      {!data.hasKey ? <Notice tone="warn">{t('claudeAnalyses.needKey')}</Notice> : null}
      {PERIODIC_ANALYSES.map((analysis) => (
        <AnalysisCard
          key={analysis}
          analysis={analysis}
          item={value[analysis]}
          usage={data.usage.find((entry) => entry.analysis === analysis)}
          projects={data.projects}
          hidden={data.hidden[analysis]}
          onChange={(next) => patch(analysis, next)}
        />
      ))}
      <span className="hint">{t('claudeAnalyses.projectOverride')}</span>
      <FormResultLine result={result} />
      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="check" size={16} />}
          {t('common.save')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setValue({ system: defaultsOf('system'), forecast: defaultsOf('forecast'), whatif: defaultsOf('whatif') })}>
          <Icon name="refresh" size={16} />
          {t('claudeAnalyses.defaults')}
        </button>
      </div>
    </form>
  );
}

export function ClaudeAnalysesPanel({ canConfigure, models }: { canConfigure: boolean; models: ModelOption[] }) {
  const t = useTranslator();
  const { data, error, mutate } = useSWR(canConfigure ? 'claude-analyses-settings' : null, () => loadClaudeAnalysesAction(), { revalidateOnFocus: false });
  if (!canConfigure) return null;
  return (
    <Panel title={t('claudeAnalyses.title')} icon="clock">
      <div className="stack">
        <p className="small muted">{t('claudeAnalyses.lede')}</p>
        {error ? <div className="error-text small">{describeError(error)}</div> : null}
        {!data && !error ? <div className="muted small">{t('common.loading')}</div> : null}
        {data ? <Editor key={JSON.stringify(data.settings)} data={data} models={models} onSaved={() => void mutate()} /> : null}
      </div>
    </Panel>
  );
}
