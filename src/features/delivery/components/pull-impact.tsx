'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { ImpactResult } from '@/core/delivery/impact';
import { useAllowed } from '@/features/access/components/access-provider';
import type { PullAnalysisView } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { InlineMarkdown, Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SkeletonLines } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { analyzePullAction } from '../actions';
import { shortSha, useErrorText } from './delivery-parts';
import { RISK_TONE } from './pulls-view';
import { settled } from '@/features/assistant/deferred';

type SectionKey = 'overview' | 'servers' | 'endpoints' | 'performance' | 'breaking' | 'operations' | 'checks' | 'watch' | 'review';
type Level = 'low' | 'medium' | 'high';

interface Section {
  key: SectionKey;
  icon: IconName;
  count: number;
  levels: Level[];
  tone: Tone;
  verdict?: ImpactResult['review']['verdict'];
}

const LEVEL_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const VERDICT_TONE: Record<ImpactResult['review']['verdict'], Tone> = { approve: 'ok', comment: 'info', request_changes: 'warn' };

function bySeverity<T>(items: readonly T[], level: (item: T) => string): T[] {
  return [...items].sort((a, b) => (LEVEL_ORDER[level(a)] ?? 3) - (LEVEL_ORDER[level(b)] ?? 3));
}

function worst(levels: readonly string[]): Tone {
  if (levels.includes('high')) return 'crit';
  if (levels.includes('medium')) return 'warn';
  if (levels.includes('low')) return 'ok';
  return 'info';
}

function sectionsOf(impact: ImpactResult): Section[] {
  const graded = (key: SectionKey, icon: IconName, levels: Level[]): Section => ({ key, icon, count: levels.length, levels, tone: worst(levels) });
  const plain = (key: SectionKey, icon: IconName, count: number): Section => ({ key, icon, count, levels: [], tone: 'info' });
  const all: Section[] = [
    plain('overview', 'overview', 0),
    graded('servers', 'server', impact.servers.map((item) => item.risk)),
    graded('endpoints', 'api', impact.endpoints.map((item) => item.risk)),
    graded('performance', 'gauge', impact.performance.map((item) => item.severity)),
    graded('breaking', 'alert', impact.breaking.map((item) => item.severity)),
    plain('operations', 'wrench', impact.operations.length),
    plain('checks', 'flask', impact.checks.length),
    plain('watch', 'eye', impact.watch.length),
    { key: 'review', icon: 'message', count: impact.review.comments.length, levels: [], tone: VERDICT_TONE[impact.review.verdict], verdict: impact.review.verdict },
  ];
  return all.filter((section) => section.key === 'overview' || section.key === 'review' || section.count > 0);
}

function LevelChip({ value }: { value: string }) {
  const t = useTranslator();
  return <Chip tone={(RISK_TONE[value] ?? 'muted') as Tone}>{t(`delivery.pull.risk.${value}` as MessageKey)}</Chip>;
}

function LevelCounts({ levels }: { levels: readonly Level[] }) {
  const t = useTranslator();
  const counts = (['high', 'medium', 'low'] as const).map((level) => ({ level, count: levels.filter((item) => item === level).length })).filter((entry) => entry.count > 0);
  if (!counts.length) return null;
  return (
    <span className="impact-levels">
      {counts.map((entry) => (
        <span key={entry.level} className={cn('impact-level', `is-${entry.level}`)}>
          {t('delivery.pull.impact.levelCount', { count: entry.count, level: t(`delivery.pull.risk.${entry.level}` as MessageKey) })}
        </span>
      ))}
    </span>
  );
}

