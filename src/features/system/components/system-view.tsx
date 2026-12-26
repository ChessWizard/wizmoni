'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import type { AssessmentItem } from '@/core/claude/assessment';
import type { FlowRow, FlowVerdict, Impact, Note, SystemModel } from '@/core/system/model';
import { blastRadius, entryCandidates, flowBalance, flowNotes, pathsFrom, singlePoints } from '@/core/system/model';
import type { SystemAsk, SystemQuestion } from '@/core/system/report';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { IconName } from '@/shared/ui/icons';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { SelectBox } from '@/shared/ui/select-box';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { analyseSystemAction } from '@/features/insights/actions';
import { AnalysisDetailView } from '@/features/insights/components/analysis-detail';
import { ClaudeAssessment, ClaudeNote, useAssessmentItems } from '@/features/insights/components/claude-assessment';
import { SourceTag } from '@/features/insights/components/claude-parts';

type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'accent';

export const VERDICT_TONE: Record<FlowVerdict | 'no-consumer', Tone> = { ok: 'ok', tight: 'warn', behind: 'crit', idle: 'muted', unknown: 'muted', 'no-consumer': 'warn' };
const IMPACT_TONE: Record<Impact, Tone> = { 'publish-fails': 'crit', 'input-stops': 'warn', 'calls-fail': 'crit', 'store-unavailable': 'warn', 'output-stops': 'warn', 'dependency-down': 'warn' };
const QUESTIONS: { type: Exclude<SystemQuestion, 'scenario'>; icon: IconName }[] = [
  { type: 'flow', icon: 'flows' },
  { type: 'path', icon: 'topology' },
  { type: 'blast', icon: 'zap' },
  { type: 'spof', icon: 'shield' },
];

/** Ask Claude to read a computed analysis, with the model and effort picked here. */
export function ClaudeInterpret({ projectId, ask, label }: { projectId: string; ask: SystemAsk; label: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const choice = useModelChoice(projectId, 'analysis');
  const [pick, setPick] = useModelPick(choice);
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!allowed('insights.claude')) return <div className="muted small">{t('analysis.noPermission')}</div>;
  return (
    <div className="stack">
      <div className="xs muted">{t('system.claudeHint')}</div>
      <div className="row wrap">
        <ModelPicker choice={choice} value={pick} onChange={setPick} />
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                const started = await analyseSystemAction(projectId, { ...ask, label, model: pick.model, effort: pick.effort, language: pick.language });
                setAnalysisId(started.id);
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : String(failure));
              }
            })
          }
        >
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="assistant" size={16} />}
          {analysisId ? t('analysis.again') : t('system.interpret')}
        </button>
      </div>
      {error ? <div className="error-text small">{error}</div> : null}
      {analysisId ? <AnalysisDetailView key={analysisId} id={analysisId} onRetried={setAnalysisId} /> : null}
    </div>
  );
}

export function NoteList({ notes }: { notes: Note[] }) {
  const t = useTranslator();
  if (!notes.length) return <div className="notice ok small">{t('system.noNotes')}</div>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {notes.map((note, index) => (
        <div key={index} className="row top" style={{ gap: 10 }}>
          <span className={`sev-bar ${note.severity}`} style={{ minHeight: 20 }} />
          <span className="small">{t(note.key as MessageKey, note.params)}</span>
        </div>
      ))}
    </div>
  );
}

