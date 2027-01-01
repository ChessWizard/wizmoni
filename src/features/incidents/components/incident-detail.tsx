'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { EscalationTarget } from '@/core/incidents/escalation';
import { describeEvent } from '@/core/incidents/events';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IncidentDetail, IncidentDirectory, IncidentEventView, IncidentItem } from '@/services/incidents/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, CommandBlock, ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { SelectBox } from '@/shared/ui/select-box';
import {
  acknowledgeIncidentAction,
  addIncidentNoteAction,
  analyseIncidentAction,
  archiveIncidentAction,
  detachFindingAction,
  draftPostmortemAction,
  mergeIncidentAction,
  pageIncidentAction,
  postIncidentUpdateAction,
  reopenIncidentAction,
  resolveIncidentAction,
  runRunbookFlowAction,
  runbookFromRuleAction,
  runbookStepAction,
  savePostmortemAction,
  setIncidentOwnerAction,
  setIncidentPolicyAction,
  setIncidentPublicAction,
  setIncidentSeverityAction,
  setIncidentTitleAction,
  silenceIncidentAction,
  templatePostmortemAction,
  unacknowledgeIncidentAction,
  unarchiveIncidentAction,
} from '../actions';
import { IncidentStatusChip, incidentTitle } from './shared';
import { ArchiveDialog } from '@/features/insights/components/finding-lifecycle';
import { DeployChange } from '@/features/reliability/components/deploys-view';
import { AttachField } from '@/features/claude-files/components/attach';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { useAttachments } from '@/features/claude-files/use-attachments';


