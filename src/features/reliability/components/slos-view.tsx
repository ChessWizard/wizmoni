'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { SloRow, SloSources } from '@/services/slo/manage';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { deleteSloAction, setSloEnabledAction } from '../actions';
import { SloEditor } from './slo-editor';
import { BudgetBar, remainingTone } from './shared';

export function sloSummary(row: Pick<SloRow, 'timeSliced' | 'badMinutes' | 'allowedBadMinutes' | 'total' | 'good'>, t: ReturnType<typeof useTranslator>, format: ReturnType<typeof useFormat>): string {
  if (row.timeSliced && row.allowedBadMinutes !== null) return t('slo.badMinutes', { used: format.number(row.badMinutes ?? 0, 0), allowed: format.number(row.allowedBadMinutes, 0) });
  return t('slo.badEvents', { bad: format.compact(Math.max(0, row.total - row.good)), total: format.compact(row.total) });
}

export function burnTone(burn: number | null, threshold: number | null): 'crit' | 'warn' | 'muted' {
  if (burn === null || threshold === null) return 'muted';
  if (burn >= threshold) return 'crit';
  return burn >= 1 ? 'warn' : 'muted';
}

export function SlosView({ project, rows, sources, services }: { project: { id: string; slug: string }; rows: SloRow[]; sources: SloSources; services: string[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<SloRow | 'new' | null>(null);
  return (
    <div className="stack">
      <Panel
        title={t('slo.title')}
        icon="target"
        actions={
          allowed('reliability.slos.manage') ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
              <Icon name="plus" size={14} />
              {t('slo.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('slo.lede')}</p>
        {!rows.length ? (
          <Empty title={t('slo.empty')} body={t('slo.emptyBody')} />
        ) : (
          <div className="grid cols-2">
            {rows.map((row) => {
              const tone = remainingTone(row.remaining);
              return (
                <div key={row.id} className="obs-card stack" style={{ gap: 8, opacity: row.enabled ? 1 : 0.6 }}>
                  <div className="row spread wrap">
                    <Link href={`/p/${project.slug}/reliability/slo/${row.id}`} className="title">
                      {row.name}
                    </Link>
                    <span className="row wrap" style={{ gap: 4 }}>
                      {row.firing.map((rule) => (
                        <Chip key={rule} tone={rule === 'slo.fastBurn' ? 'crit' : 'warn'}>
                          {t(`rule.${rule}.title` as MessageKey)}
                        </Chip>
                      ))}
                      {!row.enabled ? <Chip tone="muted">{t('common.disabled')}</Chip> : null}
                    </span>
                  </div>
                  <div className="xs muted">
                    {t('slo.objectiveLine', { objective: format.number(row.objective, 3), days: row.windowDays })}
                    {row.resourceName ? ` · ${row.resourceName}` : ''} · {t(`slo.kind.${row.indicator?.kind ?? 'ratio'}` as MessageKey)}
                  </div>
                  <div className="row spread">
                    <span>
                      <span className="eyebrow">{t('slo.sli')}</span> <b className="num">{row.sli === null ? '—' : format.percent(row.sli, 3)}</b>
                    </span>
                    <span>
                      <span className="eyebrow">{t('slo.remaining')}</span>{' '}
                      <b className="num" style={{ color: tone === 'crit' ? 'var(--crit)' : tone === 'warn' ? 'var(--warn)' : undefined }}>
                        {row.remaining === null ? '—' : format.percent(row.remaining, 1)}
                      </b>
                    </span>
                  </div>
                  <BudgetBar remaining={row.remaining} />
                  <div className="row spread wrap xs muted">
                    <span>{row.total > 0 ? sloSummary(row, t, format) : t('slo.noData')}</span>
                    <span className="row" style={{ gap: 4 }}>
                      <Chip tone={burnTone(row.burn.h1, row.alerting.fastBurn)} title={t('slo.burnHint')}>
                        1h {row.burn.h1 === null ? '—' : `${format.number(row.burn.h1, 1)}×`}
                      </Chip>
                      <Chip tone={burnTone(row.burn.h6, row.alerting.slowBurn)} title={t('slo.burnHint')}>
                        6h {row.burn.h6 === null ? '—' : `${format.number(row.burn.h6, 1)}×`}
                      </Chip>
                    </span>
                  </div>
                  {row.hoursLeft !== null && row.hoursLeft < row.windowDays * 24 ? <div className="xs" style={{ color: 'var(--warn)' }}>{t('slo.exhaustsIn', { hours: format.number(row.hoursLeft, 1) })}</div> : null}
                  {allowed('reliability.slos.manage') ? (
                    <div className="row wrap" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                        <Icon name="edit" size={13} />
                        {t('common.edit')}
                      </button>
                      <ActionButton small variant="ghost" action={() => setSloEnabledAction(project.id, row.id, !row.enabled)}>
                        {row.enabled ? t('common.disable') : t('common.enable')}
                      </ActionButton>
                      <ConfirmButton label={t('common.delete')} icon="trash" small variant="ghost" title={t('slo.deleteTitle', { name: row.name })} body={t('slo.deleteBody')} confirmLabel={t('common.delete')} onConfirm={() => deleteSloAction(project.id, row.id)} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Panel>
      {editing ? <SloEditor project={project} row={editing === 'new' ? null : editing} sources={sources} services={services} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
