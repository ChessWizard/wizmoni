'use client';

import { useState, useTransition } from 'react';
import type { EscalationStep, EscalationTarget } from '@/core/incidents/escalation';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IncidentDirectory, PolicyRow } from '@/services/incidents/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deletePolicyAction, savePolicyAction } from '../actions';

type Severity = 'INFO' | 'WARN' | 'CRIT';

function targetKey(target: EscalationTarget): string {
  return `${target.type}:${target.id}`;
}

export function EscalationView({ project, rows, directory }: { project: { id: string; slug: string }; rows: PolicyRow[]; directory: IncidentDirectory }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<PolicyRow | 'new' | null>(null);
  const names = targetNames(directory);
  return (
    <div className="stack-lg">
      <Panel
        title={t('escalation.title')}
        icon="phone"
        actions={
          allowed('incidents.escalation.manage') ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={13} />
              {t('escalation.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted" style={{ marginBottom: 12 }}>
          {t('escalation.lede')}
        </p>
        {!rows.length ? (
          <Empty title={t('escalation.none')} body={t('escalation.noneBody')} />
        ) : (
          <div className="grid cols-2">
            {rows.map((row) => (
              <div key={row.id} className="action-card stack" style={{ gap: 10 }}>
                <div className="row spread wrap">
                  <b>{row.name}</b>
                  <span className="row" style={{ gap: 6 }}>
                    {row.isDefault ? <Chip tone="accent">{t('escalation.default')}</Chip> : null}
                    <Chip tone="warn">≥ {t(`severity.${row.minSeverity}`)}</Chip>
                  </span>
                </div>
                <ol className="runbook-steps small">
                  {row.steps.map((step, index) => (
                    <li key={index}>
                      <span className="faint">{index === 0 ? t('escalation.atStart', { minutes: step.delayMin }) : t('escalation.after', { minutes: step.delayMin })}</span> {step.targets.map((target) => names(target)).join(', ')}
                    </li>
                  ))}
                </ol>
                <div className="faint xs">
                  {row.repeat ? t('escalation.repeats', { count: row.repeat }) : t('escalation.noRepeat')}
                  {row.preview.length ? ` · ${t('escalation.lastPage', { duration: format.duration(Math.round(row.preview[row.preview.length - 1].at / 1000)) })}` : ''}
                </div>
                {allowed('incidents.escalation.manage') ? (
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                      <Icon name="edit" size={13} />
                      {t('common.edit')}
                    </button>
                    <ConfirmButton label={t('common.delete')} icon="trash" small variant="ghost" title={t('escalation.deleteTitle', { name: row.name })} body={t('escalation.deleteBody')} confirmLabel={t('common.delete')} onConfirm={() => deletePolicyAction(row.id)} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Panel>
      {editing ? <PolicyEditor project={project} row={editing === 'new' ? null : editing} directory={directory} first={!rows.length} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function targetNames(directory: IncidentDirectory) {
  const users = new Map(directory.users.map((user) => [user.id, user.name]));
  const schedules = new Map(directory.schedules.map((schedule) => [schedule.id, schedule.name]));
  const channels = new Map(directory.channels.map((channel) => [channel.id, channel.name]));
  return (target: EscalationTarget) => {
    if (target.type === 'user') return users.get(target.id) ?? '?';
    if (target.type === 'schedule') return `⏱ ${schedules.get(target.id) ?? '?'}`;
    return `# ${channels.get(target.id) ?? '?'}`;
  };
}

function PolicyEditor({ project, row, directory, first, onClose }: { project: { id: string }; row: PolicyRow | null; directory: IncidentDirectory; first: boolean; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [name, setName] = useState(row?.name ?? '');
  const [minSeverity, setMinSeverity] = useState<Severity>(row?.minSeverity ?? 'CRIT');
  const [steps, setSteps] = useState<EscalationStep[]>(row?.steps ?? [{ delayMin: 0, targets: [] }]);
  const [repeat, setRepeat] = useState(row?.repeat ?? 0);
  const [isDefault, setDefault] = useState(row?.isDefault ?? first);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const names = targetNames(directory);
  const options: { type: EscalationTarget['type']; id: string; label: string }[] = [
    ...directory.schedules.map((item) => ({ type: 'schedule' as const, id: item.id, label: `${t('incident.target.schedule')}: ${item.name}` })),
    ...directory.users.map((item) => ({ type: 'user' as const, id: item.id, label: `${t('incident.target.user')}: ${item.name}` })),
    ...directory.channels.map((item) => ({ type: 'channel' as const, id: item.id, label: `${t('incident.target.channel')}: ${item.name}` })),
  ];
  const setStep = (index: number, patch: Partial<EscalationStep>) => setSteps(steps.map((step, at) => (at === index ? { ...step, ...patch } : step)));
  const timeline = steps.reduce<number[]>((sums, step) => [...sums, (sums.at(-1) ?? 0) + step.delayMin], []);
  const save = () =>
    start(async () => {
      setError(null);
      const result = await savePolicyAction(project.id, row?.id ?? null, { name, minSeverity, steps, repeat, isDefault });
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? row.name : t('escalation.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !name.trim() || steps.some((step) => !step.targets.length)} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ep-name">{t('escalation.field.name')}</label>
            <input id="ep-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required autoFocus />
          </div>
          <div className="field">
            <span className="label">{t('escalation.field.minSeverity')}</span>
            <Segmented<Severity> value={minSeverity} onChange={setMinSeverity} options={(['INFO', 'WARN', 'CRIT'] as const).map((value) => ({ value, label: `≥ ${t(`severity.${value}`)}` }))} />
            <span className="hint">{t('escalation.field.minSeverityHint')}</span>
          </div>
        </div>
        <div className="stack">
          <span className="eyebrow">{t('escalation.field.steps')}</span>
          {steps.map((step, index) => (
            <div key={index} className="step-card">
              <div className="row spread wrap">
                <b className="small">{t('incident.stepN', { step: index + 1 })}</b>
                <span className="row" style={{ gap: 6 }}>
                  <span className="faint xs">{t('escalation.firesAt', { minutes: timeline[index] })}</span>
                  <button type="button" className="icon-btn" disabled={steps.length === 1} aria-label={t('common.delete')} onClick={() => setSteps(steps.filter((_, at) => at !== index))}>
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <label className="small" htmlFor={`ep-delay-${index}`}>
                  {index === 0 ? t('escalation.field.firstDelay') : t('escalation.field.delay')}
                </label>
                <input id={`ep-delay-${index}`} className="input input-sm" style={{ width: 90 }} type="number" min={0} max={1440} value={step.delayMin} onChange={(event) => setStep(index, { delayMin: Math.max(0, Math.min(1440, Number(event.target.value) || 0)) })} />
                <span className="small muted">{t('escalation.minutes')}</span>
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {step.targets.map((target) => (
                  <Chip key={targetKey(target)} tone={target.type === 'schedule' ? 'accent' : target.type === 'user' ? 'info' : 'muted'}>
                    {names(target)}
                    <button type="button" className="link-btn" aria-label={t('common.delete')} onClick={() => setStep(index, { targets: step.targets.filter((item) => targetKey(item) !== targetKey(target)) })}>
                      <Icon name="x" size={11} />
                    </button>
                  </Chip>
                ))}
                {step.targets.length < 10 ? (
                  <SelectBox
                    className="select input-sm"
                    value=""
                    onChange={(event) => {
                      const option = options.find((item) => `${item.type}:${item.id}` === event.target.value);
                      if (option) setStep(index, { targets: [...step.targets, { type: option.type, id: option.id }] });
                    }}
                    aria-label={t('escalation.addTarget')}
                  >
                    <option value="">{t('escalation.addTarget')}</option>
                    {options
                      .filter((option) => !step.targets.some((target) => target.type === option.type && target.id === option.id))
                      .map((option) => (
                        <option key={`${option.type}:${option.id}`} value={`${option.type}:${option.id}`}>
                          {option.label}
                        </option>
                      ))}
                  </SelectBox>
                ) : null}
              </div>
              {!step.targets.length ? <span className="error-text xs">{t('escalation.error.noTargets')}</span> : null}
            </div>
          ))}
          {steps.length < 10 ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSteps([...steps, { delayMin: 15, targets: [] }])}>
              <Icon name="plus" size={13} />
              {t('escalation.addStep')}
            </button>
          ) : null}
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ep-repeat">{t('escalation.field.repeat')}</label>
            <input id="ep-repeat" className="input" type="number" min={0} max={5} value={repeat} onChange={(event) => setRepeat(Math.max(0, Math.min(5, Number(event.target.value) || 0)))} />
            <span className="hint">{t('escalation.field.repeatHint', { total: format.duration((timeline[timeline.length - 1] ?? 0) * 60) })}</span>
          </div>
          <div className="field">
            <span className="label">{t('escalation.field.default')}</span>
            <label className="check">
              <input type="checkbox" checked={isDefault} onChange={(event) => setDefault(event.target.checked)} />
              {t('escalation.field.defaultLabel')}
            </label>
            <span className="hint">{t('escalation.field.defaultHint')}</span>
          </div>
        </div>
        <div className="notice small">{t('escalation.ackStops')}</div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}
