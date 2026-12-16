'use client';

import { useMemo, useState } from 'react';
import type { GraphLayout } from '@/core/delivery/graph';
import { layoutJobs } from '@/core/delivery/graph';
import type { PipelineState } from '@/core/delivery/model';
import type { RunDetail } from '@/services/delivery/pipelines';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { StateChip } from './delivery-parts';

type Job = RunDetail['jobs'][number];

const NODE_W = 216;
const NODE_H = 64;
const COL_GAP = 56;
const ROW_GAP = 14;
const HEAD_H = 26;
const CARD_W = 300;
const SETTLED = new Set<PipelineState>(['success', 'failure', 'cancelled', 'skipped', 'neutral']);

const STATE_ICON: Record<PipelineState, IconName> = {
  success: 'check',
  failure: 'x',
  running: 'refresh',
  queued: 'clock',
  waiting: 'lock',
  cancelled: 'stop',
  skipped: 'chevron',
  neutral: 'info',
};

interface Placed {
  job: Job;
  x: number;
  y: number;
}

function place(jobs: readonly Job[], layout: GraphLayout): { nodes: Map<string, Placed>; width: number; height: number; headers: { label: string; x: number }[] } {
  const byId = new Map(jobs.map((job) => [String(job.id), job]));
  const nodes = new Map<string, Placed>();
  const headed = layout.columns.some((column) => column.label);
  const top = headed ? HEAD_H : 0;
  let height = 0;
  const headers: { label: string; x: number }[] = [];
  layout.columns.forEach((column, index) => {
    const x = index * (NODE_W + COL_GAP);
    if (column.label) headers.push({ label: column.label, x });
    column.ids.forEach((id, row) => {
      const job = byId.get(id);
      if (!job) return;
      const y = top + row * (NODE_H + ROW_GAP);
      nodes.set(id, { job, x, y });
      height = Math.max(height, y + NODE_H);
    });
  });
  const width = Math.max(NODE_W, layout.columns.length * (NODE_W + COL_GAP) - COL_GAP);
  return { nodes, width, height, headers };
}

function stepCounts(job: Job): { done: number; total: number; current: string | null } {
  if (!job.steps.length) return { done: SETTLED.has(job.state) ? 1 : 0, total: 1, current: null };
  return {
    done: job.steps.filter((step) => SETTLED.has(step.state)).length,
    total: job.steps.length,
    current: job.steps.find((step) => step.state === 'running')?.name ?? null,
  };
}

function edgeTone(from: Job, to: Job): string {
  if (from.state === 'failure' || from.state === 'cancelled') return 'is-crit';
  if (from.state === 'success' && to.state === 'running') return 'is-live';
  if (from.state === 'success' && SETTLED.has(to.state)) return 'is-done';
  return '';
}

