'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import useSWR from 'swr';
import type { ClaudeProcess } from '@/core/claude/processes';
import type { AnalysisResult, Effort, OutputLanguage } from '@/core/claude/prompts';
import { DEFAULT_MODEL, EFFORTS, OUTPUT_LANGUAGES, isOutputLanguage } from '@/core/claude/prompts';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, Segmented } from '@/shared/ui/interactive';
import { InlineMarkdown, Markdown } from '@/shared/ui/markdown';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { FailureBox } from '@/features/insights/components/claude-parts';
import { reusePlaybookAction, setPlaybookStatusAction, startAnalysisAction } from '../actions';
import { draftHref } from '../draft';

/** Opens the conversation about a resource or a finding: the last one this person had about it, else a new one that is stored with its first question. */
export function AskClaudeButton({
  slug,
  resourceId,
  findingId,
  title,
  small,
}: {
  projectId: string;
  slug: string;
  resourceId?: string | null;
  findingId?: string | null;
  title: string;
  small?: boolean;
}) {
  const t = useTranslator();
  const router = useRouter();
  return (
    <button type="button" className={`btn btn-primary${small ? ' btn-sm' : ''}`} onClick={() => router.push(draftHref(slug, { resourceId, findingId, title, ask: true }))}>
      <Icon name="assistant" size={small ? 14 : 16} />
      {t('assistant.ask')}
    </button>
  );
}

