'use client';

import { useState, useTransition } from 'react';
import type { RunbookAction, RunbookInput } from '@/core/incidents/runbooks';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IncidentDirectory, RunbookRow } from '@/services/incidents/read';
import { RESOURCE_KINDS } from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteRunbookAction, runbookFromRuleAction, saveRunbookAction } from '../actions';
import { MultiPick } from './shared';

type Severity = 'INFO' | 'WARN' | 'CRIT';
type ActionType = RunbookAction['type'];

interface StepDraft {
  id: string;
  title: string;
  body: string;
  type: ActionType;
  flowId: string;
  url: string;
  command: string;
}

interface Draft {
  name: string;
  description: string;
  ruleKeys: string[];
  resourceIds: string[];
  kinds: string[];
  minSeverity: Severity | '';
  steps: StepDraft[];
}

const ACTION_TYPES: ActionType[] = ['none', 'flow', 'link', 'command', 'analysis'];
const KINDS = RESOURCE_KINDS;

function stepDraft(index: number, step?: RunbookRow['steps'][number]): StepDraft {
  const action = step?.action ?? { type: 'none' as const };
  return {
    id: step?.id ?? `s${index + 1}`,
    title: step?.title ?? '',
    body: step?.body ?? '',
    type: action.type,
    flowId: action.type === 'flow' ? action.flowId : '',
    url: action.type === 'link' ? action.url : '',
    command: action.type === 'command' ? action.command : '',
  };
}

function draftOf(row: RunbookRow | null): Draft {
  return {
    name: row?.name ?? '',
    description: row?.description ?? '',
    ruleKeys: row?.match.ruleKeys ?? [],
    resourceIds: row?.match.resourceIds ?? [],
    kinds: row?.match.kinds ?? [],
    minSeverity: row?.match.minSeverity ?? '',
    steps: row ? row.steps.map((step, index) => stepDraft(index, step)) : [stepDraft(0)],
  };
}

function freshId(steps: StepDraft[]): string {
  let index = steps.length + 1;
  while (steps.some((step) => step.id === `s${index}`)) index += 1;
  return `s${index}`;
}

function actionOf(step: StepDraft): RunbookAction {
  switch (step.type) {
    case 'flow':
      return { type: 'flow', flowId: step.flowId };
    case 'link':
      return { type: 'link', url: step.url.trim() };
    case 'command':
      return { type: 'command', command: step.command };
    case 'analysis':
      return { type: 'analysis' };
    default:
      return { type: 'none' };
  }
}