function SectionTiles({ sections, onPick }: { sections: Section[]; onPick: (key: SectionKey) => void }) {
  const t = useTranslator();
  return (
    <div className="impact-tiles">
      {sections.map((section) => (
        <button key={section.key} type="button" className={cn('impact-tile', `tone-${section.tone}`)} onClick={() => onPick(section.key)}>
          <span className="impact-tile-head">
            <Icon name={section.icon} size={15} />
            <span className="impact-tile-label">{t(`delivery.pull.impact.section.${section.key}` as MessageKey)}</span>
            {section.key !== 'review' ? <b className="impact-tile-count">{section.count}</b> : null}
          </span>
          {section.levels.length ? <LevelCounts levels={section.levels} /> : null}
          {section.verdict ? <span className={cn('impact-tile-verdict', `tone-${section.tone}`)}>{t(`delivery.pull.verdict.${section.verdict}` as MessageKey)}</span> : null}
          <span className="impact-tile-hint">{t(`delivery.pull.impact.hint.${section.key}` as MessageKey)}</span>
        </button>
      ))}
    </div>
  );
}

function RiskBanner({ impact, clamp }: { impact: ImpactResult; clamp?: boolean }) {
  const t = useTranslator();
  return (
    <div className={cn('impact-risk', `is-${impact.risk}`)}>
      <span className="impact-risk-level">
        <Icon name="gauge" size={15} />
        {t('delivery.pull.impact.riskLevel', { level: t(`delivery.pull.risk.${impact.risk}` as MessageKey) })}
      </span>
      <p className={cn('impact-risk-reason', clamp && 'impact-clamp')}>
        <InlineMarkdown text={impact.riskReason} />
      </p>
    </div>
  );
}

function Item({ title, level, children, extra }: { title: ReactNode; level?: string; children?: ReactNode; extra?: ReactNode }) {
  return (
    <article className={cn('impact-item', level && `lvl-${level}`)}>
      <header className="impact-item-head">
        <h5 className="impact-item-title">{title}</h5>
        <span className="impact-item-chips">
          {extra}
          {level ? <LevelChip value={level} /> : null}
        </span>
      </header>
      {children}
    </article>
  );
}

function Field({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="impact-field">
      <span className="impact-field-label">{label}</span>
      <span className={cn('impact-field-value', mono && 'mono')}>{children}</span>
    </div>
  );
}

function storedTicks(key: string): number[] {
  if (typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number') : [];
  } catch {
    return [];
  }
}

function Checklist({ storageKey, items }: { storageKey: string; items: readonly string[] }) {
  const t = useTranslator();
  const [done, setDone] = useState<number[]>(() => storedTicks(storageKey));
  const toggle = (index: number) => {
    const next = done.includes(index) ? done.filter((item) => item !== index) : [...done, index];
    setDone(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      return;
    }
  };
  const count = items.filter((_, index) => done.includes(index)).length;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="impact-progress">
        <span className="impact-progress-bar" aria-hidden="true">
          <span style={{ width: `${items.length ? (count / items.length) * 100 : 0}%` }} />
        </span>
        <span className="xs muted">{t('delivery.pull.impact.done', { done: count, total: items.length })}</span>
      </div>
      <ol className="impact-checklist">
        {items.map((item, index) => {
          const checked = done.includes(index);
          return (
            <li key={index} className={cn(checked && 'is-done')}>
              <label>
                <input type="checkbox" checked={checked} onChange={() => toggle(index)} />
                <span className="impact-step">{index + 1}</span>
                <span className="impact-step-text">
                  <InlineMarkdown text={item} />
                </span>
              </label>
            </li>
          );
        })}
      </ol>
      <span className="xs faint">{t('delivery.pull.impact.checklistHint')}</span>
    </div>
  );
}

function Notes({ analysis, headSha }: { analysis: PullAnalysisView; headSha: string }) {
  const t = useTranslator();
  const notes: ReactNode[] = [];
  if (analysis.headSha && analysis.headSha !== headSha) notes.push(<Notice key="stale" tone="warn">{t('delivery.pull.impact.stale', { sha: shortSha(analysis.headSha), head: shortSha(headSha) })}</Notice>);
  if (analysis.tries > 1)
    notes.push(
      <Notice key="tries">
        {t('delivery.pull.impact.retried', { count: analysis.tries, effort: analysis.effort ? t(`settings.effort.${analysis.effort}` as MessageKey) : '—' })}
        {analysis.shortened ? ` ${t('delivery.pull.impact.shortened')}` : ''}
      </Notice>,
    );
  return notes.length ? <div className="stack" style={{ gap: 8 }}>{notes}</div> : null;
}

