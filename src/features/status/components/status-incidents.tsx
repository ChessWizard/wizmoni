'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { StatusComponent, StatusImpact, UpdateStatus } from '@/core/status/model';
import { STATUS_IMPACTS, UPDATE_STATUSES } from '@/core/status/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BoardIncident, StatusBoard } from '@/services/status/incidents';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { withBasePath } from '@/shared/lib/base-path';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { postStatusUpdateAction, reportStatusIncidentAction, resolveStatusIncidentAction, setStatusDisplayAction } from '../actions';

type Outcome = { ok: true } | { error: string } | null;

const SEVERITY_TONE = { CRIT: 'crit', WARN: 'warn', INFO: 'info' } as const;
const SHOWN_TONE = { public: 'ok', auto: 'info', hidden: 'muted', off: 'muted' } as const;

function Message({ outcome, ok }: { outcome: Outcome; ok: MessageKey }) {
  const t = useTranslator();
  if (!outcome) return null;
  if ('error' in outcome) return <span className="error-text">{hasKey(outcome.error) ? t(outcome.error as MessageKey) : outcome.error}</span>;
  return <span className="ok-text">{t(ok)}</span>;
}

function ComponentPicker({ components, value, onChange, disabled }: { components: StatusComponent[]; value: string[]; onChange: (next: string[]) => void; disabled: boolean }) {
  const t = useTranslator();
  if (!components.length) return <span className="hint">{t('statusPage.board.noComponents')}</span>;
  return (
    <div className="row wrap" style={{ gap: 12 }}>
      {components.map((component) => (
        <label key={component.id} className="check">
          <input type="checkbox" checked={value.includes(component.id)} disabled={disabled} onChange={(event) => onChange(event.target.checked ? [...value, component.id] : value.filter((id) => id !== component.id))} />
          {component.name}
        </label>
      ))}
    </div>
  );
}

function ImpactSelect({ id, value, onChange, disabled, allowAuto }: { id: string; value: StatusImpact | null; onChange: (next: StatusImpact | null) => void; disabled: boolean; allowAuto: boolean }) {
  const t = useTranslator();
  return (
    <SelectBox id={id} className="select" value={value ?? ''} disabled={disabled} onChange={(event) => onChange((event.target.value || null) as StatusImpact | null)}>
      {allowAuto ? <option value="">{t('statusPage.impact.auto')}</option> : null}
      {STATUS_IMPACTS.map((impact) => (
        <option key={impact} value={impact}>
          {t(`statusPage.impact.${impact}` as MessageKey)}
        </option>
      ))}
    </SelectBox>
  );
}

function StatusSelect({ id, value, onChange, disabled, allowNone }: { id: string; value: UpdateStatus | null; onChange: (next: UpdateStatus | null) => void; disabled: boolean; allowNone: boolean }) {
  const t = useTranslator();
  return (
    <SelectBox id={id} className="select" value={value ?? ''} disabled={disabled} onChange={(event) => onChange((event.target.value || null) as UpdateStatus | null)}>
      {allowNone ? <option value="">{t('statusPage.board.keepStatus')}</option> : null}
      {UPDATE_STATUSES.map((status) => (
        <option key={status} value={status}>
          {t(`incident.updateStatus.${status}` as MessageKey)}
        </option>
      ))}
    </SelectBox>
  );
}

