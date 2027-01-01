'use client';

import type { ReactNode } from 'react';
import { useState, useTransition } from 'react';
import type { ModelOption } from '@/core/claude/models';
import { CLI_MODEL_ALIASES, effortFor, modelTraits } from '@/core/claude/models';
import type { Effort, Engine, OutputLanguage } from '@/core/claude/prompts';
import { EFFORTS, OUTPUT_LANGUAGES, RISKS } from '@/core/claude/prompts';
import type { Scope, ScopesInput } from '@/core/claude/scopes';
import { enginesFor, isBackground } from '@/core/claude/scopes';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { saveAssistantAction, setApiKeyAction, testApiKeyAction } from '../actions';
import { ClaudeAnalysesPanel } from './claude-analyses-panel';
import { FormResultLine } from './form-result';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

export interface AssistantReadiness {
  key: { masked: string | null; source: 'settings' | 'env' | 'none' };
  cli: { available: boolean; version?: string; error?: string; flags: string[] };
  machines: { online: number; total: number };
  models: { source: 'api' | 'known'; models: ModelOption[] };
}

function useForm() {
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const submit = (action: () => Promise<FormResult>) => start(async () => setResult((await action()) ?? null));
  return { result, pending, submit };
}

const ENGINE_LABEL: Record<Engine, MessageKey> = { api: 'assistant.engine.api', 'claude-code': 'assistant.engine.cli', agent: 'assistant.engine.agent' };

function EngineNotice({ engine, ready }: { engine: Engine; ready: AssistantReadiness }) {
  const t = useTranslator();
  if (engine === 'api' && !ready.key.masked) return <Notice tone="warn">{t('scope.need.key')}</Notice>;
  if (engine === 'claude-code' && !ready.cli.available) return <Notice tone="warn">{t('scope.need.cli', { error: ready.cli.error ?? '' })}</Notice>;
  if (engine === 'agent' && !ready.machines.online) return <Notice tone="info">{t('scope.need.machine')}</Notice>;
  return null;
}

