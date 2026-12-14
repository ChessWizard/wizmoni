'use client';

import Link from 'next/link';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Panel } from '@/shared/ui/primitives';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { BudgetRow } from '@/services/costs/budgets';
import type { SavingRow } from '@/services/costs/savings';
import { useMoney } from './costs-screen';

const LEVEL_TONE: Record<BudgetRow['status']['level'], Tone> = { crit: 'crit', warn: 'warn', ok: 'ok', none: 'muted' };

function BudgetLine({ budget }: { budget: BudgetRow }) {
  const t = useTranslator();
  const money = useMoney(budget.currency);
  const status = budget.status;
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="row spread wrap">
        <span className="row" style={{ gap: 6 }}>
          <strong>{budget.name}</strong>
          <Chip tone={LEVEL_TONE[status.level]}>{t(`costs.budget.level.${status.level}`)}</Chip>
        </span>
        <span className="small">{t('costs.budget.ofAmount', { share: Math.round(status.share * 100), amount: money.full(budget.amount) })}</span>
      </div>
      <div className={`budget-bar${status.level === 'crit' ? ' is-crit' : status.level === 'warn' ? ' is-warn' : ''}`}>
        <i style={{ width: `${Math.min(100, Math.max(0, status.share * 100))}%` }} />
      </div>
      <div className="xs faint">
        {t('costs.budget.spent', { month: status.month })}: {money.full(status.spent)}
        {status.forecast !== null ? ` · ${t('costs.budget.forecast')}: ${money.full(status.forecast)}` : ''}
      </div>
    </div>
  );
}

function SavingLine({ row }: { row: SavingRow }) {
  const t = useTranslator();
  const money = useMoney(row.currency ?? 'USD');
  return (
    <div className="row spread wrap">
      <span className="small">{t(`costs.savings.kind.${row.kind}`)}</span>
      <span className="small">{row.monthly !== null && row.currency ? t('costs.extras.saving', { value: money.full(row.monthly) }) : t('costs.savings.noPrice')}</span>
    </div>
  );
}

export function ResourceCostExtras({ slug, budgets, savings }: { slug: string; budgets: BudgetRow[]; savings: SavingRow[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="grid cols-2 align-start">
      <Panel
        title={t('costs.extras.budgets')}
        icon="target"
        actions={
          <Link href={`/p/${slug}/costs?tab=budgets`} className="btn btn-sm btn-ghost">
            {t('costs.extras.manage')}
          </Link>
        }
      >
        {budgets.length ? (
          <div className="stack">
            {budgets.map((budget) => (
              <BudgetLine key={budget.id} budget={budget} />
            ))}
          </div>
        ) : (
          <p className="small muted">{t('costs.extras.noBudgets')}</p>
        )}
      </Panel>
      <Panel
        title={t('costs.extras.savings')}
        icon="coins"
        actions={
          <Link href={`/p/${slug}/costs?tab=savings`} className="btn btn-sm btn-ghost">
            {t('costs.extras.review')}
          </Link>
        }
      >
        {savings.length ? (
          <div className="stack">
            {savings.map((row) => (
              <SavingLine key={row.id} row={row} />
            ))}
            <span className="xs faint">{t('costs.extras.seen', { ago: format.ago(Math.max(...savings.map((row) => row.lastSeenAt))) })}</span>
          </div>
        ) : (
          <p className="small muted">{t('costs.extras.noSavings')}</p>
        )}
      </Panel>
    </div>
  );
}
