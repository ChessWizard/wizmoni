'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { IncidentCounts, IncidentFilter, IncidentItem } from '@/services/incidents/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { LoadMore, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { SelectBox } from '@/shared/ui/select-box';
import type { IncidentBulkAction } from '@/core/insights/lifecycle';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BulkChoice } from '@/features/insights/components/finding-lifecycle';
import { BulkBar, PickBox } from '@/features/insights/components/finding-lifecycle';
import { bulkIncidentsAction, declareIncidentAction, loadIncidentsAction } from '../actions';
import { IncidentStatusChip, MultiPick, incidentTitle } from './shared';

const NO_INCIDENTS: PageOf<IncidentItem> = { items: [], next: null };

type Severity = 'INFO' | 'WARN' | 'CRIT';

export function IncidentsList({
  project,
  first,
  filter,
  counts,
  resources,
  policies,
}: {
  project: { id: string; slug: string };
  first: PageOf<IncidentItem>;
  filter: IncidentFilter;
  counts: IncidentCounts;
  resources: { id: string; name: string; kind: string }[];
  policies: { id: string; name: string; isDefault: boolean }[];
}) {
  const allowed = useAllowed();
  const now = useNow();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const list = usePaged(first, (cursor) => loadIncidentsAction(project.id, filter, cursor));
  const [archivedFirst, setArchivedFirst] = useState<PageOf<IncidentItem> | null>(null);
  const archivedList = usePaged(archivedFirst ?? NO_INCIDENTS, (cursor) => loadIncidentsAction(project.id, 'archived', cursor));
  const [loadingArchived, startArchived] = useTransition();
  const [picked, setPicked] = useState<string[]>([]);
  const archivedView = archivedFirst !== null;
  const shown = archivedView ? archivedList : list;
  const view: IncidentFilter = archivedView ? 'archived' : filter;
  const visible = new Set(shown.items.map((item) => item.id));
  const chosen = picked.filter((id) => visible.has(id));
  const loadArchived = () =>
    startArchived(async () => {
      const page = await loadIncidentsAction(project.id, 'archived', null);
      archivedList.reset();
      setArchivedFirst(page);
    });
  const pick = (value: IncidentFilter) => {
    setPicked([]);
    if (value === 'archived') {
      loadArchived();
      router.replace(`${base}?filter=archived`, { scroll: false });
      return;
    }
    setArchivedFirst(null);
    router.replace(value === 'active' ? base : `${base}?filter=${value}`, { scroll: false });
  };
  const bulk = async (action: IncidentBulkAction, mode?: 'escalates' | '1h' | '24h' | '7d') => {
    const outcome = await bulkIncidentsAction(project.id, { ids: chosen, action, ...(mode ? { mode } : {}) });
    if (!('error' in outcome)) {
      setPicked([]);
      list.reset();
      if (archivedView) loadArchived();
    }
    return outcome;
  };
  const choices: BulkChoice[] =
    view === 'archived'
      ? [{ key: 'unarchive', label: t('archive.unarchive'), icon: 'eye', run: () => bulk('unarchive') }]
      : [
          { key: 'acknowledge', label: t('incident.acknowledge'), icon: 'check', run: () => bulk('acknowledge') },
          { key: 'resolve', label: t('incident.resolve'), icon: 'check', run: () => bulk('resolve') },
        ];
  const [declaring, setDeclaring] = useState(false);
  const base = `/p/${project.slug}/incidents`;
  const tiles: { key: string; value: string; tone?: 'crit' | 'warn' | 'ok'; sub: string }[] = [
    { key: 'open', value: String(counts.open), tone: counts.open ? 'crit' : 'ok', sub: t('incidents.tile.openSub') },
    { key: 'acknowledged', value: String(counts.acknowledged), tone: counts.acknowledged ? 'warn' : undefined, sub: t('incidents.tile.acknowledgedSub') },
    { key: 'monitoring', value: String(counts.monitoring), sub: t('incidents.tile.monitoringSub') },
    { key: 'mtta', value: counts.mttaMin === null ? '—' : format.duration(Math.round(counts.mttaMin * 60)), sub: t('incidents.tile.mttaSub') },
    { key: 'mttr', value: counts.mttrMin === null ? '—' : format.duration(Math.round(counts.mttrMin * 60)), sub: t('incidents.tile.mttrSub', { count: counts.resolved30d }) },
  ];

  return (
    <div className="stack-lg">
      <div className="grid cols-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {tiles.map((tile) => (
          <div key={tile.key} className={`panel tile${tile.tone ? ` ${tile.tone}` : ''}`}>
            <span className="tile-label">{t(`incidents.tile.${tile.key}` as MessageKey)}</span>
            <span className="tile-value">{tile.value}</span>
            <span className="tile-sub">{tile.sub}</span>
          </div>
        ))}
      </div>
      <Panel
        title={t('incidents.list')}
        icon="incident"
        actions={
          <>
            <Segmented<IncidentFilter>
              value={view}
              onChange={pick}
              options={(['active', 'resolved', 'archived', 'all'] as const).map((value) => ({
                value,
                label: value === 'archived' ? `${t('incidents.filter.archived')}${counts.archived ? ` · ${counts.archived}` : ''}${loadingArchived ? '…' : ''}` : t(`incidents.filter.${value}`),
              }))}
            />
            {allowed('incidents.act') ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setDeclaring(true)}>
                <Icon name="plus" size={13} />
                {t('incidents.declare')}
              </button>
            ) : null}
          </>
        }
      >
        {!shown.items.length ? (
          <Empty title={t(view === 'active' ? 'incidents.none.active' : view === 'archived' ? 'incidents.none.archived' : 'incidents.none.any')} body={t(view === 'archived' ? 'incidents.archivedHint' : 'incidents.none.body')} />
        ) : (
          <div className="stack">
            {allowed('incidents.act') && shown.items.length > 1 ? (
              <label className="check small">
                <input type="checkbox" checked={chosen.length === shown.items.length} onChange={(event) => setPicked(event.target.checked ? shown.items.map((item) => item.id) : [])} />
                {t('bulk.selectAll')}
              </label>
            ) : null}
            {shown.items.map((item) => {
              const end = item.resolvedAt ?? now;
              return (
                <div key={item.id} className="trust-pick">
                  {allowed('incidents.act') ? <PickBox checked={chosen.includes(item.id)} label={t('bulk.pick')} onChange={(on) => setPicked((current) => (on ? [...current.filter((id) => id !== item.id), item.id] : current.filter((id) => id !== item.id)))} /> : null}
                  <Link href={`${base}/${item.number}`} className="finding">
                  <span className={`sev-bar ${item.status === 'RESOLVED' ? 'OK' : item.severity}`} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="row spread wrap">
                      <span className="title small">
                        <span className="faint mono">#{item.number}</span> {incidentTitle(locale, item)}
                      </span>
                      <span className="row wrap" style={{ gap: 6 }}>
                        {item.origin === 'manual' ? <Chip tone="accent">{t('incident.origin.manual')}</Chip> : null}
                        {item.public ? <Chip tone="info">{t('incident.public')}</Chip> : null}
                        {item.postmortemStatus === 'final' ? <Chip tone="ok">{t('incident.postmortemFinal')}</Chip> : item.postmortemStatus ? <Chip tone="muted">{t('incident.postmortemDraft')}</Chip> : null}
                        {item.archivedAt ? <Chip tone="muted">{item.archivedUntil ? t('archive.untilDate', { date: format.dateTime(item.archivedUntil) }) : t('archive.untilWorse')}</Chip> : null}
                        <SeverityChip severity={item.severity} />
                        <IncidentStatusChip status={item.status} />
                      </span>
                    </div>
                    <div className="faint xs row wrap" style={{ marginTop: 4 }}>
                      {item.rootName ? (
                        <>
                          <span>
                            {t('incident.root')}: <b>{item.rootName}</b>
                          </span>
                          ·
                        </>
                      ) : null}
                      <span>{t('incident.findingsCount', { active: item.activeFindings, total: item.findings })}</span>·<span title={format.dateTime(item.startedAt)}>{format.ago(item.startedAt)}</span>·
                      <span>{format.duration(Math.round((end - item.startedAt) / 1000))}</span>
                      {item.owner ? <span>· {item.owner}</span> : null}
                    </div>
                  </div>
                  </Link>
                </div>
              );
            })}
            <LoadMore shown={shown.items.length} next={shown.next} pending={shown.pending} error={shown.error} onMore={shown.loadMore} />
            {allowed('incidents.act') ? <BulkBar count={chosen.length} choices={choices} archive={view === 'archived' ? null : (mode) => bulk('archive', mode)} onClear={() => setPicked([])} onDone={() => undefined} /> : null}
          </div>
        )}
      </Panel>
      {declaring ? <DeclareDialog project={project} resources={resources} policies={policies} onClose={() => setDeclaring(false)} /> : null}
    </div>
  );
}

