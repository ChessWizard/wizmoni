'use client';

import { useRouter } from 'next/navigation';
import { useId, useMemo, useState, useTransition } from 'react';
import { nextRuns, parseCron } from '@/core/flows/cron';
import type { ResourceKind } from '@/core/resources/kinds';
import { isGroup } from '@/core/resources/kinds';
import type { Severity } from '@/core/rules/types';
import type { ScanArea, ScanDepth } from '@/core/security/checks';
import { SCAN_AREAS, SCAN_DEPTHS, SECURITY_CHECKS, withinDepth } from '@/core/security/checks';
import type { ScanNotify, ScanResource, ScanScope } from '@/core/security/scans';
import { DAILY_CRON, plannedChecks, readNotify, readReportSettings, readScope } from '@/core/security/scans';
import type { ScanReportSettings } from '@/core/security/report-settings';
import { ownCheckKey } from '@/core/security/results';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { OwnCheckOption } from '@/services/security/own-checks';
import type { ScanProfileRow } from '@/services/security/scans';
import type { ScanActionResult } from '../scan-actions';
import { saveProfileAction, startScanAction } from '../scan-actions';
import { ReportSettingsFields } from './report-parts';
import { AREA_ICON, OwaspTag, Outcome, useDynamic } from './scan-bits';

export interface ScanResourceOption extends ScanResource {
  name: string;
  memberKind: string | null;
}

export interface ChannelOption {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
}

export interface ScanOptions {
  resources: ScanResourceOption[];
  channels: ChannelOption[];
  own: OwnCheckOption[];
}

const PRESETS = { daily: DAILY_CRON, weekdays: '20 3 * * 1-5', weekly: '20 3 * * 1', monthly: '20 3 1 * *', sixHours: '20 */6 * * *' } as const;
type Preset = keyof typeof PRESETS | 'custom';
const LOOKBACK = [6, 24, 72, 168];

type Reach = 'project' | 'kinds' | 'resources';

function presetOf(cron: string): Preset {
  return (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((key) => PRESETS[key] === cron) ?? 'custom';
}

export function toggled<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
}