function Meta({ analysis }: { analysis: PullAnalysisView }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <span className="xs faint impact-meta">
      {t('delivery.pull.impact.meta', { time: format.dateTime(analysis.at), by: analysis.by ?? '—', model: analysis.model ?? '—', sha: shortSha(analysis.headSha) || '—' })}
      {analysis.effort ? ` · ${t(`settings.effort.${analysis.effort}` as MessageKey)}` : ''}
    </span>
  );
}

function SectionBody({
  section,
  impact,
  analysis,
  headSha,
  sections,
  names,
  onPick,
  canDraft,
  onUseDraft,
}: {
  section: SectionKey;
  impact: ImpactResult;
  analysis: PullAnalysisView;
  headSha: string;
  sections: Section[];
  names: Map<string, string>;
  onPick: (key: SectionKey) => void;
  canDraft: boolean;
  onUseDraft: () => void;
}) {
  const t = useTranslator();
  const lead = <p className="impact-lead">{t(`delivery.pull.impact.hint.${section}` as MessageKey)}</p>;
  if (section === 'overview')
    return (
      <div className="stack" style={{ gap: 18 }}>
        <RiskBanner impact={impact} />
        <section className="stack" style={{ gap: 6 }}>
          <h4 className="impact-h">{t('delivery.pull.impact.whatChanges')}</h4>
          <p className="impact-text">
            <InlineMarkdown text={impact.summary} />
          </p>
        </section>
        <section className="stack" style={{ gap: 8 }}>
          <h4 className="impact-h">{t('delivery.pull.impact.inThis')}</h4>
          <SectionTiles sections={sections.filter((item) => item.key !== 'overview')} onPick={onPick} />
        </section>
        <Notes analysis={analysis} headSha={headSha} />
        <Meta analysis={analysis} />
      </div>
    );
  if (section === 'servers')
    return (
      <div className="impact-items">
        {lead}
        {bySeverity(impact.servers, (item) => item.risk).map((item) => (
          <Item key={item.resourceId} title={names.get(item.resourceId) ?? item.resourceId} level={item.risk}>
            <p className="impact-text">
              <InlineMarkdown text={item.effect} />
            </p>
          </Item>
        ))}
      </div>
    );
  if (section === 'endpoints')
    return (
      <div className="impact-items">
        {lead}
        {bySeverity(impact.endpoints, (item) => item.risk).map((item, index) => (
          <Item key={index} title={<span className="mono">{item.name}</span>} level={item.risk} extra={<Chip tone="info">{t(`delivery.pull.endpointKind.${item.kind}` as MessageKey)}</Chip>}>
            {item.service ? <Field label={t('delivery.pull.impact.service')}>{item.service}</Field> : null}
            <p className="impact-text">
              <InlineMarkdown text={item.change} />
            </p>
            {item.files.length ? (
              <div className="impact-files">
                {item.files.map((file) => (
                  <span key={file} className="impact-file mono">
                    {file}
                  </span>
                ))}
              </div>
            ) : null}
          </Item>
        ))}
      </div>
    );
  if (section === 'performance')
    return (
      <div className="impact-items">
        {lead}
        {bySeverity(impact.performance, (item) => item.severity).map((item, index) => (
          <Item key={index} title={<InlineMarkdown text={item.concern} />} level={item.severity}>
            <Field label={t('delivery.pull.impact.where')} mono>
              {item.where}
            </Field>
            <Field label={t('delivery.pull.impact.evidence')}>
              <InlineMarkdown text={item.evidence} />
            </Field>
          </Item>
        ))}
      </div>
    );
  if (section === 'breaking')
    return (
      <div className="impact-items">
        {lead}
        {bySeverity(impact.breaking, (item) => item.severity).map((item, index) => (
          <Item key={index} title={<InlineMarkdown text={item.what} />} level={item.severity}>
            <Field label={t('delivery.pull.impact.affects')}>
              <InlineMarkdown text={item.who} />
            </Field>
          </Item>
        ))}
      </div>
    );
  if (section === 'operations' || section === 'checks')
    return (
      <div className="impact-items">
        {lead}
        <Checklist key={`${analysis.id}:${section}`} storageKey={`wizmoni:impact:${analysis.id}:${section}`} items={section === 'operations' ? impact.operations : impact.checks} />
      </div>
    );
  if (section === 'watch')
    return (
      <div className="impact-items">
        {lead}
        {impact.watch.map((item, index) => (
          <Item
            key={index}
            title={<InlineMarkdown text={item.signal} />}
            extra={
              item.resourceId ? (
                <Chip tone="accent">
                  <Icon name="server" size={11} />
                  {names.get(item.resourceId) ?? item.resourceId}
                </Chip>
              ) : null
            }
          >
            <Field label={t('delivery.pull.impact.expect')}>
              <InlineMarkdown text={item.expectation} />
            </Field>
          </Item>
        ))}
      </div>
    );
  return (
    <div className="impact-items">
      {lead}
      <div className="row wrap" style={{ gap: 8, justifyContent: 'space-between' }}>
        <Chip tone={VERDICT_TONE[impact.review.verdict]}>{t(`delivery.pull.verdict.${impact.review.verdict}` as MessageKey)}</Chip>
        {canDraft ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={onUseDraft}>
            <Icon name="edit" size={14} />
            {t('delivery.pull.impact.useDraft')}
          </button>
        ) : null}
      </div>
      {impact.review.body ? (
        <div className="impact-review pull-markdown small">
          <Markdown text={impact.review.body} />
        </div>
      ) : null}
      {impact.review.comments.length ? (
        <section className="stack" style={{ gap: 8 }}>
          <h4 className="impact-h">{t('delivery.pull.impact.inline', { count: impact.review.comments.length })}</h4>
          {impact.review.comments.map((comment, index) => (
            <Item key={index} title={<span className="mono">{`${comment.path}:${comment.line}`}</span>}>
              <div className="pull-markdown small">
                <Markdown text={comment.body} />
              </div>
            </Item>
          ))}
        </section>
      ) : null}
      {impact.droppedComments ? <span className="xs muted">{t('delivery.pull.impact.dropped', { count: impact.droppedComments })}</span> : null}
    </div>
  );
}

