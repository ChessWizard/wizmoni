'use client';

import { useMemo, useState } from 'react';
import type { CoverageState, CoveredTest } from '@/core/security/report/coverage';
import { COVERAGE_STATES, coverageCounts, testingCoverage } from '@/core/security/report/coverage';
import { GUIDE_URL } from '@/core/security/references';
import type { ScanResultRow } from '@/core/security/scans';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';
import type { Tone } from '@/shared/ui/primitives';
import { useDynamic } from './scan-bits';

const TONE: Record<CoverageState, Tone> = { failed: 'crit', passed: 'ok', unread: 'warn', open: 'muted', person: 'accent' };

function Test({ test }: { test: CoveredTest }) {
  const t = useTranslator();
  const say = useDynamic();
  return (
    <li>
      <Chip tone={TONE[test.state]}>{t(`security.report.coverage.${test.state}`)}</Chip>
      <span className="grow small">
        <a href={test.url} target="_blank" rel="noreferrer noopener" lang="en">
          {test.name}
        </a>
        {test.checks.length ? <span className="xs muted">{test.checks.map((check) => say(`scan.check.${check}`, undefined, check)).join(' · ')}</span> : null}
      </span>
      <span className="xs faint mono">{test.id}</span>
    </li>
  );
}

/** The OWASP testing guide next to a scan: what the checks answered and what still needs a person. */
export function CoverageList({ results }: { results: readonly Pick<ScanResultRow, 'check' | 'state' | 'accepted'>[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [state, setState] = useState<CoverageState | null>(null);
  const groups = useMemo(() => testingCoverage(results), [results]);
  const counts = useMemo(() => coverageCounts(groups), [groups]);
  const shown = groups.map((group) => ({ ...group, tests: state ? group.tests.filter((test) => test.state === state) : group.tests })).filter((group) => group.tests.length);
  return (
    <div className="stack">
      <p className="small muted">
        {t('security.report.coverageBody', { total: counts.total, covered: counts.total - counts.person })}{' '}
        <a href={GUIDE_URL} target="_blank" rel="noreferrer noopener">
          {t('security.coverage.guide')}
        </a>
      </p>
      <div className="sec-coverage-bar" aria-hidden="true">
        {COVERAGE_STATES.map((item) => (counts[item] ? <span key={item} data-state={item} style={{ flexGrow: counts[item] }} /> : null))}
      </div>
      <div className="row wrap sec-coverage-states">
        {COVERAGE_STATES.map((item) => (
          <button key={item} type="button" className="sec-coverage-state" data-state={item} aria-pressed={state === item} disabled={!counts[item]} onClick={() => setState(state === item ? null : item)}>
            <b>{format.number(counts[item])}</b> {t(`security.report.coverage.${item}`)}
          </button>
        ))}
      </div>
      <div className="stack-sm">
        {shown.map((group) => (
          <details key={group.id} className="sec-coverage-group" open={state !== null}>
            <summary>
              <span className="grow" lang="en">
                {group.name}
              </span>
              <span className="xs muted num">
                {format.number(group.tests.filter((test) => test.state === 'passed' || test.state === 'failed').length)}/{format.number(group.tests.length)}
              </span>
            </summary>
            <ul className="sec-coverage-tests">
              {group.tests.map((test) => (
                <Test key={test.id} test={test} />
              ))}
            </ul>
          </details>
        ))}
      </div>
      <p className="xs faint">{t('security.report.limits')}</p>
    </div>
  );
}
