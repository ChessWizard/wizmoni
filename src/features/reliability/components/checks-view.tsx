'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { CheckResult } from '@/core/checks/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { GapLine } from '@/features/resources/components/collect-error';
import type { CheckRow } from '@/services/checks/manage';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { deleteCheckAction, runCheckNowAction, setCheckEnabledAction } from '../actions';
import { CheckEditor } from './check-editor';
import { ResultView } from './shared';

export function checkTone(row: Pick<CheckRow, 'enabled' | 'lastOk' | 'failures' | 'failAfter'>): 'ok' | 'warn' | 'crit' | 'muted' {
  if (!row.enabled || row.lastOk === null) return 'muted';
  if (row.lastOk) return 'ok';
  return row.failures >= row.failAfter ? 'crit' : 'warn';
}

export function CheckActions({ project, row, onEdit }: { project: { id: string }; row: CheckRow; onEdit?: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {allowed('reliability.checks.run') ? (
        <ActionButton
          small
          variant="ghost"
          icon="play"
          action={async () => {
            setError(null);
            const outcome = await runCheckNowAction(project.id, row.id);
            if ('error' in outcome) setError(outcome.error);
            else setResult(outcome.result);
          }}
        >
          {t('check.runNow')}
        </ActionButton>
      ) : null}
      {allowed('reliability.checks.manage') && onEdit ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onEdit}>
          <Icon name="edit" size={13} />
          {t('common.edit')}
        </button>
      ) : null}
      {allowed('reliability.checks.manage') ? (
        <>
          <ActionButton small variant="ghost" action={() => setCheckEnabledAction(project.id, row.id, !row.enabled)}>
            {row.enabled ? t('common.disable') : t('common.enable')}
          </ActionButton>
          <ConfirmButton label={t('common.delete')} icon="trash" small variant="ghost" title={t('check.deleteTitle', { name: row.name })} body={t('check.deleteBody')} confirmLabel={t('common.delete')} onConfirm={() => deleteCheckAction(project.id, row.id)} />
        </>
      ) : null}
      {error ? <span className="error-text xs">{t(error as MessageKey)}</span> : null}
      {result ? (
        <Modal open onClose={() => setResult(null)} title={t('check.resultTitle', { name: row.name })} size="lg">
          <ResultView result={result} />
        </Modal>
      ) : null}
    </div>
  );
}

export function ChecksView({ project, rows, resources }: { project: { id: string; slug: string }; rows: CheckRow[]; resources: { id: string; name: string }[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<CheckRow | 'new' | null>(null);
  return (
    <div className="stack">
      <Panel
        title={t('check.title')}
        icon="pulse"
        actions={
          allowed('reliability.checks.manage') ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
              <Icon name="plus" size={14} />
              {t('check.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('check.lede')}</p>
        {!rows.length ? (
          <Empty title={t('check.empty')} body={t('check.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('check.field.name')}</th>
                  <th>{t('check.lastRun')}</th>
                  <th>{t('check.latency')}</th>
                  <th>{t('check.uptime')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const tone = checkTone(row);
                  return (
                    <tr key={row.id} style={{ opacity: row.enabled ? 1 : 0.6 }}>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Chip tone={tone}>{!row.enabled ? t('common.disabled') : row.lastOk === null ? t('check.pending') : row.lastOk ? t('check.passing') : t('check.failing')}</Chip>
                          <Link href={`/p/${project.slug}/reliability/check/${row.id}`}>{row.name}</Link>
                        </div>
                        <div className="xs mono faint">
                          {t(`check.kind.${row.kind}` as MessageKey)} · {row.target}
                          {row.resourceName ? ` · ${row.resourceName}` : ''}
                        </div>
                        {row.lastError && row.lastOk === false ? <div className="xs error-text mono">{row.lastError}</div> : null}
                        {row.lastOk === null ? <GapLine error={row.lastError} /> : null}
                      </td>
                      <td className="small">
                        {row.lastRunAt ? format.ago(row.lastRunAt) : '—'}
                        <div className="xs faint">{row.intervalSec < 60 ? t('check.everySeconds', { n: row.intervalSec }) : t('check.everyMinutes', { n: row.intervalSec / 60 })}</div>
                      </td>
                      <td className="small num">{row.lastLatencyMs === null ? '—' : `${format.number(row.lastLatencyMs, 0)} ms`}</td>
                      <td className="small num">{row.uptime24h === null ? '—' : format.percent(row.uptime24h, 2)}</td>
                      <td>
                        <CheckActions project={project} row={row} onEdit={() => setEditing(row)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing ? <CheckEditor project={project} row={editing === 'new' ? null : editing} resources={resources} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