function ImpactDialog({
  open,
  onClose,
  section,
  onSection,
  number,
  impact,
  analysis,
  headSha,
  names,
  canDraft,
  onUseDraft,
}: {
  open: boolean;
  onClose: () => void;
  section: SectionKey;
  onSection: (key: SectionKey) => void;
  number: number;
  impact: ImpactResult;
  analysis: PullAnalysisView;
  headSha: string;
  names: Map<string, string>;
  canDraft: boolean;
  onUseDraft: () => void;
}) {
  const t = useTranslator();
  const sections = sectionsOf(impact);
  const index = Math.max(0, sections.findIndex((item) => item.key === section));
  const current = sections[index];
  const previous = sections[index - 1] ?? null;
  const next = sections[index + 1] ?? null;
  const pane = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    pane.current?.scrollTo({ top: 0 });
    tabs.current?.querySelector<HTMLElement>('.is-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, current.key]);

  const go = (key: SectionKey, focus = false) => {
    onSection(key);
    if (focus) window.requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>(`[data-section="${key}"]`)?.focus());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: sections.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const target = sections[Math.min(sections.length - 1, Math.max(0, keys[event.key]))];
    go(target.key, true);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="impact-modal"
      title={
        <span className="impact-title">
          <Icon name="assistant" size={16} />
          {t('delivery.pull.impact.dialogTitle', { number })}
          <Chip tone={(RISK_TONE[impact.risk] ?? 'muted') as Tone}>{t('delivery.pull.impact.riskLevel', { level: t(`delivery.pull.risk.${impact.risk}` as MessageKey) })}</Chip>
        </span>
      }
      footer={
        <div className="impact-foot">
          <button type="button" className="btn btn-ghost" disabled={!previous} onClick={() => previous && go(previous.key)}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
            <span className="impact-foot-label">{previous ? t(`delivery.pull.impact.section.${previous.key}` as MessageKey) : t('delivery.pull.impact.prev')}</span>
          </button>
          <span className="xs muted impact-foot-position">{t('delivery.pull.impact.position', { index: index + 1, total: sections.length })}</span>
          {next ? (
            <button type="button" className="btn btn-primary" onClick={() => go(next.key)}>
              <span className="impact-foot-label">{t(`delivery.pull.impact.section.${next.key}` as MessageKey)}</span>
              <Icon name="chevron" size={14} />
            </button>
          ) : (
            <button type="button" className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      }
    >
      <div className="impact-dialog">
        <div className="impact-tabs" role="tablist" aria-label={t('delivery.pull.impact.sections')} ref={tabs} onKeyDown={onKeyDown}>
          {sections.map((item) => {
            const on = item.key === current.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`impact-tab-${item.key}`}
                data-section={item.key}
                aria-selected={on}
                aria-controls="impact-pane"
                tabIndex={on ? 0 : -1}
                className={cn('impact-tab', on && 'is-on')}
                onClick={() => go(item.key)}
              >
                <Icon name={item.icon} size={14} />
                <span>{t(`delivery.pull.impact.section.${item.key}` as MessageKey)}</span>
                {item.count && item.key !== 'review' ? <span className={cn('impact-tab-count', `tone-${item.tone}`)}>{item.count}</span> : null}
              </button>
            );
          })}
        </div>
        <div className="impact-pane" id="impact-pane" role="tabpanel" aria-labelledby={`impact-tab-${current.key}`} ref={pane} tabIndex={0}>
          <SectionBody section={current.key} impact={impact} analysis={analysis} headSha={headSha} sections={sections} names={names} onPick={(key) => go(key)} canDraft={canDraft} onUseDraft={onUseDraft} />
        </div>
      </div>
    </Modal>
  );
}