function DeclareDialog({ project, resources, policies, onClose }: { project: { id: string; slug: string }; resources: { id: string; name: string; kind: string }[]; policies: { id: string; name: string; isDefault: boolean }[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<Severity>('CRIT');
  const [summary, setSummary] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [policyId, setPolicyId] = useState<string>(policies.find((policy) => policy.isDefault)?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      setError(null);
      const result = await declareIncidentAction(project.id, { title, severity, summary, resourceIds: picked, policyId: policyId || null });
      if ('error' in result) setError(result.error);
      else router.push(`/p/${project.slug}/incidents/${result.number}`);
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('incidents.declare')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !title.trim()} onClick={submit}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="incident" size={14} />}
            {t('incidents.declareConfirm')}
          </button>
        </div>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="small muted">{t('incidents.declareLede')}</p>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="inc-title">{t('incident.field.title')}</label>
            <input id="inc-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required autoFocus />
          </div>
          <div className="field">
            <span className="label">{t('incident.field.severity')}</span>
            <Segmented<Severity> value={severity} onChange={setSeverity} options={(['INFO', 'WARN', 'CRIT'] as const).map((value) => ({ value, label: t(`severity.${value}`) }))} />
          </div>
          <div className="field">
            <label htmlFor="inc-policy">{t('incident.field.policy')}</label>
            <SelectBox id="inc-policy" className="select" value={policyId} onChange={(event) => setPolicyId(event.target.value)}>
              <option value="">{t('incident.noPolicy')}</option>
              {policies.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {policy.name}
                  {policy.isDefault ? ` · ${t('escalation.default')}` : ''}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field full">
            <label htmlFor="inc-summary">{t('incident.field.summary')}</label>
            <textarea id="inc-summary" className="input" rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={4000} />
          </div>
          <div className="field full">
            <span className="label">{t('incident.field.resources')}</span>
            <MultiPick options={resources.map((resource) => ({ id: resource.id, label: `${resource.name} · ${t(`kind.${resource.kind}` as MessageKey)}` }))} value={picked} onChange={setPicked} />
            <span className="hint">{t('incident.field.resourcesHint')}</span>
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </form>
    </Modal>
  );
}