export function ChannelChoice({ channels, selected, onChange, idPrefix }: { channels: ChannelOption[]; selected: string[]; onChange: (ids: string[]) => void; idPrefix: string }) {
  const t = useTranslator();
  if (!channels.length) return <p className="small muted">{t('security.notify.noChannels')}</p>;
  return (
    <div className="check-list">
      {channels.map((channel) => (
        <label key={channel.id} className="check" htmlFor={`${idPrefix}-${channel.id}`}>
          <input id={`${idPrefix}-${channel.id}`} type="checkbox" checked={selected.includes(channel.id)} onChange={() => onChange(toggled(selected, channel.id))} />
          <span className="trunc">
            {channel.name}
            {channel.enabled ? null : <span className="faint"> · {t('common.disabled')}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

export function ScanDialog({
  projectId,
  mode,
  initial,
  options,
  only,
  onClose,
}: {
  projectId: string;
  mode: 'profile' | 'once';
  initial?: ScanProfileRow | null;
  options: ScanOptions;
  only?: string;
  onClose: () => void;
}) {
  const { resources, channels, own } = options;
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const locale = useLocale();
  const router = useRouter();
  const now = useNow();
  const zone = useTimeZone();
  const id = useId();
  const [name, setName] = useState(initial ? say(initial.name, undefined, initial.name) : mode === 'once' ? t('security.scan.onceName') : '');
  const [scope, setScope] = useState<ScanScope>(initial?.scope ?? readScope(only ? { resourceIds: [only] } : {}));
  const [notify, setNotify] = useState<ScanNotify>(initial?.notify ?? readNotify(mode === 'once' ? { off: true } : {}));
  const [report, setReport] = useState<ScanReportSettings>(initial?.report ?? { ...readReportSettings({}), language: locale });
  const [cron, setCron] = useState(initial?.cron ?? DAILY_CRON);
  const [timeZone, setTimeZone] = useState(initial?.timeZone ?? zone ?? 'UTC');
  const [custom, setCustom] = useState(presetOf(initial?.cron ?? DAILY_CRON) === 'custom');
  const [enabled] = useState(initial?.enabled ?? true);
  const [reach, setReach] = useState<Reach>(scope.resourceIds.length ? 'resources' : scope.kinds.length ? 'kinds' : 'project');
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();

  const single = useMemo(() => resources.filter((resource) => resource.enabled && !isGroup(resource.kind)), [resources]);
  const kinds = useMemo(() => {
    const counts = new Map<ResourceKind, number>();
    for (const resource of single) counts.set(resource.kind, (counts.get(resource.kind) ?? 0) + 1);
    return [...counts.entries()];
  }, [single]);
  const effective: ScanScope = { ...scope, kinds: reach === 'kinds' ? scope.kinds : [], resourceIds: reach === 'resources' ? scope.resourceIds : [] };
  const planned = plannedChecks(effective, resources, own);
  const spec = parseCron(cron);
  const upcoming = spec ? nextRuns(spec, timeZone, now, 3) : [];
  const incomplete = (reach === 'kinds' && !scope.kinds.length) || (reach === 'resources' && !scope.resourceIds.length);
  const shown = resources.filter((resource) => resource.enabled && (!search.trim() || resource.name.toLowerCase().includes(search.trim().toLowerCase())));
  const areaOn = (area: ScanArea) => !scope.areas.length || scope.areas.includes(area);
  const setAreas = (area: ScanArea) => {
    const current = scope.areas.length ? scope.areas : [...SCAN_AREAS];
    const next = toggled(current, area);
    if (!next.length) return;
    setScope({ ...scope, areas: next.length === SCAN_AREAS.length ? [] : SCAN_AREAS.filter((item) => next.includes(item)) });
  };

  const submit = () =>
    start(async () => {
      const outcome = mode === 'once' ? await startScanAction(projectId, { name, scope: effective, notify, report }) : await saveProfileAction(projectId, initial?.id ?? null, { name, enabled, cron, timeZone, scope: effective, notify, report });
      setResult(outcome);
      if ('ok' in outcome) {
        onClose();
        router.refresh();
      }
    });

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={mode === 'once' ? t('security.scan.new') : initial ? t('security.profile.edit') : t('security.profile.new')}
      footer={
        <>
          <span className="small muted grow sec-planned">{t('security.scan.planned', { checks: planned.checks, resources: planned.resources })}</span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || incomplete || !name.trim() || (mode === 'profile' && !spec)} onClick={submit}>
            <Icon name={mode === 'once' ? 'play' : 'check'} size={14} />
            {mode === 'once' ? t('security.scan.startNow') : t('common.save')}
          </button>
        </>
      }
    >
      <div className="form">
        <div className="field">
          <label htmlFor={`${id}-name`}>{t('security.profile.name')}</label>
          <input id={`${id}-name`} className="input" value={name} maxLength={80} disabled={initial?.builtIn} onChange={(event) => setName(event.target.value)} placeholder={t('security.profile.namePlaceholder')} />
        </div>

        <fieldset className="sec-block">
          <legend>{t('security.scan.depth')}</legend>
          <div className="sec-choices">
            {SCAN_DEPTHS.map((depth: ScanDepth) => (
              <button key={depth} type="button" className={cn('sec-choice', scope.depth === depth && 'is-on')} aria-pressed={scope.depth === depth} onClick={() => setScope({ ...scope, depth })}>
                <b>{t(`scan.depth.${depth}`)}</b>
                <span className="xs muted">{t(`scan.depthHint.${depth}`)}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="sec-block">
          <legend>{t('security.scan.reach')}</legend>
          <Segmented
            value={reach}
            onChange={setReach}
            options={[
              { value: 'project', label: t('security.scan.reach.project') },
              { value: 'kinds', label: t('security.scan.reach.kinds') },
              { value: 'resources', label: t('security.scan.reach.resources') },
            ]}
          />
          {reach === 'project' ? <span className="hint">{t('security.scan.reach.projectHint')}</span> : null}
          {reach === 'kinds' ? (
            <div className="check-list">
              {kinds.map(([kind, count]) => (
                <label key={kind} className="check">
                  <input type="checkbox" checked={scope.kinds.includes(kind)} onChange={() => setScope({ ...scope, kinds: toggled(scope.kinds, kind) })} />
                  <ResourceMark kind={kind} size={14} />
                  <span className="trunc">{t(`kind.${kind}`)}</span>
                  <span className="xs faint">{count}</span>
                </label>
              ))}
            </div>
          ) : null}
          {reach === 'resources' ? (
            <div className="stack" style={{ gap: 8 }}>
              {resources.length > 8 ? <input className="input" value={search} placeholder={t('security.scan.findResource')} aria-label={t('security.scan.findResource')} onChange={(event) => setSearch(event.target.value)} /> : null}
              <div className="check-list sec-scroll">
                {shown.map((resource) => (
                  <label key={resource.id} className="check">
                    <input type="checkbox" checked={scope.resourceIds.includes(resource.id)} onChange={() => setScope({ ...scope, resourceIds: toggled(scope.resourceIds, resource.id) })} />
                    <ResourceMark kind={resource.kind} memberKind={resource.memberKind} size={14} />
                    <span className="trunc">{resource.name}</span>
                  </label>
                ))}
              </div>
              <span className="hint">{t('security.scan.reach.resourcesHint')}</span>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="sec-block">
          <legend>{t('security.scan.areas')}</legend>
          <div className="check-list">
            {SCAN_AREAS.map((area) => (
              <div key={area} className="row" style={{ gap: 4 }}>
                <label className="check">
                  <input type="checkbox" checked={areaOn(area)} onChange={() => setAreas(area)} />
                  <Icon name={AREA_ICON[area]} size={14} />
                  <span>{t(`scan.area.${area}`)}</span>
                </label>
                <HelpTip icon="help" label={t(`scan.area.${area}`)}>
                  {t(`scan.areaHint.${area}`)}
                </HelpTip>
              </div>
            ))}
          </div>
          <details className="sec-details">
            <summary>
              {t('security.scan.single')}
              {scope.off.length ? <span className="chip">{t('security.scan.offCount', { count: scope.off.length })}</span> : null}
            </summary>
            <div className="sec-checks">
              {SCAN_AREAS.filter(areaOn).map((area) => {
                const checks = [
                  ...own.filter((check) => check.area === area).map((check) => ({ key: ownCheckKey(check.id), name: check.name, owasp: check.owasp, own: true })),
                  ...SECURITY_CHECKS.filter((check) => check.area === area && withinDepth(check, scope.depth)).map((check) => ({ key: check.key, name: say(`scan.check.${check.key}`), owasp: check.owasp, own: false })),
                ];
                if (!checks.length) return null;
                return (
                  <div key={area} className="stack" style={{ gap: 6 }}>
                    <b className="small">{t(`scan.area.${area}`)}</b>
                    {checks.map((check) => (
                      <label key={check.key} className="check">
                        <input type="checkbox" checked={!scope.off.includes(check.key)} onChange={() => setScope({ ...scope, off: toggled(scope.off, check.key) })} />
                        <span className="grow">{check.name}</span>
                        {check.own ? <Chip tone="accent">{t('security.own.mark')}</Chip> : null}
                        <OwaspTag risk={check.owasp} />
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          </details>
          {areaOn('attacks') && scope.depth !== 'quick' ? (
            <div className="field sec-narrow">
              <label htmlFor={`${id}-back`}>{t('security.scan.lookback')}</label>
              <SelectBox id={`${id}-back`} className="select" value={String(scope.lookbackHours)} onChange={(event) => setScope({ ...scope, lookbackHours: Number(event.target.value) })}>
                {[...new Set([...LOOKBACK, scope.lookbackHours])]
                  .sort((a, b) => a - b)
                  .map((hours) => (
                    <option key={hours} value={String(hours)}>
                      {hours >= 48 ? t('security.scan.lookbackDays', { count: Math.round(hours / 24) }) : t('security.scan.lookbackHours', { count: hours })}
                    </option>
                  ))}
              </SelectBox>
            </div>
          ) : null}
        </fieldset>

        {mode === 'profile' ? (
          <fieldset className="sec-block">
            <legend>{t('security.scan.schedule')}</legend>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`${id}-preset`}>{t('security.scan.when')}</label>
                <SelectBox
                  id={`${id}-preset`}
                  className="select"
                  value={custom ? 'custom' : presetOf(cron)}
                  onChange={(event) => {
                    const preset = event.target.value as Preset;
                    setCustom(preset === 'custom');
                    if (preset !== 'custom') setCron(PRESETS[preset]);
                  }}
                >
                  {([...Object.keys(PRESETS), 'custom'] as Preset[]).map((preset) => (
                    <option key={preset} value={preset}>
                      {t(`security.scan.preset.${preset}`)}
                    </option>
                  ))}
                </SelectBox>
              </div>
              <div className="field">
                <label htmlFor={`${id}-zone`}>{t('flow.trigger.timeZone')}</label>
                <input id={`${id}-zone`} className="input mono" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
              </div>
              {custom ? (
                <div className="field full">
                  <label htmlFor={`${id}-cron`}>{t('flow.trigger.cron')}</label>
                  <input id={`${id}-cron`} className="input mono" value={cron} onChange={(event) => setCron(event.target.value)} />
                  <span className="hint">{t('flow.trigger.cronHint')}</span>
                </div>
              ) : null}
            </div>
            {spec ? <span className="hint">{upcoming.length ? t('flow.trigger.nextRuns', { runs: upcoming.map((at) => format.dateTime(at)).join(' · ') }) : t('flow.trigger.never')}</span> : <span className="error-text small">{t('flow.trigger.cronInvalid')}</span>}
          </fieldset>
        ) : null}

        <fieldset className="sec-block">
          <legend>{t('security.scan.notify')}</legend>
          <label className="check">
            <input type="checkbox" checked={!notify.off} onChange={(event) => setNotify({ ...notify, off: !event.target.checked })} />
            <span>{t('security.scan.notifyOn')}</span>
          </label>
          {notify.off ? null : (
            <>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor={`${id}-severity`}>{t('security.scan.notifySeverity')}</label>
                  <SelectBox id={`${id}-severity`} className="select" value={notify.minSeverity} onChange={(event) => setNotify({ ...notify, minSeverity: event.target.value as Severity })}>
                    {(['CRIT', 'WARN', 'INFO'] as const).map((severity) => (
                      <option key={severity} value={severity}>
                        {severity === 'CRIT' ? t('security.scan.onlyCritical') : t('security.scan.andAbove', { severity: t(`severity.${severity}`) })}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <label className="check sec-bottom">
                  <input type="checkbox" checked={notify.onlyNew} onChange={(event) => setNotify({ ...notify, onlyNew: event.target.checked })} />
                  <span>{t('security.scan.onlyNew')}</span>
                </label>
              </div>
              <div className="field">
                <span className="label">{t('security.scan.channels')}</span>
                <ChannelChoice channels={channels} selected={notify.channelIds} onChange={(channelIds) => setNotify({ ...notify, channelIds })} idPrefix={`${id}-ch`} />
                <span className="hint">{t('security.scan.channelsHint')}</span>
              </div>
            </>
          )}
        </fieldset>
        <ReportSettingsFields value={report} messages={!notify.off} onChange={setReport} />
        {result && 'error' in result ? <Outcome result={result} /> : null}
      </div>
    </Modal>
  );
}