function useElapsed(startedAt: number | null): string {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const seconds = startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Running({ elapsed }: { elapsed: string }) {
  const t = useTranslator();
  return (
    <div className="impact-running" role="status" aria-live="polite">
      <div className="impact-running-head">
        <Icon name="refresh" size={15} className="spin" />
        <b className="small">{t('delivery.pull.impact.runningTitle')}</b>
        <span className="xs muted mono">{elapsed}</span>
      </div>
      <span className="xs muted">{t('delivery.pull.impact.running')}</span>
      <SkeletonLines lines={3} />
    </div>
  );
}

export function PullImpactPanel({
  project,
  repositoryId,
  number,
  headSha,
  analyses,
  links,
  canDraft,
  onUseDraft,
}: {
  project: { id: string };
  repositoryId: string;
  number: number;
  headSha: string;
  analyses: PullAnalysisView[];
  links: { resourceId: string; name: string }[];
  canDraft: boolean;
  onUseDraft: (impact: ImpactResult) => void;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const [picked, setPicked] = useState<string | null>(null);
  const choice = useModelChoice(project.id, 'pullImpact');
  const [pick, setPick] = useModelPick(choice);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<SectionKey>('overview');
  const [open, setOpen] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const elapsed = useElapsed(pending ? startedAt : null);
  const current = analyses.find((item) => item.id === picked) ?? analyses[0] ?? null;
  const names = new Map(links.map((link) => [link.resourceId, link.name]));
  const running = current?.status === 'RUNNING';

  useEffect(() => {
    if (!running || pending) return;
    const timer = window.setInterval(() => router.refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [running, pending, router]);

  const run = () => {
    setError(null);
    setStartedAt(Date.now());
    start(async () => {
      const result = await analyzePullAction(project.id, repositoryId, number, pick).then((first) => settled(first)).catch(() => ({ error: 'delivery.pull.error.analysis' }));
      if ('error' in result) setError(result.error);
      else {
        setPicked(null);
        setSection('overview');
        router.refresh();
      }
    });
  };

  const openAt = (key: SectionKey) => {
    setSection(key);
    setOpen(true);
  };

  const status = (item: PullAnalysisView) => {
    if (item.risk) return t(`delivery.pull.risk.${item.risk}` as MessageKey);
    if (item.status === 'RUNNING') return t('delivery.pull.impact.runningShort');
    if (item.status === 'FAILED') return t('delivery.pull.impact.failed');
    return '';
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.impact.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.impact.help')}</HelpTip>
        </span>
      }
      icon="assistant"
      className="pull-impact"
      actions={
        allowed('delivery.pulls.claude') ? (
          <div className="impact-actions">
            <ModelPicker choice={choice} value={pick} onChange={setPick} />
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={run}>
              <Icon name={pending ? 'refresh' : 'assistant'} size={14} className={pending ? 'spin' : undefined} />
              {current ? t('delivery.pull.impact.rerun') : t('delivery.pull.impact.run')}
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        {pending ? <Running elapsed={elapsed} /> : null}
        {error ? (
          <Notice tone="crit">
            {errorText(error)} {t('delivery.pull.impact.failedHint')}
          </Notice>
        ) : null}
        {analyses.length > 1 ? (
          <label className="impact-history">
            <span className="xs muted">{t('delivery.pull.impact.historyLabel')}</span>
            <SelectBox className="select select-sm" value={current?.id ?? ''} onChange={(event) => setPicked(event.target.value)}>
              {analyses.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {[index === 0 ? t('delivery.pull.impact.latest') : null, t('delivery.ago', { time: format.ago(item.at) }), status(item)].filter(Boolean).join(' · ')}
                </option>
              ))}
            </SelectBox>
          </label>
        ) : null}
        {!current ? (
          pending ? null : <p className="small muted">{t(allowed('delivery.pulls.claude') ? 'delivery.pull.impact.empty' : 'delivery.pull.impact.emptyViewer')}</p>
        ) : running ? (
          pending ? null : <Running elapsed="—" />
        ) : current.impact ? (
          <div className="impact-summary">
            <RiskBanner impact={current.impact} clamp />
            <p className="impact-text impact-clamp">
              <InlineMarkdown text={current.impact.summary} />
            </p>
            <SectionTiles sections={sectionsOf(current.impact).filter((item) => item.key !== 'overview')} onPick={openAt} />
            <div className="impact-summary-foot">
              <button type="button" className="btn btn-primary" onClick={() => openAt('overview')}>
                <Icon name="columns" size={14} />
                {t('delivery.pull.impact.open')}
              </button>
              <Meta analysis={current} />
              <ExportMenu of="analysis" id={current.id} />
            </div>
            <Notes analysis={current} headSha={headSha} />
            <ImpactDialog
              open={open}
              onClose={() => setOpen(false)}
              section={section}
              onSection={setSection}
              number={number}
              impact={current.impact}
              analysis={current}
              headSha={headSha}
              names={names}
              canDraft={canDraft}
              onUseDraft={() => {
                if (!current.impact) return;
                setOpen(false);
                onUseDraft(current.impact);
              }}
            />
          </div>
        ) : (
          <Notice tone="crit">
            {t('delivery.pull.impact.failedText', { error: current.error ?? '—' })} {allowed('delivery.pulls.claude') ? t('delivery.pull.impact.failedHint') : ''}
          </Notice>
        )}
      </div>
    </Panel>
  );
}