interface AnalysisPayload {
  id: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  engine: string;
  model: string | null;
  kind: string;
  trigger: string;
  effort: string | null;
  label: string | null;
  language: string | null;
  reused: boolean;
  playbook: { id: string; status: string; uses: number; updatedAt: number; model: string | null } | null;
  summary: string | null;
  actions: AnalysisResult | null;
  text: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

/** The models a call site offers, and what it uses when nothing is picked. */
export interface ModelChoice {
  engine: string;
  defaultModel: string;
  defaultEffort: Effort;
  options: { id: string; name: string }[];
  source?: 'project' | 'global';
  scope?: string;
}

export interface PlaybookView {
  id: string;
  status: 'active' | 'approved' | 'retired';
  uses: number;
  model: string | null;
  updatedAt: number;
  lastUsedAt: number | null;
  language: string;
}

const URGENCY_TONE = { now: 'crit', soon: 'warn', later: 'info' } as const;
const RISK_TONE = { low: 'ok', medium: 'info', high: 'warn', critical: 'crit' } as const;
const PICK_KEY = 'wizmoni_analysis_pick';

export interface AnalysisPick {
  model: string;
  effort: Effort;
  language: OutputLanguage;
}

/**
 * Model, effort and language for one call. The last pick is remembered in this browser; an
 * empty pick means the defaults from Settings (Claude Opus 5.5 unless someone changed it)
 * and the language the screens are in.
 */
export function ModelPicker({ choice, value, onChange }: { choice: ModelChoice; value: AnalysisPick; onChange: (next: AnalysisPick) => void }) {
  const t = useTranslator();
  const known = choice.options.some((option) => option.id === value.model);
  return (
    <div className="model-picker">
      <SelectBox className="select select-sm" aria-label={t('analysis.model')} value={value.model} onChange={(event) => onChange({ ...value, model: event.target.value })}>
        {!known ? <option value={value.model}>{value.model}</option> : null}
        {choice.options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
            {option.id === choice.defaultModel ? ` · ${t('analysis.default')}` : ''}
          </option>
        ))}
      </SelectBox>
      <SelectBox className="select select-sm" aria-label={t('analysis.effort')} value={value.effort} onChange={(event) => onChange({ ...value, effort: event.target.value as Effort })}>
        {EFFORTS.map((effort) => (
          <option key={effort} value={effort}>
            {t(`settings.effort.${effort}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
      <SelectBox className="select select-sm" aria-label={t('analysis.language')} title={t('analysis.language')} value={value.language} onChange={(event) => onChange({ ...value, language: event.target.value as OutputLanguage })}>
        {OUTPUT_LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {t(`analysis.languageName.${language}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
    </div>
  );
}

const FALLBACK_CHOICE: ModelChoice = { engine: 'api', defaultModel: DEFAULT_MODEL, defaultEffort: 'high', options: [{ id: DEFAULT_MODEL, name: 'Claude Opus 5.5' }] };

/** The models and defaults every call site shares, read once and kept. */
export function useModelChoice(projectId?: string | null, process?: ClaudeProcess): ModelChoice {
  const scope = projectId && process ? `${projectId}:${process}` : undefined;
  const { data } = useSWR<ModelChoice>(scope ? `/api/claude/choice?project=${encodeURIComponent(projectId as string)}&process=${process}` : '/api/claude/choice', fetchJson, { revalidateOnFocus: false, dedupingInterval: 300_000 });
  return useMemo(() => ({ ...(data ?? FALLBACK_CHOICE), scope }), [data, scope]);
}

const PICK_EVENT = 'wizmoni:analysis-pick';

function subscribePick(callback: () => void): () => void {
  window.addEventListener('storage', callback);
  window.addEventListener(PICK_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(PICK_EVENT, callback);
  };
}

function readPick(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parsePick(raw: string | null, language: OutputLanguage, choice: ModelChoice): AnalysisPick | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as { model?: unknown; effort?: unknown; language?: unknown; base?: { model?: unknown; effort?: unknown } } | null;
    if (!saved || typeof saved.model !== 'string' || !saved.model) return null;
    const savedLanguage = isOutputLanguage(saved.language) ? saved.language : language;
    if (saved.base && (saved.base.model !== choice.defaultModel || saved.base.effort !== choice.defaultEffort)) return { model: choice.defaultModel, effort: choice.defaultEffort, language: savedLanguage };
    return { model: saved.model, effort: EFFORTS.includes(saved.effort as Effort) ? (saved.effort as Effort) : 'high', language: savedLanguage };
  } catch {
    return null;
  }
}

/** The pick shared by every call site in this browser, read from storage after hydration so server and client agree. */
export function useModelPick(choice: ModelChoice) {
  const locale = useLocale();
  const key = choice.scope ? `${PICK_KEY}:${choice.scope}` : PICK_KEY;
  const read = useCallback(() => readPick(key), [key]);
  const raw = useSyncExternalStore(subscribePick, read, () => null);
  const stored = useMemo(() => parsePick(raw, locale, choice), [raw, locale, choice]);
  const [local, setLocal] = useState<AnalysisPick | null>(null);
  const pick: AnalysisPick = local ?? stored ?? { model: choice.defaultModel, effort: choice.defaultEffort, language: locale };
  const update = (next: AnalysisPick) => {
    setLocal(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(choice.scope ? { ...next, base: { model: choice.defaultModel, effort: choice.defaultEffort } } : next));
      window.dispatchEvent(new Event(PICK_EVENT));
    } catch {
      // Storage may be unavailable; the pick then lasts only for this page.
    }
  };
  return [pick, update] as const;
}

export function AnalysisView({ id, onFinished }: { id: string; onFinished?: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<AnalysisPayload>(`/api/analyses/${id}`, fetchJson, {
    refreshInterval: (latest) => (latest && latest.status !== 'RUNNING' ? 0 : 2000),
  });
  const finished = data?.status === 'SUCCEEDED';
  const told = useRef(false);
  useEffect(() => {
    if (finished && !told.current) {
      told.current = true;
      onFinished?.();
    }
  }, [finished, onFinished]);
  if (!data || data.status === 'RUNNING') {
    return (
      <div className="row muted small">
        <span className="typing">
          <i />
          <i />
          <i />
        </span>
        {t('analysis.running')}
        {data?.model ? <span className="faint xs">{data.model}</span> : null}
      </div>
    );
  }
  if (data.status === 'FAILED') return <FailureBox error={data.error} retry={null} />;
  const result = data.actions && Array.isArray(data.actions.causes) && Array.isArray(data.actions.actions) && Array.isArray(data.actions.watch) && data.actions.risk in RISK_TONE ? data.actions : null;
  const meta = (
    <div className="row wrap" style={{ gap: 6 }}>
      {result ? <Chip tone={RISK_TONE[result.risk]}>{t(`analysis.risk.${result.risk}` as MessageKey)}</Chip> : null}
      {data.reused ? (
        <Chip tone="accent" title={t('analysis.reusedHint')}>
          <Icon name="check" size={11} />
          {t('analysis.reused')}
        </Chip>
      ) : null}
      <span className="faint xs">
        {data.reused ? t('analysis.fromModel', { model: data.model ?? '—' }) : [data.engine, data.model, data.effort].filter(Boolean).join(' · ')}
        {isOutputLanguage(data.language) ? ` · ${t(`analysis.languageName.${data.language}` as MessageKey)}` : ''}
        {' · '}
        {format.dateTime(data.finishedAt ?? data.createdAt)}
      </span>
      <ExportMenu of="analysis" id={id} />
    </div>
  );
  if (!result)
    return (
      <div className="stack">
        {meta}
        <Markdown text={data.text ?? ''} />
      </div>
    );
  return (
    <div className="stack">
      {meta}
      <Markdown text={result.summary} />
      {result.causes.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('analysis.causes')}</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {result.causes.map((cause, index) => (
              <li key={index} className="small">
                <InlineMarkdown text={cause} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <span className="eyebrow">{t('analysis.actions')}</span>
      {result.actions.map((action, index) => (
        <div key={index} className="action-card">
          <div className="row spread wrap">
            <b>
              {index + 1}. <InlineMarkdown text={action.title} />
            </b>
            <div className="row wrap">
              <Chip tone={URGENCY_TONE[action.urgency]}>{t(`analysis.urgency.${action.urgency}` as MessageKey)}</Chip>
              <Chip>{t(`analysis.kind.${action.kind}` as MessageKey)}</Chip>
              {action.automatable ? <Chip tone="accent">{t('analysis.automatable')}</Chip> : null}
            </div>
          </div>
          <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>
            <InlineMarkdown text={action.detail} />
          </div>
        </div>
      ))}
      {result.watch.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('analysis.watch')}</span>
          <div className="row wrap">
            {result.watch.map((item, index) => (
              <Chip key={index} tone="info">
                {item}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PlaybookBox({
  playbook,
  languages,
  findingId,
  language,
  onLanguage,
  onReused,
}: {
  playbook: PlaybookView;
  languages: string[];
  findingId: string;
  language: OutputLanguage;
  onLanguage: (language: string) => void;
  onReused: (id: string) => void;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="playbook-box">
      <div className="row spread wrap">
        <span className="row" style={{ gap: 8 }}>
          <Icon name="flows" size={14} />
          <b className="small">{t('playbook.title')}</b>
          <Chip tone={playbook.status === 'approved' ? 'ok' : playbook.status === 'retired' ? 'muted' : 'info'}>{t(`playbook.status.${playbook.status}` as MessageKey)}</Chip>
          {languages.length > 1 ? (
            <Segmented value={playbook.language} options={languages.map((item) => ({ value: item, label: isOutputLanguage(item) ? t(`analysis.languageName.${item}` as MessageKey) : item.toUpperCase() }))} onChange={onLanguage} />
          ) : isOutputLanguage(playbook.language) ? (
            <Chip tone="muted">{t(`analysis.languageName.${playbook.language}` as MessageKey)}</Chip>
          ) : null}
        </span>
        <span className="faint xs">{t('playbook.meta', { uses: playbook.uses, model: playbook.model ?? '—', date: format.dateTime(playbook.updatedAt) })}</span>
      </div>
      <div className="xs muted">{playbook.status === 'retired' ? t('playbook.retiredHint') : t('playbook.hint')}</div>
      {languages.length === 1 && playbook.language !== language && isOutputLanguage(playbook.language) ? (
        <div className="xs muted">{t('playbook.otherLanguage', { stored: t(`analysis.languageName.${playbook.language}` as MessageKey), wanted: t(`analysis.languageName.${language}` as MessageKey) })}</div>
      ) : null}
      <div className="row wrap">
        {playbook.status !== 'retired' && allowed('assistant.playbooks') ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const result = await reusePlaybookAction(findingId, playbook.id);
                if ('error' in result) setError(t(result.error as MessageKey));
                else onReused(result.id);
              })
            }
          >
            <Icon name="play" size={13} />
            {t('playbook.apply')}
          </button>
        ) : null}
        {!allowed('assistant.playbooks') ? null : playbook.status === 'active' ? (
          <ActionButton small icon="check" action={() => setPlaybookStatusAction(playbook.id, 'approved')}>
            {t('playbook.approve')}
          </ActionButton>
        ) : null}
        {!allowed('assistant.playbooks') ? null : playbook.status !== 'retired' ? (
          <ActionButton small variant="ghost" icon="x" action={() => setPlaybookStatusAction(playbook.id, 'retired')}>
            {t('playbook.retire')}
          </ActionButton>
        ) : (
          <ActionButton small icon="refresh" action={() => setPlaybookStatusAction(playbook.id, 'active')}>
            {t('playbook.restore')}
          </ActionButton>
        )}
      </div>
      {error ? <div className="error-text xs">{error}</div> : null}
    </div>
  );
}

/**
 * Start an analysis and show it in place. Where a stored playbook already answers this
 * finding, it is offered first, since it costs no call; asking Claude again replaces it.
 */
export function AnalyseButton({
  projectId,
  findingId,
  resourceId,
  initialId,
  playbooks = [],
  focus,
}: {
  projectId: string;
  findingId?: string | null;
  resourceId?: string | null;
  initialId?: string | null;
  playbooks?: PlaybookView[];
  focus?: boolean;
}) {
  const models = useModelChoice(projectId, 'analysis');
  const t = useTranslator();
  const [analysisId, setAnalysisId] = useState<string | null>(initialId ?? null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useModelPick(models);
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus]);
  /* One playbook per language may be stored: the one switched to, else the one in the answer language, else one still in use. */
  const [shownLanguage, setShownLanguage] = useState<string | null>(null);
  const playbook =
    playbooks.find((item) => item.language === (shownLanguage ?? pick.language)) ?? playbooks.find((item) => item.status !== 'retired') ?? playbooks[0] ?? null;
  return (
    <div className="stack" ref={box}>
      {playbook && findingId ? (
        <PlaybookBox playbook={playbook} languages={playbooks.map((item) => item.language)} findingId={findingId} language={pick.language} onLanguage={setShownLanguage} onReused={setAnalysisId} />
      ) : null}
      <div className="row wrap">
        <ModelPicker choice={models} value={pick} onChange={setPick} />
        <button
          type="button"
          className={focus && !analysisId ? 'btn btn-primary' : 'btn'}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                const started = await startAnalysisAction(projectId, { findingId, resourceId, model: pick.model, effort: pick.effort, language: pick.language });
                setAnalysisId(started.id);
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : String(failure));
              }
            })
          }
        >
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="assistant" size={16} />}
          {analysisId || playbook ? t('analysis.again') : t('analysis.start')}
        </button>
      </div>
      {playbook && playbook.status !== 'retired' ? <div className="xs faint">{t('playbook.againHint')}</div> : null}
      {error ? <div className="error-text small">{error}</div> : null}
      {analysisId ? <AnalysisView key={analysisId} id={analysisId} onFinished={findingId ? () => router.refresh() : undefined} /> : null}
    </div>
  );
}
