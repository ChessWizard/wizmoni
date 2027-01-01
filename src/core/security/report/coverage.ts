import { securityCheck } from '../checks';
import { TESTING_GUIDE, checksCovering } from '../references';
import type { ScanResultRow } from '../scans';

export const COVERAGE_STATES = ['failed', 'passed', 'unread', 'open', 'person'] as const;
export type CoverageState = (typeof COVERAGE_STATES)[number];

export interface CoveredTest {
  id: string;
  name: string;
  url: string;
  state: CoverageState;
  checks: string[];
}

export interface CoverageGroup {
  id: string;
  name: string;
  tests: CoveredTest[];
}

type Seen = Pick<ScanResultRow, 'check' | 'state' | 'accepted'>;

function stateOf(checks: readonly string[], seen: ReadonlyMap<string, readonly Seen[]>): CoverageState {
  if (!checks.length) return 'person';
  const rows = checks.flatMap((check) => seen.get(check) ?? []);
  if (rows.some((row) => row.state === 'fail')) return 'failed';
  if (rows.some((row) => row.state === 'pass')) return 'passed';
  return rows.some((row) => row.state === 'error') ? 'unread' : 'open';
}

/** The OWASP testing guide test by test: what the checks answered, what was not part of this scan, and what needs a person. */
export function testingCoverage(results: readonly Seen[]): CoverageGroup[] {
  const seen = new Map<string, Seen[]>();
  for (const row of results) seen.set(row.check, [...(seen.get(row.check) ?? []), row]);
  return TESTING_GUIDE.map((category) => ({
    id: category.id,
    name: category.name,
    tests: category.tests.map((test) => {
      const checks = checksCovering('wstg', test.id).filter((check) => securityCheck(check));
      return { id: test.id, name: test.name, url: test.url, state: stateOf(checks, seen), checks };
    }),
  }));
}

export function coverageCounts(groups: readonly CoverageGroup[]): Record<CoverageState, number> & { total: number } {
  const tests = groups.flatMap((group) => group.tests);
  const count = (state: CoverageState) => tests.filter((test) => test.state === state).length;
  return { failed: count('failed'), passed: count('passed'), unread: count('unread'), open: count('open'), person: count('person'), total: tests.length };
}