export function IncidentDetailScreen({
  project,
  detail,
  directory,
  mergeTargets,
}: {
  project: { id: string; slug: string };
  detail: IncidentDetail;
  directory: IncidentDirectory;
  mergeTargets: IncidentItem[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const now = useNow();
  const [dialog, setDialog] = useState<'resolve' | 'edit' | 'page' | 'silence' | 'merge' | 'postmortem' | 'archive' | null>(null);
  const title = incidentTitle(locale, detail);
  const live = detail.status !== 'RESOLVED' || detail.postmortem.status === 'drafting';
  const end = detail.resolvedAt ?? now;
  const base = `/p/${project.slug}/incidents`;

  const actions = allowed('incidents.act') ? (
    <>
      {detail.status === 'OPEN' ? (
        <ActionButton variant="primary" icon="check" action={() => acknowledgeIncidentAction(detail.id)}>
          {t('incident.acknowledge')}
        </ActionButton>
      ) : null}
      {detail.status === 'ACKNOWLEDGED' ? (
        <ActionButton variant="ghost" icon="refresh" action={() => unacknowledgeIncidentAction(detail.id)}>
          {t('incident.unacknowledge')}
        </ActionButton>
      ) : null}
      {detail.status !== 'RESOLVED' ? (
        <button type="button" className="btn" onClick={() => setDialog('resolve')}>
          <Icon name="check" size={14} />
          {t('incident.resolve')}
        </button>
      ) : (
        <ActionButton icon="refresh" action={() => reopenIncidentAction(detail.id)}>
          {t('incident.reopen')}
        </ActionButton>
      )}
      {detail.archivedAt ? (
        <ActionButton variant="ghost" icon="eye" action={() => unarchiveIncidentAction(detail.id)}>
          {t('archive.unarchive')}
        </ActionButton>
      ) : null}
      <MoreMenu
        items={[
          { key: 'edit', label: t('incident.edit'), icon: 'edit', onClick: () => setDialog('edit') },
          ...(detail.status !== 'RESOLVED' && !detail.archivedAt ? [{ key: 'archive', label: t('archive.action'), icon: 'eyeOff' as const, onClick: () => setDialog('archive') }] : []),
          ...(detail.status !== 'RESOLVED' && allowed('incidents.act.page') ? [{ key: 'page', label: t('incident.page'), icon: 'phone' as const, onClick: () => setDialog('page') }] : []),
          ...(detail.status !== 'RESOLVED' && allowed('incidents.silences.manage') ? [{ key: 'silence', label: t('incident.silence'), icon: 'mute' as const, onClick: () => setDialog('silence') }] : []),
          ...(detail.status !== 'RESOLVED' && mergeTargets.length ? [{ key: 'merge', label: t('incident.merge'), icon: 'split' as const, onClick: () => setDialog('merge') }] : []),
        ]}
      />
    </>
  ) : null;

  return (
    <div className="page">
      <AutoRefresh when={live} everyMs={8000} />
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.incidents'), href: base }, { label: <span className="mono">#{detail.number}</span> }]} />}
        title={title}
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            <SeverityChip severity={detail.severity} />
            {detail.severityLocked ? <Chip tone="muted">{t('incident.severityLocked')}</Chip> : null}
            <IncidentStatusChip status={detail.status} />
            {detail.archivedAt ? <Chip tone="muted">{detail.archivedUntil ? t('archive.untilDate', { date: format.dateTime(detail.archivedUntil) }) : t('archive.untilWorse')}</Chip> : null}
            {detail.origin === 'manual' ? <Chip tone="accent">{t('incident.origin.manual')}</Chip> : null}
            <span className="small muted" title={format.dateTime(detail.startedAt)}>
              {t('incident.startedAgo', { ago: format.ago(detail.startedAt) })} · {t('incident.lasted', { duration: format.duration(Math.round((end - detail.startedAt) / 1000)) })}
            </span>
          </span>
        }
        actions={actions}
      />
      <div className="stack-lg">
        {detail.status === 'MONITORING' && detail.autoResolveAt ? <Notice tone="info">{t('incident.monitoringNotice', { at: format.dateTime(detail.autoResolveAt) })}</Notice> : null}
        {detail.silence ? <Notice tone="warn">{t('incident.silencedNotice', { at: format.dateTime(detail.silence.endsAt) })}</Notice> : null}
        {detail.summary ? (
          <Panel title={t('incident.summary')} icon="info">
            <div className="markdown small">
              <Markdown text={detail.summary} />
            </div>
          </Panel>
        ) : null}
        <div className="split">
          <div className="stack-lg">
            <FindingsPanel project={project} detail={detail} />
            <TimelinePanel detail={detail} />
          </div>
          <div className="stack-lg">
            <PeoplePanel detail={detail} directory={directory} />
            <ResourcesPanel project={project} detail={detail} />
            <ChangesPanel project={project} detail={detail} />
            <RunbooksPanel project={project} detail={detail} />
            <div id="postmortem">
              <PostmortemPanel detail={detail} projectId={project.id} onEdit={() => setDialog('postmortem')} />
            </div>
            <PublicPanel detail={detail} />
          </div>
        </div>
      </div>
      {dialog === 'resolve' ? <ResolveDialog detail={detail} onClose={() => setDialog(null)} /> : null}
      {dialog === 'archive' ? <ArchiveDialog title={t('archive.incidentTitle', { number: detail.number })} body={t('archive.incidentBody')} onArchive={(mode) => archiveIncidentAction(detail.id, mode)} onClose={() => setDialog(null)} /> : null}
      {dialog === 'edit' ? <EditDialog detail={detail} title={detail.title ?? ''} onClose={() => setDialog(null)} /> : null}
      {dialog === 'page' ? <PageDialog detail={detail} directory={directory} onClose={() => setDialog(null)} /> : null}
      {dialog === 'silence' ? <SilenceDialog incidentId={detail.id} onClose={() => setDialog(null)} /> : null}
      {dialog === 'merge' ? <MergeDialog project={project} detail={detail} targets={mergeTargets} onClose={() => setDialog(null)} /> : null}
      {dialog === 'postmortem' ? <PostmortemEditor detail={detail} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function MoreMenu({ items }: { items: { key: string; label: string; icon: 'edit' | 'phone' | 'mute' | 'split' | 'eyeOff'; onClick: () => void }[] }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <div className="menu">
      <button type="button" className="btn btn-ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Icon name="menu" size={14} />
        {t('incident.more')}
      </button>
      {open ? (
        <div className="menu-pop" role="menu" onMouseLeave={() => setOpen(false)}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              <Icon name={item.icon} size={14} />
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function FindingsPanel({ project, detail }: { project: { slug: string }; detail: IncidentDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  return (
    <Panel title={t('incident.findings', { active: detail.activeFindings, total: detail.findings })} icon="alert">
      {!detail.members.length ? (
        <Empty title={t('incident.noFindings')} body={detail.origin === 'manual' ? t('incident.noFindingsManual') : undefined} />
      ) : (
        <div className="stack">
          {detail.members.map((finding) => (
            <div key={finding.id} className="finding">
              <span className={`sev-bar ${finding.status === 'RESOLVED' ? 'OK' : finding.severity}`} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row spread wrap">
                  <Link className="title small" href={`/p/${project.slug}/insights?f=${finding.id}${finding.status === 'RESOLVED' ? '&status=resolved' : ''}`}>
                    {translateDynamic(locale, `rule.${finding.ruleKey}.title`, finding.params, finding.ruleKey)}
                  </Link>
                  <span className="row wrap" style={{ gap: 6 }}>
                    {finding.suppressedBy ? <Chip tone="muted">{t(`incident.hold.${finding.suppressedBy.split(':')[0]}` as MessageKey)}</Chip> : null}
                    {finding.source !== 'collector' ? <Chip tone="accent">{t(`finding.source.${finding.source}` as MessageKey)}</Chip> : null}
                    <SeverityChip severity={finding.severity} />
                    <Chip tone={finding.status === 'RESOLVED' ? 'ok' : finding.status === 'ARCHIVED' ? 'muted' : finding.status === 'ACKNOWLEDGED' ? 'warn' : 'crit'}>{t(`finding.status.${finding.status}` as MessageKey)}</Chip>
                  </span>
                </div>
                <div className="msg clamp-2">{translateDynamic(locale, `rule.${finding.ruleKey}.message`, finding.params, '')}</div>
                <div className="faint xs row wrap" style={{ marginTop: 4 }}>
                  {finding.resourceName ? <span>{finding.resourceName}</span> : null}
                  <span>· {finding.subject}</span>
                  <span title={format.dateTime(finding.firstSeenAt)}>· {format.ago(finding.firstSeenAt)}</span>
                  {finding.resolvedAt ? <span>· {t('incident.clearedAgo', { ago: format.ago(finding.resolvedAt) })}</span> : null}
                  {allowed('incidents.act') && detail.status !== 'RESOLVED' ? (
                    <ConfirmButton
                      label={t('incident.detach')}
                      small
                      variant="ghost"
                      title={t('incident.detachTitle')}
                      body={t('incident.detachBody')}
                      confirmLabel={t('incident.detach')}
                      onConfirm={() => detachFindingAction(detail.id, finding.id)}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function eventLine(event: IncidentEventView, locale: ReturnType<typeof useLocale>): { line: string; text: string | null } {
  const described = describeEvent(event.kind, event.detail);
  const params: Record<string, string | number> = { ...described.params, by: event.by ?? translateDynamic(locale, 'incident.system', undefined, 'wizmoni') };
  for (const [name, key] of Object.entries(described.refs)) params[name] = translateDynamic(locale, key, undefined, key.split('.').pop() ?? key);
  if (described.rule) params.rule = translateDynamic(locale, `rule.${described.rule.key}.title`, described.rule.params, described.rule.key);
  return { line: translateDynamic(locale, described.key, params, event.kind), text: described.text };
}

const EVENT_ICON: Record<string, 'incident' | 'alert' | 'check' | 'phone' | 'users' | 'message' | 'book' | 'flows' | 'assistant' | 'edit' | 'mute' | 'globe' | 'split' | 'upload' | 'shield'> = {
  created: 'incident',
  'finding.joined': 'alert',
  'finding.resolved': 'check',
  'finding.archived': 'mute',
  'finding.removed': 'split',
  archived: 'mute',
  unarchived: 'alert',
  severity: 'alert',
  status: 'shield',
  owner: 'users',
  title: 'edit',
  note: 'message',
  'escalation.paged': 'phone',
  'escalation.exhausted': 'phone',
  'escalation.policy': 'phone',
  'runbook.step': 'book',
  'flow.run': 'flows',
  analysis: 'assistant',
  postmortem: 'book',
  update: 'globe',
  merged: 'split',
  silenced: 'mute',
  visibility: 'globe',
  deploy: 'upload',
};

const PAGE_ERRORS = new Set(['missing', 'disabled', 'no-one-on-call', 'user-unavailable', 'no-route']);
const PAGE_ROUTES = new Set(['email', 'push', 'channel']);

function PagedList({ value }: { value: unknown }) {
  const t = useTranslator();
  if (!Array.isArray(value) || !value.length) return null;
  return (
    <ul className="paged-list xs">
      {value.map((item, index) => {
        const target = (item ?? {}) as { name?: unknown; onCall?: unknown; via?: unknown; error?: unknown };
        const name = `${String(target.name ?? '')}${target.onCall ? ` (${String(target.onCall)})` : ''}`;
        const error = typeof target.error === 'string' && target.error ? target.error : null;
        const via = Array.isArray(target.via) ? target.via.map((route) => (PAGE_ROUTES.has(String(route)) ? t(`incident.via.${String(route)}` as MessageKey) : String(route))) : [];
        return (
          <li key={index} className={error ? 'error-text' : 'muted'}>
            <Icon name={error ? 'alert' : 'check'} size={11} /> {name}
            {' · '}
            {error ? (PAGE_ERRORS.has(error) ? t(`incident.pageError.${error}` as MessageKey) : t('incident.pageError.other', { error })) : via.join(' + ')}
            {error && via.length ? ` · ${via.join(' + ')}` : ''}
          </li>
        );
      })}
    </ul>
  );
}

function TimelinePanel({ detail }: { detail: IncidentDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const modes = (['note', 'update'] as const).filter((item) => allowed(item === 'note' ? 'incidents.act.notes' : 'incidents.act.publish'));
  const [chosen, setMode] = useState<'note' | 'update'>('note');
  const mode = modes.includes(chosen) ? chosen : (modes[0] ?? 'note');
  const [text, setText] = useState('');
  const [status, setStatus] = useState<'' | 'investigating' | 'identified' | 'monitoring' | 'resolved'>('');
  const [isPublic, setPublic] = useState(detail.public);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [order, setOrder] = useState<'new' | 'old'>('new');
  const events = order === 'new' ? [...detail.events].reverse() : detail.events;
  const submit = () =>
    start(async () => {
      setError(null);
      const result = mode === 'note' ? await addIncidentNoteAction(detail.id, text) : await postIncidentUpdateAction(detail.id, { text, status: status || null, public: isPublic });
      if ('error' in result) setError(result.error);
      else {
        setText('');
        setStatus('');
      }
    });
  return (
    <Panel
      title={t('incident.timeline')}
      icon="clock"
      actions={<Segmented<'new' | 'old'> value={order} onChange={setOrder} options={[{ value: 'new', label: t('incident.newestFirst') }, { value: 'old', label: t('incident.oldestFirst') }]} />}
    >
      {modes.length ? (
        <form
          className="stack"
          style={{ marginBottom: 16 }}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Segmented<'note' | 'update'> value={mode} onChange={setMode} options={modes.map((value) => ({ value, label: t(value === 'note' ? 'incident.addNote' : 'incident.postUpdate') }))} />
          <textarea className="input" rows={3} value={text} onChange={(event) => setText(event.target.value)} placeholder={t(mode === 'note' ? 'incident.notePlaceholder' : 'incident.updatePlaceholder')} maxLength={8000} />
          {mode === 'update' ? (
            <div className="row wrap" style={{ gap: 12 }}>
              <SelectBox className="select input-sm" value={status} onChange={(event) => setStatus(event.target.value as typeof status)} aria-label={t('incident.updateStatusLabel')}>
                <option value="">{t('incident.updateStatusNone')}</option>
                {(['investigating', 'identified', 'monitoring', 'resolved'] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`incident.updateStatus.${value}`)}
                  </option>
                ))}
              </SelectBox>
              <label className="check">
                <input type="checkbox" checked={isPublic} onChange={(event) => setPublic(event.target.checked)} />
                {t('incident.updatePublic')}
              </label>
              <span className="hint">{t('incident.updateHint')}</span>
            </div>
          ) : null}
          <div className="row">
            <button type="submit" className="btn btn-sm btn-primary" disabled={pending || !text.trim()}>
              {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="send" size={13} />}
              {t(mode === 'note' ? 'incident.addNote' : 'incident.postUpdate')}
            </button>
            {error ? <span className="error-text small">{t(error as MessageKey)}</span> : null}
          </div>
        </form>
      ) : null}
      <ol className="timeline">
        {events.map((event) => {
          const { line, text: body } = eventLine(event, locale);
          return (
            <li key={event.id} className={`timeline-item kind-${event.kind.replace('.', '-')}`}>
              <span className="timeline-dot">
                <Icon name={EVENT_ICON[event.kind] ?? 'info'} size={12} />
              </span>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="small">
                  {line}
                  {event.public ? (
                    <>
                      {' '}
                      <Chip tone="info">{t('incident.public')}</Chip>
                    </>
                  ) : null}
                </div>
                {body ? <div className="timeline-text small">{body}</div> : null}
                {event.kind === 'escalation.paged' ? <PagedList value={event.detail.targets} /> : null}
                <div className="faint xs" title={format.dateTime(event.at)}>
                  {format.dateTime(event.at)} · {format.ago(event.at)}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function PeoplePanel({ detail, directory }: { detail: IncidentDetail; directory: IncidentDirectory }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [pending, start] = useTransition();
  const userName = new Map(directory.users.map((user) => [user.id, user.name]));
  const channelName = new Map(directory.channels.map((channel) => [channel.id, channel.name]));
  const scheduleName = new Map(directory.schedules.map((schedule) => [schedule.id, schedule.name]));
  const targetName = (target: EscalationTarget) => (target.type === 'user' ? userName.get(target.id) : target.type === 'channel' ? channelName.get(target.id) : scheduleName.get(target.id)) ?? '?';
  return (
    <Panel title={t('incident.response')} icon="users">
      <div className="stack">
        <div className="field">
          <label htmlFor="inc-owner">{t('incident.owner')}</label>
          <SelectBox id="inc-owner" className="select" disabled={!allowed('incidents.act') || pending} value={detail.ownerId ?? ''} onChange={(event) => start(() => setIncidentOwnerAction(detail.id, event.target.value || null))}>
            <option value="">{t('incident.noOwner')}</option>
            {directory.users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="inc-severity">{t('incident.field.severity')}</label>
          <SelectBox
            id="inc-severity"
            className="select"
            disabled={!allowed('incidents.act') || pending}
            value={detail.severityLocked ? detail.severity : 'auto'}
            onChange={(event) => start(() => setIncidentSeverityAction(detail.id, event.target.value === 'auto' ? null : event.target.value))}
          >
            <option value="auto">{t('incident.severityAuto', { severity: t(`severity.${detail.severity}`) })}</option>
            {(['INFO', 'WARN', 'CRIT'] as const).map((value) => (
              <option key={value} value={value}>
                {t(`severity.${value}`)}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="inc-policy-pick">{t('incident.field.policy')}</label>
          <SelectBox id="inc-policy-pick" className="select" disabled={!allowed('incidents.act') || pending} value={detail.escalationChoice === 'policy' && detail.escalation ? detail.escalation.policyId : detail.escalationChoice === 'off' ? 'off' : 'default'} onChange={(event) => start(() => setIncidentPolicyAction(detail.id, event.target.value))}>
            <option value="default">
              {t('incident.defaultPolicy')}
              {directory.policies.find((policy) => policy.isDefault) ? ` · ${directory.policies.find((policy) => policy.isDefault)?.name}` : ''}
            </option>
            <option value="off">{t('incident.noPolicy')}</option>
            {directory.policies.map((policy) => (
              <option key={policy.id} value={policy.id}>
                {policy.name}
              </option>
            ))}
          </SelectBox>
        </div>
        {detail.acknowledgedAt ? <div className="small muted">{t('incident.acknowledgedAfter', { duration: format.duration(Math.round((detail.acknowledgedAt - detail.startedAt) / 1000)) })}</div> : null}
        {detail.escalation ? (
          detail.status === 'OPEN' && detail.escalation.plan.length ? (
            <div className="stack" style={{ gap: 4 }}>
              <span className="eyebrow">{t('incident.nextPages')}</span>
              {detail.escalation.plan.slice(0, 6).map((item, index) => (
                <div key={index} className="row small" style={{ gap: 6 }}>
                  <Icon name="phone" size={12} />
                  <span className="mono xs">{format.dateTime(item.at)}</span>
                  <span>
                    {t('incident.stepN', { step: item.step + 1 })}: {item.targets.map(targetName).join(', ')}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="small muted">{detail.status === 'OPEN' ? t('incident.escalationDone') : t('incident.escalationStopped')}</div>
          )
        ) : (
          <div className="small muted">{t(detail.escalationChoice === 'off' ? 'incident.escalationOff' : 'incident.escalationNone')}</div>
        )}
      </div>
    </Panel>
  );
}

function ResourcesPanel({ project, detail }: { project: { slug: string }; detail: IncidentDetail }) {
  const t = useTranslator();
  if (!detail.resources.length) return null;
  return (
    <Panel title={t('incident.affected')} icon="topology">
      <div className="stack" style={{ gap: 6 }}>
        {[...detail.resources]
          .sort((a, b) => Number(b.root) - Number(a.root) || Number(b.member) - Number(a.member))
          .map((resource) => (
            <div key={resource.id} className="row spread small">
              <Link href={`/p/${project.slug}/resources/${resource.id}`} className="row" style={{ gap: 6 }}>
                <Icon name="server" size={13} />
                {resource.name}
                <span className="faint xs">{t(`kind.${resource.kind}` as MessageKey)}</span>
              </Link>
              {resource.root ? <Chip tone="crit">{t('incident.probableRoot')}</Chip> : resource.member ? <Chip tone="warn">{t('incident.hasFindings')}</Chip> : <Chip tone="muted">{t('incident.downstream')}</Chip>}
            </div>
          ))}
        <span className="hint">{t('incident.affectedHint')}</span>
      </div>
    </Panel>
  );
}

function ChangesPanel({ project, detail }: { project: { slug: string }; detail: IncidentDetail }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <Panel
      title={t('incident.changes')}
      icon="rocket"
      actions={
        <Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/reliability?tab=deploys`}>
          {t('incident.allDeploys')}
        </Link>
      }
    >
      {!detail.changes.length ? (
        <span className="hint">{t('incident.noChanges')}</span>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {detail.changes.map((change) => (
            <div key={change.id} className="row spread small" style={{ alignItems: 'flex-start' }}>
              <div className="stack" style={{ gap: 2 }}>
                <span>
                  {change.resourceId ? <Link href={`/p/${project.slug}/resources/${change.resourceId}`}>{change.resourceName}</Link> : <span className="faint">{t('deploy.field.wholeProject')}</span>}{' '}
                  <span className="faint xs">{format.dateTime(change.at)}</span>
                </span>
                <DeployChange deploy={change} />
              </div>
              {change.suspect ? (
                <Chip tone="warn" title={t('incident.suspectHint')}>
                  {t('incident.suspect', { minutes: Math.max(0, Math.round(change.minutesBefore)) })}
                </Chip>
              ) : change.minutesBefore < 0 ? (
                <Chip tone="muted">{t('incident.changeAfter', { minutes: Math.round(-change.minutesBefore) })}</Chip>
              ) : (
                <Chip tone="muted">{t('incident.changeBefore', { minutes: Math.round(change.minutesBefore) })}</Chip>
              )}
            </div>
          ))}
          <span className="hint">{t('incident.changesHint')}</span>
        </div>
      )}
    </Panel>
  );
}

function RunbooksPanel({ project, detail }: { project: { id: string; slug: string }; detail: IncidentDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [results, setResults] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const lead = detail.members.find((member) => member.ruleKey === detail.leadRuleKey) ?? detail.members[0] ?? null;
  return (
    <Panel title={t('incident.runbooks')} icon="book" actions={<Link className="btn btn-sm btn-ghost" href={`/p/${project.slug}/incidents?tab=runbooks`}>{t('incident.allRunbooks')}</Link>}>
      {detail.runbooks.length ? (
        <div className="stack-lg">
          {detail.runbooks.map((runbook) => (
            <div key={runbook.id} className="stack" style={{ gap: 8 }}>
              <div className="row spread">
                <b className="small">{runbook.name}</b>
                <span className="faint xs">{t('runbook.progress', { done: runbook.steps.filter((step) => step.done).length, total: runbook.steps.length })}</span>
              </div>
              {runbook.description ? <div className="small muted">{runbook.description}</div> : null}
              <ol className="runbook-steps">
                {runbook.steps.map((step) => {
                  const key = `${runbook.id}:${step.id}`;
                  return (
                    <li key={step.id} className={`runbook-step${step.done ? ' is-done' : ''}`}>
                      <label className="check">
                        <input type="checkbox" checked={step.done} disabled={!allowed('incidents.runbooks.run') || pending} onChange={(event) => start(() => runbookStepAction(detail.id, runbook.id, step.id, event.target.checked))} />
                        <b className="small">{step.title}</b>
                      </label>
                      {step.body ? (
                        <div className="markdown small">
                          <Markdown text={step.body} />
                        </div>
                      ) : null}
                      {step.action.type === 'command' ? <CommandBlock command={step.action.command} /> : null}
                      {step.action.type === 'link' ? (
                        <a className="btn btn-sm" href={step.action.url} target="_blank" rel="noreferrer">
                          <Icon name="external" size={13} />
                          {t('runbook.openLink')}
                        </a>
                      ) : null}
                      {step.action.type === 'flow' && allowed('incidents.runbooks.run') ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={pending}
                          onClick={() =>
                            start(async () => {
                              if (step.action.type !== 'flow') return;
                              const result = await runRunbookFlowAction(detail.id, runbook.id, step.id, step.action.flowId);
                              setResults((current) => ({ ...current, [key]: 'error' in result ? t(result.error as MessageKey) : `${t(`flow.outcome.${result.outcome}` as MessageKey)} · ${translateDynamic(locale, result.reasonKey, result.params, result.reasonKey)}` }));
                            })
                          }
                        >
                          <Icon name="play" size={13} />
                          {t('runbook.runFlow')}
                        </button>
                      ) : null}
                      {step.action.type === 'analysis' && allowed('incidents.claude') ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={pending}
                          onClick={() =>
                            start(async () => {
                              const result = await analyseIncidentAction(detail.id);
                              if ('id' in result) router.push(`/p/${project.slug}/insights?tab=analyses&a=${result.id}`);
                            })
                          }
                        >
                          <Icon name="assistant" size={13} />
                          {t('runbook.askClaude')}
                        </button>
                      ) : null}
                      {results[key] ? <div className="xs muted">{results[key]}</div> : null}
                      {step.done && step.doneBy ? <div className="xs faint">{t('runbook.doneBy', { name: step.doneBy })}</div> : null}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      ) : lead && lead.fixes ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="small muted">{t('incident.ruleFixes')}</div>
          <ol className="runbook-steps">
            {Array.from({ length: lead.fixes }, (_, index) => (
              <li key={index} className="runbook-step small">
                {translateDynamic(locale, `rule.${lead.ruleKey}.fix.${index + 1}`, lead.params, '')}
              </li>
            ))}
          </ol>
          {allowed('incidents.runbooks.manage') ? (
            <ActionButton
              small
              icon="book"
              action={async () => {
                const result = await runbookFromRuleAction(project.id, lead.ruleKey, locale);
                if ('id' in result) router.refresh();
              }}
            >
              {t('incident.saveAsRunbook')}
            </ActionButton>
          ) : null}
        </div>
      ) : (
        <Empty title={t('incident.noRunbook')} body={t('incident.noRunbookBody')} />
      )}
    </Panel>
  );
}

function PostmortemPanel({ detail, projectId, onEdit }: { detail: IncidentDetail; projectId: string; onEdit: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const [language, setLanguage] = useState<'en' | 'tr'>(locale);
  const attachments = useAttachments('incident', projectId);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const state = detail.postmortem.status;
  const draft = () =>
    start(async () => {
      setError(null);
      const result = await draftPostmortemAction(detail.id, { model: null, effort: null, language, files: attachments.ids });
      if ('error' in result) setError(result.error);
      else attachments.clear();
    });
  return (
    <Panel
      title={t('incident.postmortem')}
      icon="book"
      actions={
        <span className="row" style={{ gap: 6 }}>
          {state ? <Chip tone={state === 'final' ? 'ok' : state === 'failed' ? 'crit' : state === 'drafting' ? 'info' : 'muted'}>{t(`postmortem.status.${state}` as MessageKey)}</Chip> : null}
          {detail.postmortem.markdown ? <ExportMenu of="postmortem" id={detail.id} /> : null}
        </span>
      }
    >
      <div className="stack">
        {state === 'drafting' ? (
          <div className="row small muted">
            <Icon name="refresh" size={13} className="spin" />
            {t('postmortem.drafting')}
          </div>
        ) : null}
        {detail.postmortem.analysisStatus === 'FAILED' && detail.postmortem.analysisError ? <div className="error-text small">{detail.postmortem.analysisError}</div> : null}
        {detail.postmortem.markdown ? (
          <div className="markdown small postmortem-view">
            <Markdown text={detail.postmortem.markdown} />
          </div>
        ) : (
          <div className="small muted">{detail.status === 'RESOLVED' ? t('postmortem.none') : t('postmortem.afterResolve')}</div>
        )}
        {allowed('incidents.postmortems') && allowed('incidents.claude') && state !== 'drafting' ? <AttachField attachments={attachments} disabled={pending} hint={t('postmortem.files')} /> : null}
        {allowed('incidents.postmortems') ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <SelectBox className="select input-sm" value={language} onChange={(event) => setLanguage(event.target.value as 'en' | 'tr')} aria-label={t('postmortem.language')}>
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </SelectBox>
            {allowed('incidents.claude') ? (
              <button type="button" className="btn btn-sm" disabled={pending || attachments.busy || state === 'drafting'} onClick={draft}>
                <Icon name="assistant" size={13} />
                {t(detail.postmortem.markdown ? 'postmortem.redraft' : 'postmortem.draft')}
              </button>
            ) : null}
            {!detail.postmortem.markdown ? (
              <ActionButton small icon="book" action={() => templatePostmortemAction(detail.id, language)}>
                {t('postmortem.template')}
              </ActionButton>
            ) : (
              <button type="button" className="btn btn-sm" onClick={onEdit}>
                <Icon name="edit" size={13} />
                {t('postmortem.edit')}
              </button>
            )}
          </div>
        ) : null}
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Panel>
  );
}

function PublicPanel({ detail }: { detail: IncidentDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [publicTitle, setPublicTitle] = useState(detail.publicTitle ?? '');
  const [pending, start] = useTransition();
  return (
    <Panel title={t('incident.statusPage')} icon="globe">
      <div className="stack">
        <label className="check">
          <input type="checkbox" checked={detail.public} disabled={!allowed('incidents.act.publish') || pending} onChange={(event) => start(() => setIncidentPublicAction(detail.id, event.target.checked, publicTitle))} />
          {t('incident.showOnStatusPage')}
        </label>
        <div className="field">
          <label htmlFor="inc-public-title">{t('incident.publicTitle')}</label>
          <div className="input-group">
            <input id="inc-public-title" className="input" value={publicTitle} onChange={(event) => setPublicTitle(event.target.value)} maxLength={200} disabled={!allowed('incidents.act.publish')} placeholder={t('incident.publicTitlePlaceholder')} />
            {allowed('incidents.act.publish') && publicTitle !== (detail.publicTitle ?? '') ? (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(() => setIncidentPublicAction(detail.id, detail.public, publicTitle))}>
                {t('common.save')}
              </button>
            ) : null}
          </div>
          <span className="hint">{t('incident.publicHint')}</span>
        </div>
      </div>
    </Panel>
  );
}

function ResolveDialog({ detail, onClose }: { detail: IncidentDetail; onClose: () => void }) {
  const t = useTranslator();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('incident.resolveTitle', { number: detail.number })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await resolveIncidentAction(detail.id, note);
                onClose();
              })
            }
          >
            <Icon name="check" size={14} />
            {t('incident.resolve')}
          </button>
        </div>
      }
    >
      <div className="stack">
        {detail.activeFindings ? <Notice tone="warn">{t('incident.resolveActive', { count: detail.activeFindings })}</Notice> : <p className="small muted">{t('incident.resolveBody')}</p>}
        <div className="field">
          <label htmlFor="inc-resolve-note">{t('incident.resolveNote')}</label>
          <textarea id="inc-resolve-note" className="input" rows={3} value={note} onChange={(event) => setNote(event.target.value)} maxLength={4000} />
        </div>
      </div>
    </Modal>
  );
}

function EditDialog({ detail, title, onClose }: { detail: IncidentDetail; title: string; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(title);
  const [summary, setSummary] = useState(detail.summary ?? '');
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('incident.edit')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await setIncidentTitleAction(detail.id, name, summary);
                onClose();
              })
            }
          >
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form-grid">
        <div className="field full">
          <label htmlFor="inc-edit-title">{t('incident.field.title')}</label>
          <input id="inc-edit-title" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} placeholder={t('incident.titleAutoHint')} />
        </div>
        <div className="field full">
          <label htmlFor="inc-edit-summary">{t('incident.field.summary')}</label>
          <textarea id="inc-edit-summary" className="input" rows={6} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={4000} />
          <span className="hint">{t('incident.summaryHint')}</span>
        </div>
      </div>
    </Modal>
  );
}

function PageDialog({ detail, directory, onClose }: { detail: IncidentDetail; directory: IncidentDirectory; onClose: () => void }) {
  const t = useTranslator();
  const [targets, setTargets] = useState<EscalationTarget[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toggle = (target: EscalationTarget, on: boolean) => setTargets((current) => (on ? [...current, target] : current.filter((item) => !(item.type === target.type && item.id === target.id))));
  const has = (target: EscalationTarget) => targets.some((item) => item.type === target.type && item.id === target.id);
  const groups: { type: EscalationTarget['type']; items: { id: string; label: string }[] }[] = [
    { type: 'schedule', items: directory.schedules.map((item) => ({ id: item.id, label: item.name })) },
    { type: 'user', items: directory.users.map((item) => ({ id: item.id, label: `${item.name} · ${item.email}` })) },
    { type: 'channel', items: directory.channels.map((item) => ({ id: item.id, label: `${item.name}${item.enabled ? '' : ` (${t('flow.off')})`}` })) },
  ];
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('incident.pageTitle', { number: detail.number })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !targets.length}
            onClick={() =>
              start(async () => {
                const result = await pageIncidentAction(detail.id, targets);
                if ('error' in result) setError(result.error);
                else onClose();
              })
            }
          >
            <Icon name="phone" size={14} />
            {t('incident.pageConfirm', { count: targets.length })}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{t('incident.pageLede')}</p>
        <div className="grid cols-3">
          {groups.map((group) => (
            <fieldset key={group.type} className="kind-group">
              <b className="small">{t(`incident.target.${group.type}` as MessageKey)}</b>
              {group.items.length ? (
                group.items.map((item) => (
                  <label key={item.id} className="check">
                    <input type="checkbox" checked={has({ type: group.type, id: item.id })} onChange={(event) => toggle({ type: group.type, id: item.id }, event.target.checked)} />
                    {item.label}
                  </label>
                ))
              ) : (
                <span className="hint">{t(`incident.noTargets.${group.type}` as MessageKey)}</span>
              )}
            </fieldset>
          ))}
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

export function SilenceDialog({ incidentId, findingId, onClose, onSilence }: { incidentId?: string; findingId?: string; onClose: () => void; onSilence?: (minutes: number, reason: string) => Promise<{ ok: true } | { error: string }> }) {
  const t = useTranslator();
  const format = useFormat();
  const [minutes, setMinutes] = useState(60);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const choices = [30, 60, 240, 720, 1440];
  return (
    <Modal
      open
      onClose={onClose}
      title={t(findingId ? 'silence.findingTitle' : 'silence.incidentTitle')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = onSilence ? await onSilence(minutes, reason) : incidentId ? await silenceIncidentAction(incidentId, minutes, reason) : { error: 'incident.error.missing' };
                if ('error' in result) setError(result.error);
                else onClose();
              })
            }
          >
            <Icon name="mute" size={14} />
            {t('silence.confirm', { duration: format.duration(minutes * 60) })}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{t(findingId ? 'silence.findingLede' : 'silence.incidentLede')}</p>
        <Segmented<string> value={String(minutes)} onChange={(value) => setMinutes(Number(value))} options={choices.map((value) => ({ value: String(value), label: format.duration(value * 60) }))} />
        <div className="field">
          <label htmlFor="silence-reason">{t('silence.reason')}</label>
          <input id="silence-reason" className="input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder={t('silence.reasonPlaceholder')} />
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

function MergeDialog({ project, detail, targets, onClose }: { project: { slug: string }; detail: IncidentDetail; targets: IncidentItem[]; onClose: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [pending, start] = useTransition();
  const target = targets.find((item) => item.id === targetId);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('incident.mergeTitle', { number: detail.number })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !target}
            onClick={() =>
              start(async () => {
                if (!target) return;
                await mergeIncidentAction(detail.id, target.id);
                router.push(`/p/${project.slug}/incidents/${target.number}`);
              })
            }
          >
            <Icon name="split" size={14} />
            {t('incident.mergeConfirm')}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{t('incident.mergeLede')}</p>
        <SelectBox className="select" value={targetId} onChange={(event) => setTargetId(event.target.value)} aria-label={t('incident.mergeInto')}>
          {targets.map((item) => (
            <option key={item.id} value={item.id}>
              #{item.number} · {incidentTitle(locale, item)}
            </option>
          ))}
        </SelectBox>
      </div>
    </Modal>
  );
}

function PostmortemEditor({ detail, onClose }: { detail: IncidentDetail; onClose: () => void }) {
  const t = useTranslator();
  const [markdown, setMarkdown] = useState(detail.postmortem.markdown ?? '');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (status: 'draft' | 'final') =>
    start(async () => {
      const result = await savePostmortemAction(detail.id, markdown, status);
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('postmortem.editTitle', { number: detail.number })}
      footer={
        <div className="row spread wrap" style={{ width: '100%' }}>
          <Segmented<'edit' | 'preview'> value={preview ? 'preview' : 'edit'} onChange={(value) => setPreview(value === 'preview')} options={[{ value: 'edit', label: t('common.edit') }, { value: 'preview', label: t('postmortem.preview') }]} />
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn" disabled={pending} onClick={() => save('draft')}>
              {t('postmortem.saveDraft')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => save('final')}>
              <Icon name="check" size={14} />
              {t('postmortem.finalize')}
            </button>
          </div>
        </div>
      }
    >
      {preview ? (
        <div className="markdown small">
          <Markdown text={markdown} />
        </div>
      ) : (
        <textarea className="textarea" style={{ minHeight: 420, width: '100%' }} value={markdown} onChange={(event) => setMarkdown(event.target.value)} spellCheck />
      )}
      {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
    </Modal>
  );
}