export function RunbooksView({ project, rows, directory, ruleKeys }: { project: { id: string; slug: string }; rows: RunbookRow[]; directory: IncidentDirectory; ruleKeys: string[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [editing, setEditing] = useState<RunbookRow | 'new' | null>(null);
  const [fromRule, setFromRule] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ruleTitle = (key: string) => translateDynamic(locale, `rule.${key}.title`, undefined, key);
  const resourceName = new Map(directory.resources.map((resource) => [resource.id, resource.name]));
  const flowName = new Map(directory.flows.map((flow) => [flow.id, flow.name]));

  return (
    <div className="stack-lg">
      <Panel
        title={t('runbooks.title')}
        icon="book"
        actions={
          allowed('incidents.runbooks.manage') ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={13} />
              {t('runbooks.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted" style={{ marginBottom: 12 }}>
          {t('runbooks.lede')}
        </p>
        {allowed('incidents.runbooks.manage') ? (
          <div className="row wrap" style={{ gap: 8, marginBottom: 16 }}>
            <SelectBox className="select input-sm" value={fromRule} onChange={(event) => setFromRule(event.target.value)} aria-label={t('runbooks.fromRule')} style={{ maxWidth: 360 }}>
              <option value="">{t('runbooks.fromRulePick')}</option>
              {ruleKeys.map((key) => (
                <option key={key} value={key}>
                  {ruleTitle(key)}
                </option>
              ))}
            </SelectBox>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!fromRule || pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const result = await runbookFromRuleAction(project.id, fromRule, locale);
                  if ('error' in result) setError(result.error);
                  else setFromRule('');
                })
              }
            >
              <Icon name="book" size={13} />
              {t('runbooks.fromRule')}
            </button>
            {error ? <span className="error-text small">{t(error as MessageKey)}</span> : null}
          </div>
        ) : null}
        {!rows.length ? (
          <Empty title={t('runbooks.none')} body={t('runbooks.noneBody')} />
        ) : (
          <div className="grid cols-2">
            {rows.map((row) => (
              <div key={row.id} className="action-card stack" style={{ gap: 8 }}>
                <div className="row spread wrap">
                  <b>{row.name}</b>
                  <span className="faint xs">{t('runbooks.steps', { count: row.steps.length })}</span>
                </div>
                {row.description ? <div className="small muted clamp-2">{row.description}</div> : null}
                <div className="row wrap" style={{ gap: 6 }}>
                  {row.match.ruleKeys.slice(0, 4).map((key) => (
                    <Chip key={key} tone="info">
                      {key.includes('*') ? key : ruleTitle(key)}
                    </Chip>
                  ))}
                  {row.match.ruleKeys.length > 4 ? <Chip tone="muted">+{row.match.ruleKeys.length - 4}</Chip> : null}
                  {row.match.kinds.map((kind) => (
                    <Chip key={kind} tone="accent">
                      {t(`kind.${kind}` as MessageKey)}
                    </Chip>
                  ))}
                  {row.match.resourceIds.map((id) => (
                    <Chip key={id} tone="muted">
                      {resourceName.get(id) ?? '?'}
                    </Chip>
                  ))}
                  {row.match.minSeverity ? <Chip tone="warn">≥ {t(`severity.${row.match.minSeverity}`)}</Chip> : null}
                  {!row.match.ruleKeys.length && !row.match.kinds.length && !row.match.resourceIds.length ? <Chip tone="muted">{t('runbooks.matchAll')}</Chip> : null}
                </div>
                <ol className="runbook-steps small">
                  {row.steps.slice(0, 5).map((step) => (
                    <li key={step.id}>
                      {step.title}
                      {step.action.type === 'flow' ? <span className="faint"> · {flowName.get(step.action.flowId) ?? t('runbooks.flowMissing')}</span> : step.action.type !== 'none' ? <span className="faint"> · {t(`runbook.action.${step.action.type}` as MessageKey)}</span> : null}
                    </li>
                  ))}
                </ol>
                <div className="row spread">
                  <span className="faint xs">{t('runbooks.updated', { ago: format.ago(row.updatedAt) })}</span>
                  {allowed('incidents.runbooks.manage') ? (
                    <span className="row">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                        <Icon name="edit" size={13} />
                        {t('common.edit')}
                      </button>
                      <ConfirmButton
                        label={t('common.delete')}
                        icon="trash"
                        small
                        variant="ghost"
                        title={t('runbooks.deleteTitle', { name: row.name })}
                        body={t('runbooks.deleteBody')}
                        confirmLabel={t('common.delete')}
                        onConfirm={() => deleteRunbookAction(row.id)}
                      />
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
      {editing ? <RunbookEditor project={project} row={editing === 'new' ? null : editing} directory={directory} ruleKeys={ruleKeys} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function RunbookEditor({ project, row, directory, ruleKeys, onClose }: { project: { id: string }; row: RunbookRow | null; directory: IncidentDirectory; ruleKeys: string[]; onClose: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const [draft, setDraft] = useState<Draft>(() => draftOf(row));
  const [pattern, setPattern] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const setStep = (index: number, patch: Partial<StepDraft>) => set('steps', draft.steps.map((step, at) => (at === index ? { ...step, ...patch } : step)));
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= draft.steps.length) return;
    const steps = [...draft.steps];
    [steps[index], steps[target]] = [steps[target], steps[index]];
    set('steps', steps);
  };
  const save = () =>
    start(async () => {
      setError(null);
      const input: RunbookInput = {
        name: draft.name,
        description: draft.description.trim() || undefined,
        match: { ruleKeys: draft.ruleKeys, resourceIds: draft.resourceIds, kinds: draft.kinds, ...(draft.minSeverity ? { minSeverity: draft.minSeverity } : {}) },
        steps: draft.steps.map((step) => ({ id: step.id, title: step.title, body: step.body, action: actionOf(step) })),
      };
      const result = await saveRunbookAction(project.id, row?.id ?? null, input);
      if ('error' in result) setError(result.error);
      else onClose();
    });
  const ruleOptions = ruleKeys.map((key) => ({ id: key, label: translateDynamic(locale, `rule.${key}.title`, undefined, key) }));
  const patterns = draft.ruleKeys.filter((key) => key.includes('*'));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? row.name : t('runbooks.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !draft.name.trim() || !draft.steps.length} onClick={save}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('common.save')}
          </button>
        </div>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="rb-name">{t('runbooks.field.name')}</label>
            <input id="rb-name" className="input" value={draft.name} onChange={(event) => set('name', event.target.value)} maxLength={120} required autoFocus />
          </div>
          <div className="field full">
            <label htmlFor="rb-desc">{t('runbooks.field.description')}</label>
            <textarea id="rb-desc" className="input" rows={2} value={draft.description} onChange={(event) => set('description', event.target.value)} maxLength={2000} />
          </div>
          <div className="field full">
            <span className="label">{t('runbooks.field.rules')}</span>
            <MultiPick options={ruleOptions} value={draft.ruleKeys.filter((key) => !key.includes('*'))} onChange={(value) => set('ruleKeys', [...value, ...patterns])} />
            <div className="row wrap" style={{ gap: 6 }}>
              {patterns.map((key) => (
                <Chip key={key} tone="info">
                  <span className="mono">{key}</span>
                  <button type="button" className="link-btn" aria-label={t('common.delete')} onClick={() => set('ruleKeys', draft.ruleKeys.filter((item) => item !== key))}>
                    <Icon name="x" size={11} />
                  </button>
                </Chip>
              ))}
              <input className="input input-sm mono" style={{ maxWidth: 220 }} placeholder="redis.*" value={pattern} onChange={(event) => setPattern(event.target.value)} aria-label={t('runbooks.field.pattern')} />
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={!pattern.trim()}
                onClick={() => {
                  set('ruleKeys', [...new Set([...draft.ruleKeys, pattern.trim()])]);
                  setPattern('');
                }}
              >
                <Icon name="plus" size={12} />
                {t('runbooks.addPattern')}
              </button>
            </div>
            <span className="hint">{t('runbooks.field.rulesHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('runbooks.field.kinds')}</span>
            <MultiPick options={KINDS.map((kind) => ({ id: kind, label: t(`kind.${kind}`) }))} value={draft.kinds} onChange={(value) => set('kinds', value)} />
          </div>
          <div className="field">
            <span className="label">{t('runbooks.field.resources')}</span>
            <MultiPick options={directory.resources.map((resource) => ({ id: resource.id, label: resource.name }))} value={draft.resourceIds} onChange={(value) => set('resourceIds', value)} empty={t('runbooks.noResources')} />
          </div>
          <div className="field full">
            <span className="label">{t('runbooks.field.minSeverity')}</span>
            <Segmented<Severity | ''>
              value={draft.minSeverity}
              onChange={(value) => set('minSeverity', value)}
              options={[{ value: '', label: t('runbooks.anySeverity') }, ...(['INFO', 'WARN', 'CRIT'] as const).map((value) => ({ value, label: `≥ ${t(`severity.${value}`)}` }))]}
            />
            <span className="hint">{t('runbooks.field.matchHint')}</span>
          </div>
        </div>
        <div className="stack">
          <span className="eyebrow">{t('runbooks.field.steps')}</span>
          {draft.steps.map((step, index) => (
            <div key={index} className="step-card">
              <div className="row spread">
                <b className="small">
                  {index + 1}. {step.title || t('runbooks.untitledStep')}
                </b>
                <span className="row" style={{ gap: 4 }}>
                  <button type="button" className="icon-btn" disabled={index === 0} aria-label={t('runbooks.moveUp')} onClick={() => move(index, -1)}>
                    <Icon name="chevron" size={13} style={{ transform: 'rotate(-90deg)' }} />
                  </button>
                  <button type="button" className="icon-btn" disabled={index === draft.steps.length - 1} aria-label={t('runbooks.moveDown')} onClick={() => move(index, 1)}>
                    <Icon name="chevron" size={13} style={{ transform: 'rotate(90deg)' }} />
                  </button>
                  <button type="button" className="icon-btn" disabled={draft.steps.length === 1} aria-label={t('common.delete')} onClick={() => set('steps', draft.steps.filter((_, at) => at !== index))}>
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
              <input className="input" value={step.title} onChange={(event) => setStep(index, { title: event.target.value })} maxLength={200} placeholder={t('runbooks.stepTitle')} aria-label={t('runbooks.stepTitle')} />
              <textarea className="input" rows={2} value={step.body} onChange={(event) => setStep(index, { body: event.target.value })} maxLength={8000} placeholder={t('runbooks.stepBody')} aria-label={t('runbooks.stepBody')} />
              <div className="row wrap" style={{ gap: 8 }}>
                <SelectBox className="select input-sm" value={step.type} onChange={(event) => setStep(index, { type: event.target.value as ActionType })} aria-label={t('runbooks.stepAction')}>
                  {ACTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`runbook.action.${type}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
                {step.type === 'flow' ? (
                  <SelectBox className="select input-sm grow" value={step.flowId} onChange={(event) => setStep(index, { flowId: event.target.value })} aria-label={t('runbooks.pickFlow')}>
                    <option value="">{t('runbooks.pickFlow')}</option>
                    {directory.flows.map((flow) => (
                      <option key={flow.id} value={flow.id}>
                        {flow.name}
                      </option>
                    ))}
                  </SelectBox>
                ) : null}
                {step.type === 'link' ? <input className="input input-sm mono grow" type="url" value={step.url} onChange={(event) => setStep(index, { url: event.target.value })} placeholder="https://…" aria-label="URL" /> : null}
              </div>
              {step.type === 'command' ? <textarea className="textarea" rows={3} value={step.command} onChange={(event) => setStep(index, { command: event.target.value })} placeholder="kubectl rollout restart deploy/worker" aria-label={t('runbook.action.command')} /> : null}
              <span className="hint">{t(`runbook.actionHint.${step.type}` as MessageKey)}</span>
            </div>
          ))}
          {draft.steps.length < 40 ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => set('steps', [...draft.steps, { ...stepDraft(draft.steps.length), id: freshId(draft.steps) }])}>
              <Icon name="plus" size={13} />
              {t('runbooks.addStep')}
            </button>
          ) : null}
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </form>
    </Modal>
  );
}