function FlowTable({ rows, slug, claude }: { rows: FlowRow[]; slug: string; claude?: Map<string, AssessmentItem> }) {
  const t = useTranslator();
  const format = useFormat();
  if (!rows.length) return <Empty title={t('system.flow.none')} body={t('system.flow.noneBody')} />;
  return (
    <div className="stack">
      {rows.map((row) => (
        <div key={`${row.hubId}:${row.channel}`} className="flow-card">
          <div className="row spread wrap">
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <Chip tone={VERDICT_TONE[row.verdict]}>{t(`system.verdict.${row.verdict}` as MessageKey)}</Chip>
              <b className="mono" style={{ overflowWrap: 'anywhere' }}>
                {row.channel}
              </b>
              {row.isDlq ? <Chip>DLQ</Chip> : null}
              <span className="faint xs">{row.hub}</span>
            </span>
            <span className="xs muted">
              {t('system.flow.in', { rate: format.rate(row.inRate) })}
              {row.maxInRate !== null ? ` · ${t('system.flow.max', { rate: format.rate(row.maxInRate) })}` : ''}
            </span>
          </div>
          <ClaudeNote item={claude?.get(`flow:${row.hub}/${row.channel}`)} />
          <div className="flow-sides">
            <div className="stack" style={{ gap: 4 }}>
              <span className="eyebrow">{t('system.flow.producers')}</span>
              {row.producers.length ? (
                row.producers.map((producer) => (
                  <Link key={producer.nodeId} className="small" href={`/p/${slug}/resources/${producer.nodeId}`}>
                    {producer.name} <span className="faint">· {format.rate(producer.rate)}</span>
                  </Link>
                ))
              ) : (
                <span className="faint xs">{t('system.flow.noProducer')}</span>
              )}
            </div>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('system.flow.consumer')}</th>
                    <th className="num">{t('system.flow.arrival')}</th>
                    <th className="num">{t('system.flow.processed')}</th>
                    <th className="num">{t('system.flow.capacityNow')}</th>
                    <th className="num">{t('system.flow.capacityMax')}</th>
                    <th className="num">{t('system.flow.backlog')}</th>
                    <th>{t('system.flow.verdict')}</th>
                  </tr>
                </thead>
                <tbody>
                  {row.consumers.length ? (
                    row.consumers.map((consumer) => (
                      <tr key={consumer.edgeId}>
                        <td>
                          <Link href={`/p/${slug}/resources/${consumer.nodeId}`}>{consumer.name}</Link>
                          <div className="faint xs mono">{consumer.label}</div>
                        </td>
                        <td className="num">{format.rate(consumer.arrival)}</td>
                        <td className="num">{format.rate(consumer.processed)}</td>
                        <td className="num" title={consumer.rateSource ? t(`capacity.source.${consumer.rateSource}` as MessageKey) : undefined}>
                          {format.rate(consumer.capacityNow)}
                          {consumer.rateSource === 'lower-bound' ? ' ≥' : ''}
                        </td>
                        <td className="num">
                          {format.rate(consumer.capacityMax)}
                          {consumer.headroom !== null ? <div className="faint xs">×{format.number(consumer.headroom, 1)}</div> : null}
                        </td>
                        <td className="num">
                          {format.number(consumer.backlog)}
                          {consumer.backlogGrowth ? <div className={`xs ${consumer.backlogGrowth > 0 ? 'error-text' : 'faint'}`}>{format.rate(consumer.backlogGrowth)}</div> : null}
                        </td>
                        <td>
                          <Chip tone={VERDICT_TONE[consumer.verdict]}>{t(`system.verdict.${consumer.verdict}` as MessageKey)}</Chip>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="faint small">
                        {t('system.flow.noConsumer')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function NodeSelect({ model, value, onChange, services }: { model: SystemModel; value: string; onChange: (id: string) => void; services?: boolean }) {
  const t = useTranslator();
  const options = services ? entryCandidates(model) : [...model.nodes].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <SelectBox className="select" value={value} onChange={(event) => onChange(event.target.value)} aria-label={t('system.pick')}>
      {options.map((node) => (
        <option key={node.id} value={node.id}>
          {node.name} · {t(`kind.${node.kind}` as MessageKey)}
        </option>
      ))}
    </SelectBox>
  );
}

export function SystemView({ project, model }: { project: { id: string; slug: string }; model: SystemModel }) {
  const t = useTranslator();
  const format = useFormat();
  const [type, setType] = useState<Exclude<SystemQuestion, 'scenario'>>('flow');
  const entries = entryCandidates(model);
  const [entryId, setEntryId] = useState<string>(entries[0]?.id ?? '');
  const [nodeId, setNodeId] = useState<string>(model.nodes.find((node) => node.role === 'hub')?.id ?? model.nodes[0]?.id ?? '');
  const flows = useMemo(() => flowBalance(model), [model]);
  const notes = useMemo(() => flowNotes(flows), [flows]);
  const paths = useMemo(() => (entryId ? pathsFrom(model, entryId) : []), [model, entryId]);
  const impacted = useMemo(() => (nodeId ? blastRadius(model, nodeId) : []), [model, nodeId]);
  const spof = useMemo(() => singlePoints(model), [model]);
  const names = new Map(model.nodes.map((node) => [node.id, node]));
  const claude = useAssessmentItems(project.id, 'system');
  const refLabel = (ref: string) => {
    const at = ref.indexOf(':');
    const kind = at > 0 ? ref.slice(0, at) : '';
    const value = at > 0 ? ref.slice(at + 1) : ref;
    if (kind === 'flow' || kind === 'path' || kind === 'spof') return `${t(`system.q.${kind}` as MessageKey)} · ${value}`;
    return ref;
  };

  if (!model.nodes.length) return <Empty title={t('system.empty')} body={t('system.emptyBody')} />;

  const ask: SystemAsk = type === 'path' ? { type, entryId } : type === 'blast' ? { type, nodeId } : { type };
  const label = type === 'path' ? `${t('system.q.path')} · ${names.get(entryId)?.name ?? ''}` : type === 'blast' ? `${t('system.q.blast')} · ${names.get(nodeId)?.name ?? ''}` : t(`system.q.${type}` as MessageKey);
  const counts = { behind: flows.filter((row) => row.verdict === 'behind').length, tight: flows.filter((row) => row.verdict === 'tight' || row.verdict === 'no-consumer').length, ok: flows.filter((row) => row.verdict === 'ok' || row.verdict === 'idle').length };

  return (
    <div className="stack-lg">
      <div className="question-grid" role="tablist" aria-label={t('system.title')}>
        {QUESTIONS.map((item) => (
          <button key={item.type} type="button" role="tab" aria-selected={type === item.type} className={`question${type === item.type ? ' is-on' : ''}`} onClick={() => setType(item.type)}>
            <Icon name={item.icon} size={18} />
            <span className="stack" style={{ gap: 2, minWidth: 0 }}>
              <b className="small">{t(`system.q.${item.type}` as MessageKey)}</b>
              <span className="xs muted">{t(`system.q.${item.type}.about` as MessageKey)}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="stack-lg">
        <div className="stack-lg">
          {type === 'flow' ? (
            <Panel
              title={t('system.q.flow')}
              icon="flows"
              actions={
                <span className="row xs">
                  <Chip tone="crit">{t('system.count.behind', { count: counts.behind })}</Chip>
                  <Chip tone="warn">{t('system.count.tight', { count: counts.tight })}</Chip>
                  <Chip tone="ok">{t('system.count.ok', { count: counts.ok })}</Chip>
                </span>
              }
            >
              <FlowTable rows={flows} slug={project.slug} claude={claude.items} />
            </Panel>
          ) : null}

          {type === 'path' ? (
            <Panel title={t('system.q.path')} icon="topology" actions={<NodeSelect model={model} value={entryId} onChange={setEntryId} services />}>
              {!paths.length ? (
                <Empty title={t('system.path.none')} />
              ) : (
                <div className="stack">
                  {paths.map((path, index) => (
                    <div key={index} className="flow-card">
                      <div className="row spread wrap">
                        <span className="small">
                          {path.bottleneck !== null && Number.isFinite(path.bottleneck) ? (
                            <Chip tone={path.bottleneck < 1 ? 'crit' : path.bottleneck < 1 / model.targetUtilization ? 'warn' : 'ok'}>{t('system.path.headroom', { value: format.number(path.bottleneck, 1) })}</Chip>
                          ) : (
                            <Chip>{t('system.path.noHeadroom')}</Chip>
                          )}
                        </span>
                        <span className="xs muted">{path.latencyMs !== null ? t('system.path.latency', { value: format.duration(path.latencyMs / 1000) }) : t('system.path.noLatency')}</span>
                      </div>
                      <div className="hop-chain">
                        {path.hops.map((hop, hopIndex) => {
                          const weakest = path.bottleneck !== null && hop.headroom === path.bottleneck && hop.headroom !== null;
                          return (
                            <div key={`${hop.nodeId}:${hopIndex}`} className="hop-wrap">
                              {hopIndex > 0 ? (
                                <span className="hop-arrow xs faint">
                                  {t(`system.via.${hop.via}` as MessageKey)}
                                  {hop.channel ? ` · ${hop.channel}` : ''}
                                </span>
                              ) : null}
                              <Link href={`/p/${project.slug}/resources/${hop.nodeId}`} className={`hop${weakest ? ' is-weak' : ''}`}>
                                <ResourceMark kind={hop.kind} platform={names.get(hop.nodeId)?.platform ?? null} variant={names.get(hop.nodeId)?.variant} size={14} />
                                <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                                  <b className="small">{hop.name}</b>
                                  <span className="xs faint">
                                    {format.rate(hop.rate)}
                                    {hop.headroom !== null && Number.isFinite(hop.headroom) ? ` · ×${format.number(hop.headroom, 1)}` : ''}
                                    {hop.waitSec ? ` · ${t('system.path.wait', { value: format.duration(hop.waitSec) })}` : ''}
                                  </span>
                                </span>
                              </Link>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="xs faint">{t('system.path.legend')}</div>
                </div>
              )}
            </Panel>
          ) : null}

          {type === 'blast' ? (
            <Panel title={t('system.q.blast')} icon="zap" actions={<NodeSelect model={model} value={nodeId} onChange={setNodeId} />}>
              {!impacted.length ? (
                <Notice tone="ok">{t('system.blast.none', { name: names.get(nodeId)?.name ?? '' })}</Notice>
              ) : (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="small">{t('system.blast.summary', { name: names.get(nodeId)?.name ?? '', count: impacted.length })}</div>
                  {impacted.map((item) => (
                    <div key={item.nodeId} className="action-card">
                      <div className="row spread wrap">
                        <span className="row" style={{ gap: 8 }}>
                          <ResourceMark kind={item.kind} platform={names.get(item.nodeId)?.platform ?? null} variant={names.get(item.nodeId)?.variant} size={14} />
                          <Link href={`/p/${project.slug}/resources/${item.nodeId}`}>
                            <b>{item.name}</b>
                          </Link>
                        </span>
                        <Chip tone={IMPACT_TONE[item.impact]}>{t(`system.impact.${item.impact}` as MessageKey)}</Chip>
                      </div>
                      <div className="xs faint">
                        {item.via.join(' → ')}
                        {item.rate !== null ? ` · ${format.rate(item.rate)}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          ) : null}

          {type === 'spof' ? (
            <Panel title={t('system.q.spof')} icon="shield">
              {!spof.length ? (
                <Notice tone="ok">{t('system.spof.none')}</Notice>
              ) : (
                <div className="stack" style={{ gap: 8 }}>
                  {spof.map((item) => (
                    <div key={item.nodeId} className="action-card">
                      <div className="row spread wrap">
                        <span className="row" style={{ gap: 8 }}>
                          <span className={`sev-bar ${item.severity}`} style={{ minHeight: 18 }} />
                          <ResourceMark kind={item.kind} platform={names.get(item.nodeId)?.platform ?? null} variant={names.get(item.nodeId)?.variant} size={14} />
                          <Link href={`/p/${project.slug}/resources/${item.nodeId}`}>
                            <b>{item.name}</b>
                          </Link>
                        </span>
                        <Chip tone={item.dependents ? 'warn' : 'muted'}>{t('system.spof.dependents', { count: item.dependents })}</Chip>
                      </div>
                      <div className="small muted">{t(item.redundancy.noteKey as MessageKey, item.redundancy.params)}</div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          ) : null}
        </div>

        <div className="grid cols-2 align-start">
          <Panel title={t('system.notes')} icon="alert">
            {type === 'flow' ? (
              <NoteList notes={notes} />
            ) : type === 'spof' ? (
              <div className="small muted">{t('system.spof.advice')}</div>
            ) : type === 'blast' ? (
              <div className="small muted">{t('system.blast.advice')}</div>
            ) : (
              <div className="small muted">{t('system.path.advice')}</div>
            )}
          </Panel>
          <Panel title={t('system.claude')} icon="assistant">
            <ClaudeInterpret projectId={project.id} ask={ask} label={label} />
          </Panel>
        </div>
        <div className="row wrap xs faint" style={{ gap: 8 }}>
          <span>{t('system.measured', { ago: format.ago(model.at), target: Math.round(model.targetUtilization * 100) })}</span>
          <SourceTag kind="measured" at={model.at} />
          <SourceTag kind="computed" at={model.at} />
          {claude.at ? <SourceTag kind="claude" at={claude.at} /> : null}
        </div>
        <ClaudeAssessment projectId={project.id} slug={project.slug} analysis="system" refLabel={refLabel} computedAt={model.at} />
      </div>
    </div>
  );
}
