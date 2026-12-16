'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { AssessmentItem } from '@/core/claude/assessment';
import type { EntryProfile } from '@/core/planning/volume';
import { dateAfterWeeks, factorForVolume, parseVolume, volumeAtFactor, weeksToVolume } from '@/core/planning/volume';
import type { Outcome, Projection, SystemModel, Unit } from '@/core/system/model';
import { entryCandidates, factorForRate, simulate } from '@/core/system/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { SelectBox } from '@/shared/ui/select-box';
import { ClaudeInterpret } from '@/features/system/components/system-view';
import { useDay } from '@/features/planning/components/shared';
import { ClaudeAssessment, ClaudeNote, useAssessmentItems } from './claude-assessment';
import { SourceTag } from './claude-parts';

const OUTCOME_TONE: Record<Outcome, 'ok' | 'warn' | 'crit' | 'info' | 'muted'> = { ok: 'ok', tight: 'warn', raise: 'crit', blocked: 'crit', check: 'info', unknown: 'muted' };
const PRESETS = [1.5, 2, 3, 5, 10];

function useValue() {
  const format = useFormat();
  return (unit: Unit, value: number | null) => {
    if (value === null) return '—';
    if (unit === 'bytes') return format.bytes(value);
    if (unit === 'rate') return format.rate(value);
    if (unit === 'ratio') return format.percent(value, 0);
    return format.number(value, value < 10 && !Number.isInteger(value) ? 1 : 0);
  };
}

function Action({ row }: { row: Projection }) {
  const t = useTranslator();
  const value = useValue();
  if (row.outcome === 'ok') return <span className="faint xs">{t('capacity.act.none')}</span>;
  if (row.outcome === 'unknown') return <span className="faint xs">{t('capacity.act.measure')}</span>;
  if (row.unitsRequired !== null) {
    if (row.outcome === 'check') return <span className="small">{t('capacity.act.verify', { to: row.unitsRequired })}</span>;
    if (row.outcome === 'blocked') return <span className="small">{t('capacity.act.raiseMax', { from: row.unitsMax ?? '—', to: row.unitsRequired })}</span>;
    return <span className="small">{t('capacity.act.instances', { from: row.unitsNow ?? '—', to: row.unitsRequired })}</span>;
  }
  const required = value(row.unit, row.required);
  if (row.raise === 'size') return <span className="small">{t('capacity.act.size', { value: required })}</span>;
  if (row.raise === 'config') return <span className="small">{t('capacity.act.config', { value: required })}</span>;
  return <span className="small">{t('capacity.act.blocked')}</span>;
}

function LoadBar({ load, target }: { load: number | null; target: number }) {
  if (load === null) return null;
  const width = Math.min(load, 1.25) / 1.25;
  const tone = load > 1 ? 'crit' : load >= target ? 'warn' : 'ok';
  return (
    <span className="load-bar" aria-hidden="true">
      <span className={`load-fill ${tone}`} style={{ width: `${Math.max(2, width * 100)}%` }} />
      <span className="load-target" style={{ left: `${(target / 1.25) * 100}%` }} />
      <span className="load-limit" style={{ left: `${(1 / 1.25) * 100}%` }} />
    </span>
  );
}

/**
 * What happens under more load. Every projection multiplies a measured figure, so nothing
 * is invented: a scenario is a factor on today's traffic, for the whole system or for what
 * one resource sends onwards, and each resource shows the level it needs at the target
 * utilisation and how to get there.
 */
