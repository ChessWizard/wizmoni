'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import type { HelpLanguage } from '@/core/help/model';
import { runLimited } from '@/core/help/status';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { withBasePath } from '@/shared/lib/base-path';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';

export const TRANSLATE_CONCURRENCY = 3;

export type TranslateItem = { kind: 'page'; pageId: string } | { kind: 'texts' };

export interface TranslateJob {
  item: TranslateItem;
  language: HelpLanguage;
  label: string;
}

interface LanguageProgress {
  total: number;
  done: number;
  failed: number;
}

export interface TranslateProgress {
  running: boolean;
  total: number;
  done: number;
  failures: { label: string; language: HelpLanguage; error: string }[];
  languages: Partial<Record<HelpLanguage, LanguageProgress>>;
}

export function useTranslationRunner(projectSlug: string, centerId: string) {
  const router = useRouter();
  const [progress, setProgress] = useState<TranslateProgress | null>(null);
  const stopped = useRef(false);
  const run = useCallback(
    async (jobs: readonly TranslateJob[], publish: boolean) => {
      if (!jobs.length) return;
      stopped.current = false;
      const languages: Partial<Record<HelpLanguage, LanguageProgress>> = {};
      for (const job of jobs) {
        const entry = languages[job.language] ?? { total: 0, done: 0, failed: 0 };
        entry.total += 1;
        languages[job.language] = entry;
      }
      setProgress({ running: true, total: jobs.length, done: 0, failures: [], languages });
      const ordered = [...jobs].sort((a, b) => a.language.localeCompare(b.language));
      await runLimited(
        ordered,
        TRANSLATE_CONCURRENCY,
        async (job) => {
          if (stopped.current) return { ok: false, error: 'help.translate.stopped' };
          try {
            const response = await fetch(withBasePath(`/p/${projectSlug}/help/${centerId}/translate`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: job.item, language: job.language, publish }) });
            if (!response.ok) return { ok: false, error: response.status === 401 ? 'help.translate.forbidden' : 'help.translate.failed' };
            return (await response.json()) as { ok: boolean; error?: string };
          } catch {
            return { ok: false, error: 'help.translate.failed' };
          }
        },
        (result, job) =>
          setProgress((current) => {
            if (!current) return current;
            const entry = current.languages[job.language] ?? { total: 0, done: 0, failed: 0 };
            return {
              ...current,
              done: current.done + 1,
              failures: result.ok ? current.failures : [...current.failures, { label: job.label, language: job.language, error: result.error ?? 'help.translate.failed' }],
              languages: { ...current.languages, [job.language]: { ...entry, done: entry.done + 1, failed: entry.failed + (result.ok ? 0 : 1) } },
            };
          }),
      );
      setProgress((current) => (current ? { ...current, running: false } : current));
      router.refresh();
    },
    [centerId, projectSlug, router],
  );
  const stop = useCallback(() => {
    stopped.current = true;
  }, []);
  return { progress, run, stop, clear: () => setProgress(null) };
}

export function TranslateProgressView({ progress, onStop, onClose }: { progress: TranslateProgress; onStop: () => void; onClose: () => void }) {
  const t = useTranslator();
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="hc-progress" role="status" aria-live="polite">
      <div className="row wrap">
        <Icon name={progress.running ? 'refresh' : progress.failures.length ? 'alert' : 'check'} size={16} className={progress.running ? 'spin' : undefined} />
        <b className="grow">{progress.running ? t('help.translate.running', { done: progress.done, total: progress.total }) : t('help.translate.finished', { done: progress.done - progress.failures.length, total: progress.total })}</b>
        {progress.running ? (
          <button type="button" className="btn btn-sm" onClick={onStop}>
            {t('help.translate.stop')}
          </button>
        ) : (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            {t('common.close')}
          </button>
        )}
      </div>
      <div className="hc-progress-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </div>
      <ul className="hc-progress-langs">
        {Object.entries(progress.languages).map(([code, entry]) => (
          <li key={code}>
            <span lang={code}>{LANGUAGE_INFO[code as HelpLanguage].native}</span>
            <span className="hc-progress-bar is-small" aria-hidden="true">
              <span style={{ width: `${entry.total ? Math.round((entry.done / entry.total) * 100) : 0}%` }} />
            </span>
            <span className="xs faint">
              {entry.done}/{entry.total}
              {entry.failed ? ` · ${t('help.translate.failedCount', { count: entry.failed })}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {progress.failures.length ? (
        <Notice tone="crit">
          <ul className="hc-progress-failures">
            {progress.failures.slice(0, 10).map((failure, index) => (
              <li key={index}>
                <b>{failure.label}</b> · {LANGUAGE_INFO[failure.language].native}: {hasKey(failure.error) ? t(failure.error as MessageKey) : failure.error}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
    </div>
  );
}