function ReportForm({ projectId, components, onDone }: { projectId: string; components: StatusComponent[]; onDone: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [impact, setImpact] = useState<StatusImpact>('degraded');
  const [chosen, setChosen] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<UpdateStatus>('investigating');
  const [page, setPage] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [pending, start] = useTransition();
  const notice = impact === 'none';

  const submit = () =>
    start(async () => {
      setOutcome(null);
      const result = await reportStatusIncidentAction(projectId, { title, impact, components: chosen, message, status, page: notice ? false : page });
      if ('error' in result) {
        setOutcome(result);
        return;
      }
      router.refresh();
      onDone();
    });

  return (
    <div className="step-card stack">
      <b>{t('statusPage.board.reportTitle')}</b>
      <div className="form-grid">
        <div className="field full">
          <label htmlFor="sp-report-title">{t('statusPage.board.field.title')}</label>
          <input id="sp-report-title" className="input" value={title} maxLength={200} placeholder={t('statusPage.board.field.titlePlaceholder')} onChange={(event) => setTitle(event.target.value)} />
          <span className="hint">{t('statusPage.board.field.titleHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="sp-report-impact">{t('statusPage.board.field.impact')}</label>
          <ImpactSelect id="sp-report-impact" value={impact} onChange={(next) => setImpact(next ?? 'degraded')} disabled={pending} allowAuto={false} />
          <span className="hint">{t(`statusPage.impact.${impact}Hint` as MessageKey)}</span>
        </div>
        <div className="field">
          <label htmlFor="sp-report-status">{t('statusPage.board.field.status')}</label>
          <StatusSelect id="sp-report-status" value={status} onChange={(next) => setStatus(next ?? 'investigating')} disabled={pending} allowNone={false} />
        </div>
        <div className="field full">
          <label>{t('statusPage.board.field.components')}</label>
          <ComponentPicker components={components} value={chosen} onChange={setChosen} disabled={pending} />
        </div>
        <div className="field full">
          <label htmlFor="sp-report-message">{t('statusPage.board.field.message')}</label>
          <textarea id="sp-report-message" className="textarea" rows={3} maxLength={4000} value={message} placeholder={t('statusPage.board.field.messagePlaceholder')} onChange={(event) => setMessage(event.target.value)} />
        </div>
      </div>
      {!notice ? (
        <label className="check">
          <input type="checkbox" checked={page} disabled={pending} onChange={(event) => setPage(event.target.checked)} />
          {t('statusPage.board.field.page')}
        </label>
      ) : null}
      <span className="hint">{notice ? t('statusPage.board.noticeHint') : t('statusPage.board.pageHint')}</span>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={pending || !title.trim()} onClick={submit}>
          {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="plus" size={16} />}
          {notice ? t('statusPage.board.publishNotice') : t('statusPage.board.publishIncident')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
        <Message outcome={outcome} ok="statusPage.board.done" />
      </div>
    </div>
  );
}

function BoardItem({ projectId, slug, incident, components }: { projectId: string; slug: string; incident: BoardIncident; components: StatusComponent[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [mode, setMode] = useState<'display' | 'update' | 'resolve' | null>(null);
  const [shown, setShown] = useState(incident.shown === 'public' || incident.shown === 'auto');
  const [publicTitle, setPublicTitle] = useState(incident.publicTitle ?? '');
  const [impact, setImpact] = useState<StatusImpact | null>(incident.impact);
  const [chosen, setChosen] = useState<string[]>(incident.components);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [pending, start] = useTransition();
  const active = incident.status !== 'RESOLVED';
  const names = (ids: string[]) => components.filter((component) => ids.includes(component.id)).map((component) => component.name);
  const touched = [...new Set([...names(incident.matched), ...names(incident.components)])];

  const run = (action: () => Promise<{ ok: true } | { error: string }>) =>
    start(async () => {
      setOutcome(null);
      const result = await action();
      setOutcome(result);
      if ('ok' in result) {
        setMode(null);
        setText('');
        router.refresh();
      }
    });

  return (
    <div className="step-card sp-board-item">
      <div className="row wrap" style={{ gap: 8 }}>
        <a className="mono small" href={withBasePath(`/p/${slug}/incidents/${incident.number}`)}>
          #{incident.number}
        </a>
        <b className="grow trunc">{incident.publicTitle || incident.title || t('statusPage.incidentUntitled')}</b>
        <Chip tone={SEVERITY_TONE[incident.severity]}>{t(`severity.${incident.severity}` as MessageKey)}</Chip>
        <Chip>{t(incident.origin === 'auto' ? 'statusPage.board.originAuto' : 'statusPage.board.originManual')}</Chip>
        <Chip tone={SHOWN_TONE[incident.shown]}>{t(`statusPage.board.shown.${incident.shown}` as MessageKey)}</Chip>
        {incident.impact ? <Chip tone={incident.impact === 'none' ? 'info' : 'warn'}>{t(`statusPage.impact.${incident.impact}` as MessageKey)}</Chip> : null}
      </div>
      <div className="xs faint row wrap" style={{ gap: 12 }}>
        <span>{t('statusPage.board.started', { when: format.ago(incident.startedAt) })}</span>
        {incident.resolvedAt ? <span>{t('statusPage.board.resolvedAt', { when: format.ago(incident.resolvedAt) })}</span> : null}
        {touched.length ? <span>{t('statusPage.board.touches', { names: touched.join(', ') })}</span> : <span>{t('statusPage.board.touchesNone')}</span>}
      </div>
      {incident.lastUpdate ? (
        <div className="small">
          <span className="faint">{t('statusPage.board.lastUpdate', { when: format.ago(incident.lastUpdate.at) })}</span>
          {incident.lastUpdate.status ? <b> · {t(`incident.updateStatus.${incident.lastUpdate.status}` as MessageKey)}</b> : null}
          <div style={{ whiteSpace: 'pre-wrap' }}>{incident.lastUpdate.text}</div>
        </div>
      ) : null}
      {allowed('reliability.statusPage.publish') ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn btn-sm" aria-pressed={mode === 'display'} onClick={() => setMode(mode === 'display' ? null : 'display')}>
            <Icon name="eye" size={14} />
            {t('statusPage.board.display')}
          </button>
          {active ? (
            <>
              <button type="button" className="btn btn-sm" aria-pressed={mode === 'update'} onClick={() => setMode(mode === 'update' ? null : 'update')}>
                <Icon name="edit" size={14} />
                {t('statusPage.board.postUpdate')}
              </button>
              <button type="button" className="btn btn-sm" aria-pressed={mode === 'resolve'} onClick={() => setMode(mode === 'resolve' ? null : 'resolve')}>
                <Icon name="check" size={14} />
                {t('statusPage.board.resolve')}
              </button>
            </>
          ) : null}
          <Message outcome={outcome} ok="statusPage.board.done" />
        </div>
      ) : null}
      {mode === 'display' ? (
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={shown} disabled={pending} onChange={(event) => setShown(event.target.checked)} />
            <b>{t('statusPage.board.showOnPage')}</b>
          </label>
          {incident.origin === 'auto' && incident.shown === 'auto' ? <span className="hint">{t('statusPage.board.autoHint')}</span> : null}
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`sp-title-${incident.id}`}>{t('statusPage.board.field.publicTitle')}</label>
              <input id={`sp-title-${incident.id}`} className="input" value={publicTitle} maxLength={200} disabled={pending} onChange={(event) => setPublicTitle(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={`sp-impact-${incident.id}`}>{t('statusPage.board.field.impact')}</label>
              <ImpactSelect id={`sp-impact-${incident.id}`} value={impact} onChange={setImpact} disabled={pending} allowAuto />
            </div>
            <div className="field full">
              <label>{t('statusPage.board.field.components')}</label>
              <ComponentPicker components={components} value={chosen} onChange={setChosen} disabled={pending} />
              <span className="hint">{t('statusPage.board.componentsHint')}</span>
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => setStatusDisplayAction(projectId, incident.id, { shown, publicTitle, impact, components: chosen }))}>
              {t('common.save')}
            </button>
          </div>
        </div>
      ) : null}
      {mode === 'update' ? (
        <div className="stack">
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`sp-status-${incident.id}`}>{t('statusPage.board.field.status')}</label>
              <StatusSelect id={`sp-status-${incident.id}`} value={status} onChange={setStatus} disabled={pending} allowNone />
            </div>
            <div className="field full">
              <label htmlFor={`sp-text-${incident.id}`}>{t('statusPage.board.field.message')}</label>
              <textarea id={`sp-text-${incident.id}`} className="textarea" rows={3} maxLength={4000} value={text} disabled={pending} onChange={(event) => setText(event.target.value)} />
            </div>
          </div>
          {incident.shown === 'off' || incident.shown === 'hidden' ? <Notice tone="warn">{t('statusPage.board.notShownHint')}</Notice> : null}
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary" disabled={pending || !text.trim()} onClick={() => run(() => postStatusUpdateAction(projectId, incident.id, { text, status }))}>
              {t('statusPage.board.publishUpdate')}
            </button>
          </div>
        </div>
      ) : null}
      {mode === 'resolve' ? (
        <div className="stack">
          <div className="field">
            <label htmlFor={`sp-resolve-${incident.id}`}>{t('statusPage.board.field.resolution')}</label>
            <textarea
              id={`sp-resolve-${incident.id}`}
              className="textarea"
              rows={3}
              maxLength={4000}
              value={text}
              placeholder={t('statusPage.board.field.resolutionPlaceholder')}
              disabled={pending}
              onChange={(event) => setText(event.target.value)}
            />
            <span className="hint">{t('statusPage.board.resolveHint')}</span>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => resolveStatusIncidentAction(projectId, incident.id, { text }))}>
              <Icon name="check" size={14} />
              {t('statusPage.board.resolveNow')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function StatusIncidentsPanel({ projectId, slug, board, components }: { projectId: string; slug: string; board: StatusBoard; components: StatusComponent[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [reporting, setReporting] = useState(false);
  return (
    <Panel
      title={t('statusPage.board.title')}
      icon="incident"
      actions={
        allowed('reliability.statusPage.publish') && board.exists && !reporting ? (
          <button type="button" className="btn btn-sm" onClick={() => setReporting(true)}>
            <Icon name="plus" size={14} />
            {t('statusPage.board.report')}
          </button>
        ) : null
      }
    >
      <div className="stack">
        <div className="small muted">{t('statusPage.board.lede')}</div>
        {!board.exists ? <Notice tone="warn">{t('statusPage.board.saveFirst')}</Notice> : null}
        {reporting ? <ReportForm projectId={projectId} components={components} onDone={() => setReporting(false)} /> : null}
        {board.exists && !board.active.length ? <div className="empty small">{t('statusPage.board.noActive')}</div> : null}
        {board.active.map((incident) => (
          <BoardItem key={incident.id} projectId={projectId} slug={slug} incident={incident} components={components} />
        ))}
        {board.resolved.length ? (
          <details>
            <summary className="small">{t('statusPage.board.recentResolved', { count: board.resolved.length })}</summary>
            <div className="stack" style={{ marginTop: 8 }}>
              {board.resolved.map((incident) => (
                <BoardItem key={incident.id} projectId={projectId} slug={slug} incident={incident} components={components} />
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}
