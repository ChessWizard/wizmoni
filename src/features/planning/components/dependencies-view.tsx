'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Coverage, DependencyImpact, DependencyRow, FailureBehaviour } from '@/core/planning/dependencies';
import { FAILURE_BEHAVIOURS } from '@/core/planning/dependencies';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { ActionButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { SelectBox } from '@/shared/ui/select-box';
import { saveResilienceAction } from '../actions';
import { VerdictChip } from './shared';

const BEHAVIOUR_TONE: Record<FailureBehaviour, 'crit' | 'warn' | 'ok' | 'info' | 'muted'> = { unknown: 'muted', fails: 'crit', degrades: 'warn', queues: 'info', unaffected: 'ok' };

function BehaviourEditor({ project, item }: { project: { id: string }; item: DependencyImpact }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [behaviour, setBehaviour] = useState<FailureBehaviour>(item.behaviour ?? 'unknown');
  const [note, setNote] = useState(item.note);
  const [error, setError] = useState<string | null>(null);
  if (!item.relationId) return <span className="xs faint">{t('deps.indirect')}</span>;
  if (!allowed('planning.dependencies.manage'))
    return (
      <span>
        <Chip tone={BEHAVIOUR_TONE[item.behaviour ?? 'unknown']}>{t(`deps.behaviour.${item.behaviour ?? 'unknown'}` as MessageKey)}</Chip>
        {item.note ? <div className="xs muted">{item.note}</div> : null}
      </span>
    );
  const dirty = behaviour !== (item.behaviour ?? 'unknown') || note.trim() !== item.note;
  const relationId = item.relationId;
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <SelectBox className="select" style={{ width: 170 }} value={behaviour} onChange={(event) => setBehaviour(event.target.value as FailureBehaviour)} aria-label={t('deps.behaviour')}>
        {FAILURE_BEHAVIOURS.map((value) => (
          <option key={value} value={value}>
            {t(`deps.behaviour.${value}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
      <input className="input input-sm" style={{ width: 220 }} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder={t('deps.notePlaceholder')} aria-label={t('deps.note')} />
      <ActionButton
        small
        variant={dirty ? 'primary' : 'ghost'}
        disabled={!dirty}
        action={async () => {
          const result = await saveResilienceAction(project.id, relationId, { behaviour, note });
          setError('error' in result ? result.error : null);
        }}
      >
        {t('common.save')}
      </ActionButton>
      {error ? <span className="xs" style={{ color: 'var(--crit)' }}>{t(error as MessageKey)}</span> : null}
    </div>
  );
}

function Detail({ project, row, names, chaosEnabled }: { project: { id: string; slug: string }; row: DependencyRow; names: Map<string, string>; chaosEnabled: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  return (
    <Panel
      title={t('deps.ifDown', { name: row.name })}
      icon="alert"
      actions={
        allowed('tests.chaos.manage') ? (
          <Link className="btn btn-sm" href={`/p/${project.slug}/tests?tab=chaos&target=${encodeURIComponent(row.nodeId)}`}>
            {t('deps.planExperiment')}
          </Link>
        ) : null
      }
    >
      <div className="stack">
        <div className="row wrap" style={{ gap: 8 }}>
          {row.spof === 'CRIT' || row.spof === 'WARN' ? <Chip tone={row.spof === 'CRIT' ? 'crit' : 'warn'}>{t('deps.spof')}</Chip> : null}
          <span className="small muted">{t(row.redundancy.noteKey as MessageKey, row.redundancy.params)}</span>
        </div>
        {row.lastRun ? (
          <div className="row" style={{ gap: 8 }}>
            <span className="small">{t('deps.lastRun', { at: format.dateTime(row.lastRun.at) })}</span>
            <Link href={`/p/${project.slug}/tests/chaos/${row.lastRun.id}`}>
              <VerdictChip verdict={row.lastRun.verdict} />
            </Link>
          </div>
        ) : (
          <Notice tone="info">{chaosEnabled ? t('deps.untested') : t('deps.untestedDisabled')}</Notice>
        )}
        {!row.impacted.length ? (
          <div className="small muted">{t('deps.noImpact')}</div>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('deps.col.resource')}</th>
                  <th>{t('deps.col.impact')}</th>
                  <th className="num">{t('deps.col.rate')}</th>
                  <th>{t('deps.col.behaviour')}</th>
                </tr>
              </thead>
              <tbody>
                {row.impacted.map((item) => (
                  <tr key={item.nodeId}>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <ResourceMark kind={item.kind} size={13} />
                        <Link href={`/p/${project.slug}/resources/${item.nodeId}`}>{item.name}</Link>
                      </span>
                      {item.depth > 1 ? <div className="xs faint">{t('deps.via', { path: item.via.map((id) => names.get(id) ?? id).join(' → ') })}</div> : null}
                    </td>
                    <td className="small">{t(`system.impact.${item.impact}` as MessageKey)}</td>
                    <td className="num">{item.rate === null ? '—' : format.rate(item.rate)}</td>
                    <td>
                      <BehaviourEditor key={`${item.relationId}:${item.behaviour}:${item.note}`} project={project} item={item} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="xs faint">{t('deps.behaviourHint')}</div>
      </div>
    </Panel>
  );
}

export function DependenciesView({ project, rows, coverage, chaosEnabled }: { project: { id: string; slug: string }; rows: DependencyRow[]; coverage: Coverage; chaosEnabled: boolean }) {
  const t = useTranslator();
  const names = new Map(rows.map((row) => [row.nodeId, row.name]));
  const [selected, setSelected] = useState<string | null>(rows[0]?.nodeId ?? null);
  const row = rows.find((item) => item.nodeId === selected) ?? rows[0] ?? null;
  if (!rows.length)
    return (
      <Panel>
        <Empty title={t('deps.empty')} body={t('deps.emptyBody')} />
      </Panel>
    );
  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('deps.tile.declared')}</div>
          <div className="tile-value">
            {coverage.declared}/{coverage.relations}
          </div>
          <div className="tile-sub">{t('deps.tile.declaredSub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('deps.tile.hard')}</div>
          <div className="tile-value">{coverage.hard}</div>
          <div className="tile-sub">{t('deps.tile.hardSub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('deps.tile.verified')}</div>
          <div className="tile-value">
            {coverage.verified}/{coverage.targets}
          </div>
          <div className="tile-sub">{t('deps.tile.verifiedSub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('deps.tile.spof')}</div>
          <div className="tile-value">{coverage.spofs}</div>
          <div className="tile-sub">{t('deps.tile.spofSub')}</div>
        </div>
      </div>
      <Panel title={t('deps.title')} icon="topology">
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('deps.col.ifDown')}</th>
                <th className="num">{t('deps.col.impacted')}</th>
                <th className="num">{t('deps.col.hard')}</th>
                <th className="num">{t('deps.col.declared')}</th>
                <th>{t('deps.col.tested')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.nodeId} className={item.nodeId === row?.nodeId ? 'selected' : undefined} onClick={() => setSelected(item.nodeId)} style={{ cursor: 'pointer' }}>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <ResourceMark kind={item.kind} platform={item.platform} variant={item.variant} size={13} />
                      <b>{item.name}</b>
                      {item.spof === 'CRIT' || item.spof === 'WARN' ? <Chip tone={item.spof === 'CRIT' ? 'crit' : 'warn'}>{t('deps.spof')}</Chip> : null}
                    </span>
                  </td>
                  <td className="num">{item.impacted.length}</td>
                  <td className="num">{item.hard ? <span style={{ color: 'var(--crit)' }}>{item.hard}</span> : 0}</td>
                  <td className="num">{item.direct ? `${item.declared}/${item.direct}` : '—'}</td>
                  <td>{item.lastRun ? <VerdictChip verdict={item.lastRun.verdict} /> : <span className="xs faint">{t('deps.notTested')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="xs faint" style={{ marginTop: 8 }}>
          {t('deps.riskHint')}
        </div>
      </Panel>
      {row ? <Detail project={project} row={row} names={names} chaosEnabled={chaosEnabled} /> : null}
    </div>
  );
}
