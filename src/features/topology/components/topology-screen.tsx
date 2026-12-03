'use client';

import { useMemo, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { NatsDerived } from '@/core/nats/derive';
import type { RelationKind, ResourceKind } from '@/core/resources/kinds';
import { KIND_ROLE, relationKindsBetween } from '@/core/resources/kinds';
import type { ProjectLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { createRelationAction, deleteRelationAction } from '../actions';
import { TopologyMap } from './topology-map';

export interface NatsOption {
  id: string;
  name: string;
  derived: NatsDerived | null;
}

export interface ResourceOption {
  id: string;
  name: string;
  kind: ResourceKind;
}

/** A relation between two resources; which kinds are offered follows from their roles. */
function RelationForm({ projectId, resources, nats }: { projectId: string; resources: ResourceOption[]; nats: NatsOption[] }) {
  const t = useTranslator();
  const sources = resources.filter((resource) => KIND_ROLE[resource.kind] === 'service');
  const [fromId, setFromId] = useState(sources[0]?.id ?? '');
  const from = resources.find((resource) => resource.id === fromId);
  const targets = from ? resources.filter((resource) => resource.id !== from.id && relationKindsBetween(from.kind, resource.kind).length > 0) : [];
  const [toId, setToId] = useState(targets[0]?.id ?? '');
  const to = targets.find((resource) => resource.id === toId) ?? targets[0];
  const kinds = from && to ? relationKindsBetween(from.kind, to.kind) : [];
  const [chosen, setChosen] = useState<RelationKind>('consumes');
  const kind = kinds.includes(chosen) ? chosen : (kinds[0] ?? 'consumes');
  const [mode, setMode] = useState<'durable' | 'core'>('durable');
  const [stream, setStream] = useState('');
  const [consumer, setConsumer] = useState('');
  const [subject, setSubject] = useState('');
  const [subjects, setSubjects] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const server = nats.find((item) => item.id === to?.id)?.derived ?? null;
  const streams = server?.streams.map((item) => item.name) ?? [];
  const consumers = server?.consumers.filter((item) => item.stream === stream).map((item) => item.name) ?? [];

  if (!sources.length || !resources.some((resource) => sources.some((source) => relationKindsBetween(source.kind, resource.kind).length && source.id !== resource.id))) {
    return <Notice>{t('topology.needBoth')}</Notice>;
  }

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!to) return;
        start(async () => {
          setError(null);
          const result =
            kind === 'consumes'
              ? await createRelationAction(projectId, { kind, fromId, toId: to.id, config: { mode, stream, consumer, subject } })
              : kind === 'produces'
                ? await createRelationAction(projectId, { kind, fromId, toId: to.id, config: { stream, subjects: subjects.split(',').map((item) => item.trim()).filter(Boolean) } })
                : kind === 'uses'
                  ? await createRelationAction(projectId, { kind, fromId, toId: to.id, config: { note } })
                  : await createRelationAction(projectId, { kind, fromId, toId: to.id, config: { note } });
          if (result?.error) setError(result.error);
          else {
            setConsumer('');
            setSubject('');
            setSubjects('');
            setNote('');
          }
        });
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="rel-from">{t('relation.from')}</label>
          <select id="rel-from" className="select" value={fromId} onChange={(event) => setFromId(event.target.value)}>
            {sources.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {resource.name} · {t(`kind.${resource.kind}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rel-to">{t('relation.to')}</label>
          <select id="rel-to" className="select" value={to?.id ?? ''} onChange={(event) => setToId(event.target.value)}>
            {targets.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {resource.name} · {t(`kind.${resource.kind}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {kinds.length > 1 ? <Segmented value={kind} onChange={setChosen} options={kinds.map((value) => ({ value, label: t(`relation.${value}`) }))} /> : null}
      <span className="hint">{t(`relation.${kind}Hint`)}</span>
      <div className="form-grid">
        {kind === 'calls' || kind === 'uses' ? (
          <div className="field full">
            <label htmlFor="rel-note">{t('relation.note')}</label>
            <input id="rel-note" className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('relation.notePlaceholder')} />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="rel-stream">{t('relation.stream')}</label>
            <input id="rel-stream" className="input mono" list="rel-streams" value={stream} onChange={(event) => setStream(event.target.value)} required />
            <datalist id="rel-streams">
              {streams.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        )}
        {kind === 'consumes' ? (
          <>
            <div className="field">
              <span className="label">{t('relation.mode')}</span>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'durable', label: t('relation.mode.durable') },
                  { value: 'core', label: t('relation.mode.core') },
                ]}
              />
            </div>
            {mode === 'durable' ? (
              <div className="field">
                <label htmlFor="rel-consumer">{t('relation.consumer')}</label>
                <input id="rel-consumer" className="input mono" list="rel-consumers" value={consumer} onChange={(event) => setConsumer(event.target.value)} required />
                <datalist id="rel-consumers">
                  {consumers.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
            ) : (
              <div className="field">
                <label htmlFor="rel-subject">{t('relation.subject')}</label>
                <input id="rel-subject" className="input mono" value={subject} onChange={(event) => setSubject(event.target.value)} />
              </div>
            )}
          </>
        ) : null}
        {kind === 'produces' ? (
          <div className="field">
            <label htmlFor="rel-subjects">{t('relation.subjects')}</label>
            <input id="rel-subjects" className="input mono" value={subjects} onChange={(event) => setSubjects(event.target.value)} />
          </div>
        ) : null}
      </div>
      {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || !to}>
          <Icon name="link" size={16} />
          {t('relation.add')}
        </button>
      </div>
    </form>
  );
}

export function TopologyScreen({
  project,
  initial,
  resources,
  nats,
  canConfigure,
}: {
  project: { id: string; slug: string };
  initial: ProjectLive;
  resources: ResourceOption[];
  nats: NatsOption[];
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ProjectLive>(`/api/projects/${project.id}/live`, fetchJson, { refreshInterval: 2500, fallbackData: initial });
  const live = data ?? initial;
  const nameOf = useMemo(() => new Map(live.resources.map((resource) => [resource.id, resource.name])), [live.resources]);

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.topology')} title={t('topology.title')} lede={t('topology.lede')} />
      <Panel title={t('topology.map')} icon="topology" glow>
        <TopologyMap live={live} slug={project.slug} />
      </Panel>
      <div className="split">
        <Panel title={t('topology.relations')} icon="link">
          {live.relations.length === 0 ? (
            <div className="muted small">{t('topology.noRelations')}</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('relation.from')}</th>
                    <th>{t('relation.kind')}</th>
                    <th>{t('relation.target')}</th>
                    <th className="num">{t('stream.col.rate')}</th>
                    <th className="num">{t('consumer.backlog')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {live.relations.map((relation) => (
                    <tr key={relation.id}>
                      <td>
                        <b>{nameOf.get(relation.fromId)}</b>
                      </td>
                      <td>
                        <Chip tone={relation.kind === 'consumes' ? 'accent' : relation.kind === 'produces' ? 'info' : 'muted'}>{t(`relation.${relation.kind}`)}</Chip>
                      </td>
                      <td>
                        <span className="mono xs">{relation.label}</span>
                        <div className="faint xs">{nameOf.get(relation.toId)}</div>
                      </td>
                      <td className="num">
                        {relation.stalled ? <Chip tone="crit">{t('relation.stalled')}</Chip> : relation.kind === 'calls' ? '—' : format.rate(relation.rate)}
                      </td>
                      <td className="num">{format.compact(relation.backlog)}</td>
                      <td className="right">
                        {canConfigure ? (
                          <ConfirmButton
                            label=""
                            icon="trash"
                            small
                            variant="ghost"
                            title={t('relation.delete.title')}
                            body={t('relation.delete.body')}
                            confirmLabel={t('common.delete')}
                            onConfirm={() => deleteRelationAction(project.id, relation.id)}
                          />
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        {canConfigure ? (
          <Panel title={t('relation.add')} icon="plus">
            <RelationForm projectId={project.id} resources={resources} nats={nats} />
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
