import type { Assertion, AssertionOutcome } from '@/core/checks/model';
import { assertionLabel, evaluateAssertion, readPath, stepError } from '@/core/checks/model';
import { statusMatches } from '@/core/endpoints/derive';

export interface HttpObserved {
  status: number;
  headers: Record<string, string>;
  body: string;
  ms: number;
}

export interface ProtocolObserved {
  ms: number;
  value: string;
  count: number | null;
}

export const DEFAULT_STATUS: Assertion = { target: 'status', path: '', op: 'equals', value: '200-399' };
export const NOT_STORED = '(not stored)';

export function parseJson(text: string): { ok: boolean; value: unknown } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: undefined };
  }
}

function unavailable(assertion: Assertion): AssertionOutcome {
  return { label: assertionLabel(assertion), ok: false, actual: '(not available)' };
}

export function evaluateHttp(assertions: Assertion[], observed: HttpObserved): AssertionOutcome[] {
  const list = assertions.length ? assertions : [DEFAULT_STATUS];
  let json: { ok: boolean; value: unknown } | null = null;
  const jsonOf = () => (json ??= parseJson(observed.body));
  return list.map((assertion) => {
    switch (assertion.target) {
      case 'status':
        if ((assertion.op === 'equals' || assertion.op === 'notEquals') && /^\s*\d{3}\s*-\s*\d{3}\s*$|,|^\s*[1-5]xx\s*$/i.test(assertion.value)) {
          const inside = statusMatches(assertion.value, observed.status);
          return { label: assertionLabel(assertion), ok: assertion.op === 'equals' ? inside : !inside, actual: String(observed.status) };
        }
        return evaluateAssertion(assertion, true, observed.status);
      case 'latency':
        return evaluateAssertion(assertion, true, Math.round(observed.ms));
      case 'body':
        return evaluateAssertion(assertion, true, observed.body);
      case 'json': {
        const parsed = jsonOf();
        const read = parsed.ok ? readPath(parsed.value, assertion.path) : { found: false, value: undefined };
        return evaluateAssertion(assertion, read.found, read.value);
      }
      case 'header': {
        const value = observed.headers[assertion.path.trim().toLowerCase()];
        return evaluateAssertion(assertion, value !== undefined, value);
      }
      default:
        return unavailable(assertion);
    }
  });
}

export function evaluateProtocol(assertions: Assertion[], observed: ProtocolObserved): AssertionOutcome[] {
  return assertions.map((assertion) => {
    switch (assertion.target) {
      case 'latency':
        return evaluateAssertion(assertion, true, Math.round(observed.ms));
      case 'count':
        return evaluateAssertion(assertion, observed.count !== null, observed.count);
      case 'body':
      case 'answers':
        return evaluateAssertion(assertion, true, observed.value);
      default:
        return unavailable(assertion);
    }
  });
}

export function failureOf(outcomes: AssertionOutcome[]): string | null {
  return stepError(outcomes);
}
