'use client';

import type { CheckResult } from '@/core/checks/model';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';

export function remainingTone(remaining: number | null): 'ok' | 'warn' | 'crit' | 'muted' {
  if (remaining === null) return 'muted';
  if (remaining <= 0) return 'crit';
  return remaining < 0.25 ? 'warn' : 'ok';
}

export function BudgetBar({ remaining }: { remaining: number | null }) {
  const tone = remainingTone(remaining);
  const width = remaining === null ? 0 : Math.max(0, Math.min(1, remaining)) * 100;
  return (
    <div className={`budget-bar${tone === 'warn' ? ' is-warn' : tone === 'crit' ? ' is-crit' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}>
      <i style={{ width: `${width}%` }} />
    </div>
  );
}

export function ResultView({ result }: { result: CheckResult }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <Chip tone={result.ok ? 'ok' : 'crit'}>{result.ok ? t('check.result.passed') : t('check.result.failed')}</Chip>
        {result.latencyMs !== null ? <span className="small muted">{t('check.result.latency', { ms: format.number(result.latencyMs, 0) })}</span> : null}
        <span className="small faint">{format.dateTime(result.at)}</span>
      </div>
      {result.error ? <div className="error-text small mono">{result.error}</div> : null}
      <div className="step-list">
        {result.steps.map((step, index) => (
          <div key={`${step.name}-${index}`} className="step-card">
            <div className="row spread wrap">
              <b className="small">
                {step.name} <span className="mono faint">{step.target}</span>
              </b>
              <span className="row" style={{ gap: 6 }}>
                {step.status !== null ? <Chip tone={step.status < 400 ? 'muted' : 'crit'}>{step.status}</Chip> : null}
                {step.latencyMs !== null ? <span className="xs muted">{format.number(step.latencyMs, 0)} ms</span> : null}
                <Chip tone={step.ok ? 'ok' : 'crit'}>{step.ok ? 'OK' : t('check.result.failed')}</Chip>
              </span>
            </div>
            {step.error && !step.assertions.length ? <div className="xs error-text mono">{step.error}</div> : null}
            {step.assertions.length ? (
              <table className="table compact">
                <tbody>
                  {step.assertions.map((assertion, at) => (
                    <tr key={at}>
                      <td style={{ width: 22 }}>{assertion.ok ? '✓' : '✗'}</td>
                      <td className="mono xs">{assertion.label}</td>
                      <td className="mono xs faint">{assertion.actual}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {step.extracted.length ? <div className="xs muted">{t('check.result.extracted', { names: step.extracted.join(', ') })}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