export function PipelineGraph({
  jobs,
  elapsed,
  selected,
  onSelect,
}: {
  jobs: RunDetail['jobs'];
  elapsed: (startedAt: number | null, durationMs: number | null, state: string) => string;
  selected: number | null;
  onSelect: (jobId: number) => void;
}) {
  const t = useTranslator();
  const [hover, setHover] = useState<string | null>(null);
  const layout = useMemo(() => layoutJobs(jobs.map((job) => ({ id: String(job.id), key: job.key, needs: job.needs, group: job.group, startedAt: job.startedAt }))), [jobs]);
  const { nodes, width, height, headers } = useMemo(() => place(jobs, layout), [jobs, layout]);
  const keyNames = useMemo(() => {
    const out = new Map<string, string>();
    for (const job of jobs) if (job.key && !out.has(job.key)) out.set(job.key, job.name.replace(/ \(.*\)$/, ''));
    return out;
  }, [jobs]);
  const related = useMemo(() => {
    if (!hover) return null;
    const set = new Set<string>([hover]);
    for (const edge of layout.edges) {
      if (edge.from === hover) set.add(edge.to);
      if (edge.to === hover) set.add(edge.from);
    }
    return set;
  }, [hover, layout.edges]);
  if (!nodes.size) return null;
  const active = hover ? nodes.get(hover) ?? null : null;
  const cardLeft = active ? Math.max(0, Math.min(active.x, width - CARD_W)) : 0;
  const cardTop = active ? active.y + NODE_H + 6 : 0;
  return (
    <section className="pipeline-graph-wrap" aria-label={t('delivery.graph.title')}>
      <div className="row wrap" style={{ justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <h4 className="row" style={{ gap: 6 }}>
          <Icon name="topology" size={15} />
          {t('delivery.graph.title')}
        </h4>
        <span className="xs muted">{t('delivery.graph.hint')}</span>
      </div>
      <div className="pipeline-graph" onMouseLeave={() => setHover(null)}>
        <div className="pipeline-graph-canvas" style={{ width, height: active ? Math.max(height, cardTop + 190) : height }}>
          {headers.map((header) => (
            <div key={`${header.label}-${header.x}`} className="pipeline-graph-head xs muted" style={{ left: header.x, width: NODE_W }} title={header.label}>
              {header.label}
            </div>
          ))}
          <svg className="pipeline-graph-edges" width={width} height={height} aria-hidden="true">
            {layout.edges.map((edge) => {
              const from = nodes.get(edge.from);
              const to = nodes.get(edge.to);
              if (!from || !to) return null;
              const x1 = from.x + NODE_W;
              const y1 = from.y + NODE_H / 2;
              const x2 = to.x;
              const y2 = to.y + NODE_H / 2;
              const mid = (x1 + x2) / 2;
              const dim = related && !(related.has(edge.from) && related.has(edge.to) && (edge.from === hover || edge.to === hover));
              return <path key={`${edge.from}-${edge.to}`} d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`} className={`pipeline-edge ${edgeTone(from.job, to.job)}${dim ? ' is-dim' : ''}`} />;
            })}
          </svg>
          {[...nodes.entries()].map(([id, { job, x, y }]) => {
            const counts = stepCounts(job);
            const pct = Math.round((counts.done / counts.total) * 100);
            const dim = related && !related.has(id);
            return (
              <button
                key={id}
                type="button"
                className={`pipeline-node state-${job.state}${selected === job.id ? ' is-selected' : ''}${dim ? ' is-dim' : ''}`}
                style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
                onMouseEnter={() => setHover(id)}
                onFocus={() => setHover(id)}
                onBlur={() => setHover((current) => (current === id ? null : current))}
                onClick={() => onSelect(job.id)}
                aria-pressed={selected === job.id}
                title={job.name}
              >
                <span className="pipeline-node-top">
                  <span className={`pipeline-node-dot state-${job.state}`}>
                    <Icon name={STATE_ICON[job.state]} size={11} className={job.state === 'running' ? 'spin' : undefined} />
                  </span>
                  <span className="pipeline-node-name">{job.name}</span>
                  <span className="pipeline-node-time xs muted">{elapsed(job.startedAt, job.durationMs, job.state)}</span>
                </span>
                <span className="pipeline-node-sub xs muted">{counts.current ?? t('delivery.graph.steps', { done: counts.done, total: counts.total })}</span>
                <span className="pipeline-node-bar">
                  <span style={{ width: `${pct}%` }} />
                </span>
              </button>
            );
          })}
          {active ? (
            <div className="pipeline-card" style={{ left: cardLeft, top: cardTop, width: CARD_W }} role="status">
              <div className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
                <b className="pipeline-card-name" title={active.job.name}>
                  {active.job.name}
                </b>
                <StateChip state={active.job.state} />
              </div>
              <div className="xs muted row wrap" style={{ gap: 8 }}>
                <span>{elapsed(active.job.startedAt, active.job.durationMs, active.job.state) || t('delivery.graph.notStarted')}</span>
                {active.job.runner ? <span className="mono">{active.job.runner}</span> : null}
                {active.job.group ? <span>{active.job.group}</span> : null}
              </div>
              {active.job.needs.length ? <div className="xs muted">{t('delivery.graph.needs', { jobs: active.job.needs.map((need) => keyNames.get(need) ?? need).join(', ') })}</div> : null}
              {active.job.steps.length ? (
                <ol className="pipeline-card-steps">
                  {active.job.steps.map((step) => (
                    <li key={step.number} className={`state-${step.state}`}>
                      <span className={`pipeline-node-dot state-${step.state}`}>
                        <Icon name={STATE_ICON[step.state]} size={10} className={step.state === 'running' ? 'spin' : undefined} />
                      </span>
                      <span className="pipeline-card-step" title={step.name}>
                        {step.name}
                      </span>
                      <span className="xs muted">{elapsed(step.startedAt, step.durationMs, step.state)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="xs muted">{t('delivery.graph.noSteps')}</p>
              )}
              <span className="xs faint">{t('delivery.graph.open')}</span>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
