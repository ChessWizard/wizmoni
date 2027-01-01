'use client';

import type { ReactNode } from 'react';
import { Suspense, createContext, lazy, useContext, useMemo } from 'react';
import type { EvidenceLine } from '@/core/security/evidence';
import { evidenceLines } from '@/core/security/evidence';
import type { GuideSubject } from '@/core/security/guides/model';
import type { ReportAttack, ReportWords } from '@/core/security/report/model';
import type { PlanStep, PlanTarget, ScanResultRow } from '@/core/security/scans';
import { useLocale } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { SkeletonLines } from '@/shared/ui/skeleton';

export type Subjects = Readonly<Record<string, GuideSubject>>;

const NONE: Subjects = {};
const SubjectContext = createContext<Subjects>(NONE);

/** What the fix lines need to know about the resources a page is about. */
export function GuideSubjects({ subjects, children }: { subjects: Subjects; children: ReactNode }) {
  return <SubjectContext.Provider value={subjects}>{children}</SubjectContext.Provider>;
}

export const useSubjects = () => useContext(SubjectContext);

/** The words of the security reports, bound to the reader of this screen. */
export function useReportWords(): ReportWords {
  const locale = useLocale();
  const format = useFormat();
  return useMemo(
    () => ({
      language: locale,
      say: (key, params) => translateDynamic(locale, key, params),
      number: (value) => format.number(value, Number.isInteger(value) ? 0 : 2),
      percent: (share) => format.percent(share, 0),
      moment: (at) => format.dateTime(at),
      duration: (ms) => format.duration(ms / 1000),
    }),
    [locale, format],
  );
}

export function EvidenceLines({ lines }: { lines: readonly EvidenceLine[] }) {
  if (!lines.length) return null;
  return (
    <dl className="sec-evidence">
      {lines.map((line, index) => (
        <div key={index}>
          {line.label ? <dt>{line.label}</dt> : null}
          <dd className={line.label ? undefined : 'is-note'}>{line.values.length > 1 ? line.values.map((value, at) => <span key={at}>{value}</span>) : line.values[0]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EvidenceList({ row }: { row: Pick<ScanResultRow, 'check' | 'evidence'> }) {
  const words = useReportWords();
  return <EvidenceLines lines={evidenceLines(row, words)} />;
}

const LazyProblem = lazy(async () => ({ default: (await import('./problem-detail')).ProblemDetail }));
const LazyAdvice = lazy(async () => ({ default: (await import('./problem-detail')).AttackAdviceDetail }));
const LazyCoverage = lazy(async () => ({ default: (await import('./coverage-list')).CoverageList }));

const Waiting = () => <SkeletonLines lines={4} />;

/** Everything about one problem: why it matters, where it is, what to do and the lines that do it. */
export function ProblemDetail(props: { slug: string; step: PlanStep; showResource: boolean; actions?: (target: PlanTarget) => ReactNode }) {
  return (
    <Suspense fallback={<Waiting />}>
      <LazyProblem {...props} />
    </Suspense>
  );
}

export function AttackAdviceDetail(props: { attack: ReportAttack; fixes: number; action?: ReactNode }) {
  return (
    <Suspense fallback={<Waiting />}>
      <LazyAdvice {...props} />
    </Suspense>
  );
}

export function CoverageList(props: { results: readonly Pick<ScanResultRow, 'check' | 'state' | 'accepted'>[] }) {
  return (
    <Suspense fallback={<Waiting />}>
      <LazyCoverage {...props} />
    </Suspense>
  );
}
