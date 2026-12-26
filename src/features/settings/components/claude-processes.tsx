'use client';

import { useState, useTransition } from 'react';
import type { ClaudeProcess, ProcessChoice } from '@/core/claude/processes';
import { PROCESS_GROUPS } from '@/core/claude/processes';
import { modelTraits } from '@/core/claude/models';
import type { Effort, Engine } from '@/core/claude/prompts';
import { EFFORTS } from '@/core/claude/prompts';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { saveProjectClaudeAction } from '../actions';

export interface ProcessDefaults {
  model: string;
  effort: Effort;
  engine: Engine;
}

const ENGINE_LABEL: Record<Engine, MessageKey> = { api: 'assistant.engine.api', 'claude-code': 'assistant.engine.cli', agent: 'assistant.engine.agent' };

export function ClaudeProcessesPanel({
  projectId,
  saved,
  defaults,
  models,
}: {
  projectId: string;
  saved: Partial<Record<ClaudeProcess, ProcessChoice>>;
  defaults: Record<ClaudeProcess, ProcessDefaults>;
  models: { id: string; name: string }[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [values, setValues] = useState<Partial<Record<ClaudeProcess, ProcessChoice>>>(saved);
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const nameOf = (id: string) => models.find((model) => model.id === id)?.name ?? id;
  const set = (process: ClaudeProcess, patch: Partial<ProcessChoice>) => {
    setMessage(null);
    setValues((current) => ({ ...current, [process]: { model: current[process]?.model ?? null, effort: current[process]?.effort ?? null, ...patch } }));
  };
  const save = () =>
    start(async () => {
      const result = await saveProjectClaudeAction(projectId, { processes: values });
      if (result && 'error' in result) setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
      else setMessage({ tone: 'ok', text: t('claudeProcess.saved') });
    });
  const reset = () => {
    setMessage(null);
    setValues({});
  };

  return (
    <Panel
      title={t('claudeProcess.title')}
      icon="assistant"
      actions={
        allowed('settings.claude') ? (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={pending} onClick={reset}>
              {t('claudeProcess.resetAll')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={save}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
              {t('common.save')}
            </button>
          </div>
        ) : null
      }
    >
      <div className="stack">
        <p className="small muted">{t('claudeProcess.lede')}</p>
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        {PROCESS_GROUPS.map((group) => (
          <section key={group.key} className="stack" style={{ gap: 6 }}>
            <span className="eyebrow">{t(`claudeProcess.group.${group.key}` as MessageKey)}</span>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('claudeProcess.process')}</th>
                    <th>{t('analysis.model')}</th>
                    <th>{t('analysis.effort')}</th>
                    <th>{t('settings.engine')}</th>
                  </tr>
                </thead>
                <tbody>
                  {group.processes.map((process) => {
                    const value = values[process] ?? { model: null, effort: null };
                    const base = defaults[process];
                    const model = value.model ?? base.model;
                    const effort = value.effort ?? base.effort;
                    const efforts = modelTraits(model).efforts;
                    const unsupported = efforts.length > 0 && !efforts.includes(effort);
                    const known = !value.model || models.some((item) => item.id === value.model);
                    return (
                      <tr key={process}>
                        <td>
                          <div className="stack" style={{ gap: 2 }}>
                            <b className="small">{t(`claudeProcess.${process}.name` as MessageKey)}</b>
                            <span className="xs muted">{t(`claudeProcess.${process}.hint` as MessageKey)}</span>
                          </div>
                        </td>
                        <td>
                          <SelectBox className="select select-sm" disabled={!allowed('settings.claude')} value={value.model ?? ''} onChange={(event) => set(process, { model: event.target.value || null })} aria-label={t('analysis.model')}>
                            <option value="">{t('claudeProcess.inherit', { value: nameOf(base.model) })}</option>
                            {!known && value.model ? <option value={value.model}>{value.model}</option> : null}
                            {models.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </SelectBox>
                        </td>
                        <td>
                          <div className="stack" style={{ gap: 2 }}>
                            <SelectBox className="select select-sm" disabled={!allowed('settings.claude')} value={value.effort ?? ''} onChange={(event) => set(process, { effort: (event.target.value || null) as Effort | null })} aria-label={t('analysis.effort')}>
                              <option value="">{t('claudeProcess.inherit', { value: t(`settings.effort.${base.effort}` as MessageKey) })}</option>
                              {EFFORTS.map((item) => (
                                <option key={item} value={item}>
                                  {t(`settings.effort.${item}` as MessageKey)}
                                </option>
                              ))}
                            </SelectBox>
                            {unsupported ? <span className="xs faint">{t('claudeProcess.effortFallback')}</span> : null}
                          </div>
                        </td>
                        <td>
                          <Chip tone="muted">{t(ENGINE_LABEL[base.engine])}</Chip>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        <p className="xs faint">{t('claudeProcess.footnote')}</p>
      </div>
    </Panel>
  );
}