function ModelEffortFields({
  scope,
  model,
  effort,
  onModel,
  onEffort,
}: {
  scope: Scope;
  model: string;
  effort: Effort;
  onModel: (value: string) => void;
  onEffort: (value: Effort) => void;
}) {
  const t = useTranslator();
  const sent = effortFor(model, effort);
  const traits = modelTraits(model);
  let hint: string = t('scope.model.hint');
  if (!traits.efforts.length) hint = t('scope.effort.none');
  else if (sent && sent !== effort) hint = t('scope.effort.mapped', { wanted: t(`settings.effort.${effort}` as MessageKey), sent: t(`settings.effort.${sent}` as MessageKey) });
  return (
    <>
      <div className="field">
        <label htmlFor={`scope-${scope}-model`}>{t('settings.model')}</label>
        <input id={`scope-${scope}-model`} className="input mono" list="claude-models" value={model} onChange={(event) => onModel(event.target.value)} autoComplete="off" spellCheck={false} />
        <span className="hint">{hint}</span>
      </div>
      <div className="field">
        <label htmlFor={`scope-${scope}-effort`}>{t('scope.effort')}</label>
        <SelectBox id={`scope-${scope}-effort`} className="select" value={effort} onChange={(event) => onEffort(event.target.value as Effort)}>
          {EFFORTS.map((value) => (
            <option key={value} value={value}>
              {t(`settings.effort.${value}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </div>
    </>
  );
}

function ScopeCard({ scope, children, ready, engine, active }: { scope: Scope; children: ReactNode; ready: AssistantReadiness; engine: Engine; active: boolean }) {
  const t = useTranslator();
  return (
    <fieldset className="scope-card">
      <legend>
        <span className="row" style={{ gap: 8 }}>
          <b>{t(`scope.${scope}.title` as MessageKey)}</b>
          <Chip tone={isBackground(scope) ? 'info' : 'muted'}>{t(isBackground(scope) ? 'scope.background' : 'scope.interactive')}</Chip>
        </span>
      </legend>
      <p className="hint">{t(`scope.${scope}.hint` as MessageKey)}</p>
      <div className="form-grid">{children}</div>
      {active ? <EngineNotice engine={engine} ready={ready} /> : null}
    </fieldset>
  );
}

function EngineField({ scope, value, onChange }: { scope: Scope; value: Engine; onChange: (value: Engine) => void }) {
  const t = useTranslator();
  const engines = enginesFor(scope);
  return (
    <div className="field full">
      <span className="label">{t('settings.engine')}</span>
      {engines.length > 1 ? (
        <Segmented value={value} onChange={onChange} options={engines.map((engine) => ({ value: engine, label: t(ENGINE_LABEL[engine]) }))} />
      ) : (
        <span className="row" style={{ gap: 8 }}>
          <Chip tone="accent">{t('assistant.engine.api')}</Chip>
          <span className="hint">{t('scope.apiOnly')}</span>
        </span>
      )}
    </div>
  );
}

/** Engine, model and effort for each place the assistant works, and when the background ones run. */
export function AssistantPanel({ initial, ready, canConfigure }: { initial: ScopesInput; ready: AssistantReadiness; canConfigure: boolean }) {
  const t = useTranslator();
  const [value, setValue] = useState(initial);
  const [newKey, setNewKey] = useState('');
  const form = useForm();
  const keyForm = useForm();
  const patch = <S extends Scope>(scope: S, next: Partial<ScopesInput[S]>) => setValue((current) => ({ ...current, [scope]: { ...current[scope], ...next } }));
  const hardened = ready.cli.flags.includes('--tools');
  return (
    <div className="stack-lg">
      <Panel title={t('settings.assistant')} icon="assistant">
        <div className="stack-lg">
          <Kv
            items={[
              [
                t('settings.key.status'),
                ready.key.masked ? (
                  <span className="row" style={{ gap: 6 }}>
                    <span className="mono">{ready.key.masked}</span>
                    <Chip tone="ok">{t(`settings.key.source.${ready.key.source}`)}</Chip>
                  </span>
                ) : (
                  <Chip tone="warn">{t('settings.key.source.none')}</Chip>
                ),
              ],
              [
                t('settings.cli.status'),
                ready.cli.available ? (
                  <span className="row wrap" style={{ gap: 6 }}>
                    <Chip tone="ok">{t('settings.cli.ready')}</Chip>
                    <span className="mono xs">{ready.cli.version}</span>
                    {hardened ? <Chip tone="info">{t('machines.limit.tools')}</Chip> : null}
                  </span>
                ) : (
                  <span className="row wrap" style={{ gap: 6 }}>
                    <Chip tone="warn">{t('settings.cli.missing')}</Chip>
                    <span className="xs faint">{ready.cli.error}</span>
                  </span>
                ),
              ],
              [
                t('machines.title'),
                <Chip key="machines" tone={ready.machines.online ? 'ok' : 'muted'}>
                  {t('machines.summary', { online: ready.machines.online, total: ready.machines.total })}
                </Chip>,
              ],
            ]}
          />
          {canConfigure ? (
            <form
              className="form"
              onSubmit={(event) => {
                event.preventDefault();
                form.submit(() => saveAssistantAction(value));
              }}
            >
              <datalist id="claude-models">
                {ready.models.models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
                {CLI_MODEL_ALIASES.map((alias) => (
                  <option key={alias} value={alias}>
                    {t('scope.alias')}
                  </option>
                ))}
              </datalist>
              <span className="hint">{ready.models.source === 'api' ? t('scope.models.api', { count: ready.models.models.length }) : t('scope.models.known')}</span>

              <ScopeCard scope="chat" ready={ready} engine={value.chat.engine} active>
                <EngineField scope="chat" value={value.chat.engine} onChange={(engine) => patch('chat', { engine })} />
                <ModelEffortFields scope="chat" model={value.chat.model} effort={value.chat.effort} onModel={(model) => patch('chat', { model })} onEffort={(effort) => patch('chat', { effort })} />
              </ScopeCard>

              <ScopeCard scope="analysis" ready={ready} engine={value.analysis.engine} active>
                <EngineField scope="analysis" value={value.analysis.engine} onChange={(engine) => patch('analysis', { engine })} />
                <ModelEffortFields
                  scope="analysis"
                  model={value.analysis.model}
                  effort={value.analysis.effort}
                  onModel={(model) => patch('analysis', { model })}
                  onEffort={(effort) => patch('analysis', { effort })}
                />
              </ScopeCard>

              <ScopeCard scope="auto" ready={ready} engine="api" active={value.auto.enabled}>
                <div className="field full">
                  <label className="check">
                    <input type="checkbox" checked={value.auto.enabled} onChange={(event) => patch('auto', { enabled: event.target.checked })} />
                    {t('scope.auto.enabled')}
                  </label>
                </div>
                <EngineField scope="auto" value="api" onChange={() => undefined} />
                <ModelEffortFields scope="auto" model={value.auto.model} effort={value.auto.effort} onModel={(model) => patch('auto', { model })} onEffort={(effort) => patch('auto', { effort })} />
                <div className="field">
                  <label htmlFor="scope-auto-severity">{t('scope.auto.severity')}</label>
                  <SelectBox id="scope-auto-severity" className="select" value={value.auto.severity} onChange={(event) => patch('auto', { severity: event.target.value as 'WARN' | 'CRIT' })}>
                    <option value="CRIT">{t('severity.CRIT')}</option>
                    <option value="WARN">{t('scope.auto.warnAndUp')}</option>
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="scope-auto-limit">{t('scope.auto.dailyLimit')}</label>
                  <input id="scope-auto-limit" className="input" type="number" min={1} max={500} value={value.auto.dailyLimit} onChange={(event) => patch('auto', { dailyLimit: Number(event.target.value) })} />
                  <span className="hint">{t('scope.auto.dailyLimitHint')}</span>
                </div>
                <LanguageField scope="auto" value={value.auto.language} onChange={(language) => patch('auto', { language })} />
              </ScopeCard>

              <ScopeCard scope="review" ready={ready} engine="api" active={value.review.enabled}>
                <div className="field full">
                  <label className="check">
                    <input type="checkbox" checked={value.review.enabled} onChange={(event) => patch('review', { enabled: event.target.checked })} />
                    {t('scope.review.enabled')}
                  </label>
                </div>
                <EngineField scope="review" value="api" onChange={() => undefined} />
                <ModelEffortFields
                  scope="review"
                  model={value.review.model}
                  effort={value.review.effort}
                  onModel={(model) => patch('review', { model })}
                  onEffort={(effort) => patch('review', { effort })}
                />
                <div className="field">
                  <label htmlFor="scope-review-every">{t('scope.review.everyHours')}</label>
                  <input id="scope-review-every" className="input" type="number" min={1} max={168} value={value.review.everyHours} onChange={(event) => patch('review', { everyHours: Number(event.target.value) })} />
                </div>
                <div className="field">
                  <label htmlFor="scope-review-notify">{t('scope.review.notifyRisk')}</label>
                  <SelectBox id="scope-review-notify" className="select" value={value.review.notifyRisk} onChange={(event) => patch('review', { notifyRisk: event.target.value as ScopesInput['review']['notifyRisk'] })}>
                    {RISKS.map((risk) => (
                      <option key={risk} value={risk}>
                        {t(`analysis.risk.${risk}` as MessageKey)}
                      </option>
                    ))}
                  </SelectBox>
                  <span className="hint">{t('scope.review.notifyHint')}</span>
                </div>
                <LanguageField scope="review" value={value.review.language} onChange={(language) => patch('review', { language })} />
              </ScopeCard>

              <div className="field full">
                <label className="check">
                  <input type="checkbox" checked={value.fallbacks} onChange={(event) => setValue((current) => ({ ...current, fallbacks: event.target.checked }))} />
                  {t('settings.fallbacks')}
                </label>
                <span className="hint">{t('settings.fallbacksHint')}</span>
              </div>
              <div className="field full">
                <label className="check">
                  <input type="checkbox" checked={value.history} onChange={(event) => setValue((current) => ({ ...current, history: event.target.checked }))} />
                  {t('settings.history')}
                </label>
                <span className="hint">{t('settings.historyHint')}</span>
              </div>
              <div className="field full">
                <label className="check">
                  <input type="checkbox" checked={value.sandbox} onChange={(event) => setValue((current) => ({ ...current, sandbox: event.target.checked }))} />
                  {t('settings.sandbox')}
                </label>
                <span className="hint">{t('settings.sandboxHint')}</span>
              </div>
              <FormResultLine result={form.result} />
              <div className="row">
                <button type="submit" className="btn btn-primary" disabled={form.pending}>
                  <Icon name="check" size={16} />
                  {t('common.save')}
                </button>
              </div>
            </form>
          ) : null}
          {canConfigure ? (
            <form
              className="form"
              onSubmit={(event) => {
                event.preventDefault();
                keyForm.submit(async () => {
                  const outcome = await setApiKeyAction(newKey);
                  if (outcome && 'ok' in outcome) setNewKey('');
                  return outcome;
                });
              }}
            >
              <div className="field">
                <label htmlFor="set-key">{t('settings.key.new')}</label>
                <PasswordInput id="set-key" className="input mono" value={newKey} onChange={(event) => setNewKey(event.target.value)} placeholder="sk-ant-…" autoComplete="off" />
                <span className="hint">{t('settings.key.hint')}</span>
              </div>
              <FormResultLine result={keyForm.result} />
              <div className="row wrap">
                <button type="submit" className="btn btn-primary" disabled={keyForm.pending || !newKey.trim()}>
                  <Icon name="key" size={16} />
                  {t('settings.key.save')}
                </button>
                <button type="button" className="btn" disabled={keyForm.pending} onClick={() => keyForm.submit(() => testApiKeyAction())}>
                  <Icon name="zap" size={16} />
                  {t('settings.key.test')}
                </button>
                {ready.key.source === 'settings' ? (
                  <button type="button" className="btn btn-ghost" disabled={keyForm.pending} onClick={() => keyForm.submit(() => setApiKeyAction(null))}>
                    <Icon name="trash" size={16} />
                    {t('settings.key.clear')}
                  </button>
                ) : null}
              </div>
            </form>
          ) : null}
        </div>
      </Panel>
      <ClaudeAnalysesPanel canConfigure={canConfigure} models={ready.models.models} />
    </div>
  );
}

/** The language the plans of a background scope are written in, since nobody is there to choose. */
function LanguageField({ scope, value, onChange }: { scope: 'auto' | 'review'; value: OutputLanguage; onChange: (language: OutputLanguage) => void }) {
  const t = useTranslator();
  return (
    <div className="field">
      <label htmlFor={`scope-${scope}-language`}>{t('analysis.language')}</label>
      <SelectBox id={`scope-${scope}-language`} className="select" value={value} onChange={(event) => onChange(event.target.value as OutputLanguage)}>
        {OUTPUT_LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {t(`analysis.languageName.${language}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
      <span className="hint">{t(`scope.${scope}.languageHint` as MessageKey)}</span>
    </div>
  );
}