function Timeline({ profile, currentRate, peak, target, firstFactor, now, claude }: { profile: EntryProfile; currentRate: number | null; peak: number; target: number | null; firstFactor: number | null; now: number; claude?: AssessmentItem }) {
  const t = useTranslator();
  const format = useFormat();
  const dayOf = useDay();
  const day = (at: number | null) => (at === null ? '—' : dayOf(at));
  const breakVolume = firstFactor !== null ? volumeAtFactor(currentRate, firstFactor, peak) : null;
  const toTarget = weeksToVolume(profile, target);
  const toBreak = weeksToVolume(profile, breakVolume);
  const weeks = (value: number | null) => (value === null ? t('whatif.never') : value === 0 ? t('whatif.already') : t('whatif.weeks', { weeks: format.number(value, value < 10 ? 1 : 0), date: day(dateAfterWeeks(now, value)) }));
  return (
    <Panel title={t('whatif.timeline')} icon="calendar">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('whatif.today')}</div>
          <div className="tile-value small">{format.compact(profile.dailyVolume)}</div>
          <div className="tile-sub">{t('whatif.todaySub', { days: format.number(profile.days, 1), peak: format.number(profile.peakFactor ?? 1, 2) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('whatif.growth')}</div>
          <div className="tile-value small">{profile.growthPct === null ? '—' : `${profile.growthPct >= 0 ? '+' : ''}${format.percent(profile.growthPct, 1)}`}</div>
          <div className="tile-sub">{profile.growthPerWeek === null ? t('whatif.growthUnknown') : t('whatif.growthSub', { value: format.compact(profile.growthPerWeek) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('whatif.toTarget')}</div>
          <div className="tile-value small">{target === null ? '—' : weeks(toTarget)}</div>
          <div className="tile-sub">{target === null ? t('whatif.toTargetNone') : t('whatif.toTargetSub', { volume: format.compact(target) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('whatif.toBreak')}</div>
          <div className="tile-value small">{breakVolume === null ? '—' : weeks(toBreak)}</div>
          <div className="tile-sub">{breakVolume === null ? t('whatif.toBreakNone') : t('whatif.toBreakSub', { volume: format.compact(breakVolume) })}</div>
        </div>
      </div>
      {claude ? (
        <div className="claude-detail">
          <ClaudeNote item={claude} />
          <div className="small muted analysis-text">{claude.detail}</div>
        </div>
      ) : null}
      <div className="xs faint" style={{ marginTop: 8 }}>
        {t('whatif.timelineHint')}
      </div>
    </Panel>
  );
}

export function CapacityView({ project, model, canOperate, profiles, now = model.at }: { project: { id: string; slug: string }; model: SystemModel; canOperate: boolean; profiles?: Record<string, EntryProfile>; now?: number }) {
  const t = useTranslator();
  const format = useFormat();
  const value = useValue();
  const entries = entryCandidates(model);
  const [scope, setScope] = useState<'all' | 'entry'>('all');
  const [entryId, setEntryId] = useState(entries[0]?.id ?? '');
  const [basis, setBasis] = useState<'factor' | 'rate' | 'daily'>('factor');
  const [factorText, setFactorText] = useState('2');
  const [rateText, setRateText] = useState('');
  const [volumeText, setVolumeText] = useState('50M');
  const [peakText, setPeakText] = useState('');
  const [target, setTarget] = useState(Math.round(model.targetUtilization * 100));
  const entry = model.nodes.find((node) => node.id === entryId) ?? null;
  const profile = entryId ? (profiles?.[entryId] ?? null) : null;
  const measuredPeak = profile?.peakFactor ?? null;
  const peak = Number(peakText) >= 1 ? Number(peakText) : (measuredPeak ?? 1.5);
  const volume = useMemo(() => parseVolume(volumeText), [volumeText]);
  const rateFactor = basis === 'rate' && scope === 'entry' && entryId ? factorForRate(model, entryId, Number(rateText)) : null;
  const currentRate = useMemo(() => model.nodes.find((node) => node.id === entryId)?.throughput.rate ?? null, [model, entryId]);
  const volumeFactor = basis === 'daily' && scope === 'entry' && volume !== null ? factorForVolume(volume, peak, currentRate) : null;
  const factor = scope === 'entry' && basis === 'rate' ? rateFactor : scope === 'entry' && basis === 'daily' ? volumeFactor : Number(factorText) > 0 ? Number(factorText) : null;
  const simulation = useMemo(
    () => (factor ? simulate(model, { factor, entryId: scope === 'entry' ? entryId : null, targetUtilization: target / 100 }) : null),
    [model, factor, scope, entryId, target],
  );
  const names = new Map(model.nodes.map((node) => [node.id, node]));
  const claude = useAssessmentItems(project.id, 'whatif');
  if (!model.nodes.some((node) => node.dimensions.length)) return <Empty title={t('capacity.empty')} body={t('capacity.emptyBody')} />;
  const refLabel = (ref: string) => {
    if (ref.startsWith('step:x')) return `${t('capacity.scenario')} ×${ref.slice(6)}`;
    if (ref.startsWith('entry:')) return ref.slice(6);
    return null;
  };
  const stepNote = factor && scope === 'all' ? claude.items.get(`step:x${factor}`) : undefined;

  const rows = simulation?.projections ?? [];
  const needs = rows.filter((row) => row.outcome === 'raise' || row.outcome === 'blocked');
  const tight = rows.filter((row) => row.outcome === 'tight' || row.outcome === 'check');
  const label = `${t('capacity.scenario')} ×${format.number(factor ?? 0, 2)} · ${scope === 'entry' && entry ? entry.name : t('capacity.scope.all')}`;

  return (
    <div className="stack-lg">
      <Panel title={t('capacity.scenario')} icon="layers">
        <div className="scenario-controls">
          <div className="field">
            <span className="label">{t('capacity.scope')}</span>
            <Segmented<'all' | 'entry'>
              value={scope}
              onChange={(next) => {
                setScope(next);
                if (next === 'all') setBasis('factor');
              }}
              options={[
                { value: 'all', label: t('capacity.scope.all') },
                { value: 'entry', label: t('capacity.scope.entry') },
              ]}
            />
            {scope === 'entry' ? (
              <SelectBox className="select" value={entryId} onChange={(event) => setEntryId(event.target.value)} aria-label={t('capacity.scope.entry')}>
                {entries.map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.name} · {format.rate(node.throughput.rate)}
                  </option>
                ))}
              </SelectBox>
            ) : null}
            <span className="hint">{scope === 'all' ? t('capacity.scope.allHint') : t('capacity.scope.entryHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('capacity.basis')}</span>
            {scope === 'entry' ? (
              <Segmented<'factor' | 'rate' | 'daily'>
                value={basis}
                onChange={setBasis}
                options={[
                  { value: 'factor', label: t('capacity.basis.factor') },
                  { value: 'rate', label: t('capacity.basis.rate') },
                  { value: 'daily', label: t('capacity.basis.daily') },
                ]}
              />
            ) : null}
            {scope === 'entry' && basis === 'daily' ? (
              <>
                <div className="row wrap" style={{ gap: 6 }}>
                  <input className="input" style={{ width: 140 }} value={volumeText} onChange={(event) => setVolumeText(event.target.value)} aria-label={t('capacity.basis.daily')} placeholder="50M" />
                  <span className="small muted">{t('whatif.perDay')}</span>
                  <input className="input input-sm" style={{ width: 80 }} type="number" min={1} step="any" value={peakText} placeholder={format.number(measuredPeak ?? 1.5, 2)} onChange={(event) => setPeakText(event.target.value)} aria-label={t('whatif.peak')} />
                  <span className="small muted">{t('whatif.peak')}</span>
                </div>
                <span className="hint">
                  {volume === null
                    ? t('whatif.volumeInvalid')
                    : t('whatif.volumeHint', {
                        volume: format.compact(volume),
                        peakRate: format.rate((volume / 86_400) * peak),
                        peak: format.number(peak, 2),
                        source: measuredPeak !== null && !(Number(peakText) >= 1) ? t('whatif.peakMeasured') : t('whatif.peakGiven'),
                        factor: volumeFactor ? format.number(volumeFactor, 2) : '—',
                      })}
                </span>
              </>
            ) : basis === 'factor' || scope === 'all' ? (
              <>
                <div className="row wrap" style={{ gap: 6 }}>
                  {PRESETS.map((preset) => (
                    <button key={preset} type="button" className={`btn btn-sm${Number(factorText) === preset ? ' btn-primary' : ''}`} onClick={() => setFactorText(String(preset))}>
                      ×{preset}
                    </button>
                  ))}
                  <input className="input input-sm" style={{ width: 90 }} type="number" min={0.1} max={1000} step="any" value={factorText} onChange={(event) => setFactorText(event.target.value)} aria-label={t('capacity.basis.factor')} />
                </div>
                <span className="hint">{t('capacity.factorHint')}</span>
              </>
            ) : (
              <>
                <input className="input" type="number" min={0} step="any" value={rateText} onChange={(event) => setRateText(event.target.value)} aria-label={t('capacity.basis.rate')} />
                <span className="hint">
                  {entry?.throughput.rate ? t('capacity.rateHint', { now: format.rate(entry.throughput.rate), factor: rateFactor ? format.number(rateFactor, 2) : '—' }) : t('capacity.rateUnknown')}
                </span>
              </>
            )}
          </div>
          <div className="field">
            <label className="label" htmlFor="target-util">
              {t('capacity.target', { value: target })}
            </label>
            <input id="target-util" type="range" min={50} max={95} step={5} value={target} onChange={(event) => setTarget(Number(event.target.value))} />
            <span className="hint">{t('capacity.targetHint')}</span>
          </div>
        </div>
      </Panel>

      {scope === 'entry' && profile && profile.dailyVolume !== null ? (
        <Timeline profile={profile} currentRate={currentRate} peak={peak} target={basis === 'daily' ? volume : factor && profile.dailyVolume ? profile.dailyVolume * factor : null} firstFactor={simulation?.firstLimit?.atFactor ?? null} now={now} claude={entry ? claude.items.get(`entry:${entry.name}`) : undefined} />
      ) : null}

      {simulation ? (
        <div className="grid cols-4">
          <div className="panel tile">
            <div className="tile-label">{t('capacity.tile.first')}</div>
            <div className="tile-value small">{simulation.firstLimit ? simulation.firstLimit.node : '—'}</div>
            <div className="tile-sub">{simulation.firstLimit ? t('capacity.tile.firstAt', { what: t(simulation.firstLimit.labelKey as MessageKey, simulation.firstLimit.params), factor: format.number(simulation.firstLimit.atFactor, 1) }) : t('capacity.tile.firstNone')}</div>
          </div>
          <div className="panel tile">
            <div className="tile-label">{t('capacity.tile.raise')}</div>
            <div className="tile-value">{needs.length}</div>
            <div className="tile-sub">{t('capacity.tile.raiseSub', { blocked: needs.filter((row) => row.outcome === 'blocked').length })}</div>
          </div>
          <div className="panel tile">
            <div className="tile-label">{t('capacity.tile.tight')}</div>
            <div className="tile-value">{tight.length}</div>
            <div className="tile-sub">{t('capacity.tile.tightSub', { target })}</div>
          </div>
          <div className="panel tile">
            <div className="tile-label">{t('capacity.tile.missing')}</div>
            <div className="tile-value">{simulation.missing.length}</div>
            <div className="tile-sub">{t('capacity.tile.missingSub')}</div>
          </div>
        </div>
      ) : (
        <Notice tone="warn">{t('capacity.noFactor')}</Notice>
      )}

      {stepNote ? (
        <div className="claude-detail panel">
          <ClaudeNote item={stepNote} />
          <div className="small muted analysis-text">{stepNote.detail}</div>
        </div>
      ) : null}

      <div className="source-legend">
        <span className="eyebrow">{t('source.legend')}</span>
        <SourceTag kind="measured" at={model.at} />
        <SourceTag kind="computed" at={model.at} />
        {claude.at ? <SourceTag kind="claude" at={claude.at} /> : null}
      </div>

      <div className="stack-lg">
        <Panel title={t('capacity.levels')} icon="resources">
          {!rows.length ? (
            <Empty title={t('capacity.none')} />
          ) : (
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('capacity.col.resource')}</th>
                    <th className="num">{t('capacity.col.now')}</th>
                    <th className="num">{t('capacity.col.projected')}</th>
                    <th className="num">{t('capacity.col.limit')}</th>
                    <th>{t('capacity.col.load')}</th>
                    <th>{t('capacity.col.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.nodeId}:${row.key}`} className={row.scaled ? undefined : 'is-dim'}>
                      <td>
                        <span className="row" style={{ gap: 6 }}>
                          <ResourceMark kind={row.kind} platform={names.get(row.nodeId)?.platform ?? null} size={13} />
                          <Link href={`/p/${project.slug}/resources/${row.nodeId}`}>{row.node}</Link>
                        </span>
                        <div className="xs muted">
                          {t(row.labelKey as MessageKey, row.params)}
                          {row.assumptionKey ? (
                            <span className="faint" title={t(row.assumptionKey as MessageKey)}>
                              {' '}
                              ⓘ
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="num">{row.unitsRequired !== null || row.unitsNow !== null ? `${value(row.unit, row.current)}${row.unitsNow !== null ? ` · ${row.unitsNow}×` : ''}` : value(row.unit, row.current)}</td>
                      <td className="num">{value(row.unit, row.projected)}</td>
                      <td className="num">{row.unitsMax !== null || row.unitsRequired !== null ? (row.unitsMax !== null ? `${row.unitsMax}×` : '—') : value(row.unit, row.limit)}</td>
                      <td style={{ minWidth: 120 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <Chip tone={OUTCOME_TONE[row.outcome]}>{t(`capacity.outcome.${row.outcome}` as MessageKey)}</Chip>
                        </div>
                        <LoadBar load={row.load} target={target / 100} />
                      </td>
                      <td>
                        <Action row={row} />
                        {row.rateSource === 'lower-bound' && row.outcome !== 'check' ? <div className="xs faint">{t('capacity.lowerBound')}</div> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {simulation?.missing.length ? (
            <div className="xs faint" style={{ marginTop: 8 }}>
              {t('capacity.missingList', { list: simulation.missing.map((item) => `${item.node} (${item.key})`).join(', ') })}
            </div>
          ) : null}
        </Panel>
        <div className="grid cols-2 align-start">
          <Panel title={t('capacity.how')} icon="info">
            <ul className="plan-steps">
              <li>{t('capacity.how.1')}</li>
              <li>{t('capacity.how.2')}</li>
              <li>{t('capacity.how.3')}</li>
              <li>{t('capacity.how.4')}</li>
            </ul>
          </Panel>
          <Panel title={t('system.claude')} icon="assistant">
            {simulation ? (
              <ClaudeInterpret
                projectId={project.id}
                ask={{ type: 'scenario', factor: simulation.scenario.factor, entryId: scope === 'entry' ? entryId : null, targetUtilization: target / 100 }}
                label={label}
                canOperate={canOperate}
              />
            ) : (
              <div className="muted small">{t('capacity.noFactor')}</div>
            )}
          </Panel>
        </div>
        <ClaudeAssessment projectId={project.id} slug={project.slug} analysis="whatif" refLabel={refLabel} computedAt={model.at} />
      </div>
    </div>
  );
}
