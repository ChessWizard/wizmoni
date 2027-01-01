'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CodeHost } from '@/core/delivery/model';
import { nextRuns, parseCron } from '@/core/flows/cron';
import type { FlowAction, FlowCondition, FlowTrigger, Operator } from '@/core/flows/types';
import { OPERATORS, ROLLBACK_FROM_TRIGGER, isSloCondition } from '@/core/flows/types';
import type { AttackStage } from '@/core/security/attacks';
import { ATTACK_GROUPS, ATTACK_STAGES } from '@/core/security/attacks';
import { BLOCK_HOURS_MAX } from '@/core/security/blocks';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { saveFlowAction } from '../actions';
import { PipelineActionFields } from './pipeline-action';

export interface FlowEditorOptions {
  resources: { id: string; name: string; kind: string; keys: string[] }[];
  workers: { id: string; name: string; kind: 'worker' | 'api' | 'webapp'; scale: boolean; resize: boolean; relations: { id: string; label: string }[] }[];
  policies: { id: string; name: string }[];
  ruleKeys: string[];
  repositories: { id: string; fullName: string; provider: CodeHost }[];
  links: { id: string; label: string }[];
  slos: { id: string; name: string; threshold: { sourceId: string; key: string; op: 'below' | 'above'; value: number } | null }[];
  scans: { id: string; name: string }[];
  watched: { id: string; name: string }[];
  watching: boolean;
  blocking: { hours: number; places: { id: string; title: string; byDefault: boolean }[] };
}

export interface FlowEditorValue {
  id: string | null;
  name: string;
  trigger: FlowTrigger;
  condition: FlowCondition | null;
  action: FlowAction;
  cooldownSec: number;
  dryRun: boolean;
  enabled: boolean;
}

type ActionType = FlowAction['type'];

/** The services an action can be about: their platform has to let their number or their size be set. */
function servicesFor(type: ActionType, options: FlowEditorOptions): FlowEditorOptions['workers'] {
  return options.workers.filter((item) => (type === 'resize' ? item.resize : item.scale && (type !== 'scale_auto' || item.kind === 'worker')));
}

function defaultAction(type: ActionType, options: FlowEditorOptions): FlowAction {
  const [worker] = servicesFor(type, options);
  const consumers = servicesFor('scale_auto', options);
  const consumer = consumers.find((item) => item.relations.length) ?? consumers[0];
  switch (type) {
    case 'scale_fixed':
      return { type, workerId: worker?.id ?? '', instances: 1 };
    case 'scale_auto':
      return { type, workerId: consumer?.id ?? '', relationId: consumer?.relations[0]?.id ?? '', targetUtilization: 0.7, min: 1, max: 10, maxStep: 2, drainSec: 300, scaleDownAfterSec: 600 };
    case 'notify':
      return { type, severity: 'WARN', message: '' };
    case 'webhook':
      return { type, url: 'https://' };
    case 'backup':
      return { type, policyId: options.policies[0]?.id ?? '' };
    case 'resize':
      return { type, workerId: worker?.id ?? '', cpu: '1', memory: '1Gi' };
    case 'pipeline':
      return { type, repositoryId: options.repositories[0]?.id ?? '', workflow: '', ref: null, inputs: {} };
    case 'rollback':
      return { type, linkId: options.links[0]?.id ?? '' };
    case 'block':
      return { type, hours: null, minRequests: 20, most: 10 };
    case 'scan':
      return { type, profileId: '' };
    case 'slo_limit': {
      const slo = options.slos.find((item) => item.threshold);
      return { type, sloId: slo?.id ?? '', sourceId: slo?.threshold?.sourceId ?? options.resources[0]?.id ?? '', key: '', windowSec: 900, factor: 60, min: 10, max: 120, minChangePct: 20, fallback: slo?.threshold?.value ?? null };
    }
  }
}

type TriggerType = FlowTrigger['type'];

function defaultTrigger(type: TriggerType): FlowTrigger {
  switch (type) {
    case 'interval':
      return { type, everySec: 60 };
    case 'schedule':
      return { type, cron: '0 9 * * 1-5', timeZone: 'Europe/Istanbul' };
    case 'finding':
      return { type, ruleKeys: [], minSeverity: 'WARN' };
    case 'regression':
    case 'deploy':
      return { type, resourceIds: [] };
    case 'attack':
      return { type, groups: [], minSeverity: 'WARN', minStage: 'attempt', resourceIds: [] };
    case 'scan':
      return { type, profileIds: [], minSeverity: 'CRIT' };
    case 'external':
      return { type };
  }
}

const TIME_ZONES = ['UTC', 'Europe/Istanbul', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore'];

/** The next times a cron expression fires, so a schedule is checked before it is saved. */
function SchedulePreview({ cron, timeZone }: { cron: string; timeZone: string }) {
  const t = useTranslator();
  const now = useNow();
  const format = useFormat();
  const spec = parseCron(cron);
  if (!spec) return <span className="error-text small">{t('flow.trigger.cronInvalid')}</span>;
  const runs = nextRuns(spec, timeZone, now, 3);
  return <span className="hint">{runs.length ? t('flow.trigger.nextRuns', { runs: runs.map((at) => format.dateTime(at)).join(' · ') }) : t('flow.trigger.never')}</span>;
}

const PICKS_SEARCHED = 10;

function CheckPicks({ id, items, selected, onPick }: { id: string; items: readonly { id: string; name: string }[]; selected: readonly string[]; onPick: (ids: string[]) => void }) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shown = wanted ? items.filter((item) => item.name.toLowerCase().includes(wanted) || item.id.toLowerCase().includes(wanted)) : items;
  return (
    <div id={id} className="flow-picks" role="group" aria-labelledby={`${id}-label`}>
      {items.length > PICKS_SEARCHED ? <input className="input" type="search" value={query} placeholder={t('flow.picks.search')} aria-label={t('flow.picks.search')} onChange={(event) => setQuery(event.target.value)} /> : null}
      <div className="check-list sec-scroll">
        {shown.map((item) => (
          <label key={item.id} className="check">
            <input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => onPick(event.target.checked ? [...selected, item.id] : selected.filter((one) => one !== item.id))} />
            <span className="trunc" title={item.name}>
              {item.name}
            </span>
          </label>
        ))}
        {shown.length ? null : <span className="hint">{t(items.length ? 'flow.picks.noMatch' : 'flow.picks.none')}</span>}
      </div>
      {selected.length ? (
        <span className="row">
          <span className="hint">{t('flow.picks.count', { count: selected.length })}</span>
          <button type="button" className="link-btn small" onClick={() => onPick([])}>
            {t('flow.picks.clear')}
          </button>
        </span>
      ) : null}
    </div>
  );
}

function BlockWhere({ places, value, onChange }: { places: FlowEditorOptions['blocking']['places']; value: string[] | undefined; onChange: (value: string[] | undefined) => void }) {
  const t = useTranslator();
  const usual = places.filter((place) => place.byDefault);
  if (!places.length) return <Notice tone="warn">{t('flow.block.notReady')}</Notice>;
  return (
    <fieldset className="sec-block">
      <legend>{t('flow.block.where')}</legend>
      <Segmented
        value={value ? 'chosen' : 'always'}
        onChange={(mode) => onChange(mode === 'always' ? undefined : (usual.length ? usual : places).map((place) => place.id))}
        options={[
          { value: 'always', label: t('flow.block.always') },
          { value: 'chosen', label: t('flow.block.chosen') },
        ]}
      />
      {value ? (
        <div className="check-list">
          {places.map((place) => (
            <label key={place.id} className="check">
              <input type="checkbox" checked={value.includes(place.id)} onChange={() => onChange(value.includes(place.id) ? value.filter((id) => id !== place.id) : [...value, place.id])} />
              <span className="trunc">{place.title}</span>
            </label>
          ))}
        </div>
      ) : usual.length ? (
        <span className="small muted">{usual.map((place) => place.title).join(', ')}</span>
      ) : null}
      {value ? value.length ? null : <Notice tone="warn">{t('flow.block.pickOne')}</Notice> : usual.length ? null : <Notice tone="warn">{t('flow.block.noneAlways')}</Notice>}
    </fieldset>
  );
}

export function FlowEditor({ projectId, slug, options, initial }: { projectId: string; slug: string; options: FlowEditorOptions; initial?: FlowEditorValue }) {
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? '');
  const [trigger, setTrigger] = useState<FlowTrigger>(initial?.trigger ?? { type: 'interval', everySec: 60 });
  const [condition, setCondition] = useState<FlowCondition | null>(initial?.condition ?? null);
  const [action, setAction] = useState<FlowAction>(initial?.action ?? defaultAction('scale_auto', options));
  const [cooldownSec, setCooldownSec] = useState(initial?.cooldownSec ?? 300);
  const [dryRun, setDryRun] = useState(initial?.dryRun ?? true);
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const conditionKeys = options.resources.find((resource) => condition && !isSloCondition(condition) && resource.id === condition.resourceId)?.keys ?? [];
  const limitSlos = options.slos.filter((slo) => slo.threshold);
  const limitSlo = action.type === 'slo_limit' ? options.slos.find((slo) => slo.id === action.sloId) : undefined;
  const limitKeys = action.type === 'slo_limit' ? (options.resources.find((resource) => resource.id === action.sourceId)?.keys ?? []) : [];
  const resourcePicker = (id: string, selected: string[], onPick: (ids: string[]) => void) => <CheckPicks id={id} items={options.resources} selected={selected} onPick={onPick} />;
  const worker = 'workerId' in action ? options.workers.find((item) => item.id === action.workerId) : undefined;
  const fitting = servicesFor(action.type, options);
  const misfit = worker && !fitting.includes(worker);
  const offered = misfit ? [worker, ...fitting] : fitting;
  const unable: MessageKey | null = misfit ? (action.type === 'resize' ? 'flow.action.unable.resize' : 'flow.action.unable.scale') : fitting.length ? null : 'flow.action.unable.none';

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          setError(null);
          const result = await saveFlowAction(projectId, initial?.id ?? null, { name, trigger, condition, action, cooldownSec, dryRun, enabled });
          if ('error' in result) setError(result.error);
          else router.push(`/p/${slug}/flows`);
        });
      }}
    >
      <Panel>
        <div className="field">
          <label htmlFor="flow-name">{t('flow.field.name')}</label>
          <input id="flow-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required placeholder={t('flow.field.namePlaceholder')} />
        </div>
      </Panel>

      <Panel title={`1 · ${t('flow.trigger')}`} icon="clock" bodyClassName="stack">
        <Segmented
          value={trigger.type}
          onChange={(type) => setTrigger(defaultTrigger(type))}
          options={[
            { value: 'interval', label: t('flow.trigger.interval') },
            { value: 'schedule', label: t('flow.trigger.schedule') },
            { value: 'finding', label: t('flow.trigger.finding') },
            { value: 'attack', label: t('flow.trigger.attack') },
            { value: 'scan', label: t('flow.trigger.scan') },
            { value: 'regression', label: t('flow.trigger.regression') },
            { value: 'deploy', label: t('flow.trigger.deploy') },
            { value: 'external', label: t('flow.trigger.external') },
          ]}
        />
        {trigger.type === 'interval' ? (
          <div className="field" style={{ maxWidth: 260 }}>
            <label htmlFor="flow-every">{t('flow.trigger.everySec')}</label>
            <input id="flow-every" className="input" type="number" min={15} value={trigger.everySec} onChange={(event) => setTrigger({ type: 'interval', everySec: Number(event.target.value) })} />
          </div>
        ) : null}
        {trigger.type === 'finding' ? (
          <div className="form-grid">
            <div className="field">
              <label id="flow-rules-label">{t('flow.trigger.rules')}</label>
              <CheckPicks
                id="flow-rules"
                items={options.ruleKeys.map((key) => ({ id: key, name: translateDynamic(locale, `rule.${key}.title`, undefined, key) }))}
                selected={trigger.ruleKeys}
                onPick={(ruleKeys) => setTrigger({ ...trigger, ruleKeys })}
              />
              <span className="hint">{t('flow.trigger.rulesHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="flow-minsev">{t('flow.trigger.minSeverity')}</label>
              <SelectBox id="flow-minsev" className="select" value={trigger.minSeverity} onChange={(event) => setTrigger({ ...trigger, minSeverity: event.target.value as 'INFO' | 'WARN' | 'CRIT' })}>
                <option value="INFO">{t('severity.INFO')}</option>
                <option value="WARN">{t('severity.WARN')}</option>
                <option value="CRIT">{t('severity.CRIT')}</option>
              </SelectBox>
            </div>
          </div>
        ) : null}
        {trigger.type === 'attack' ? (
          <div className="form-grid">
            <div className="field full">
              <span className="label">{t('flow.trigger.attackGroups')}</span>
              <div className="row wrap">
                {ATTACK_GROUPS.map((group) => (
                  <label key={group} className="check">
                    <input
                      type="checkbox"
                      checked={trigger.groups.includes(group)}
                      onChange={(event) => setTrigger({ ...trigger, groups: event.target.checked ? [...trigger.groups, group] : trigger.groups.filter((item) => item !== group) })}
                    />
                    {t(`attack.group.${group}`)}
                  </label>
                ))}
              </div>
              <span className="hint">{t('flow.trigger.attackGroupsHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="flow-attack-sev">{t('flow.trigger.minSeverity')}</label>
              <SelectBox id="flow-attack-sev" className="select" value={trigger.minSeverity} onChange={(event) => setTrigger({ ...trigger, minSeverity: event.target.value as 'INFO' | 'WARN' | 'CRIT' })}>
                <option value="WARN">{t('severity.WARN')}</option>
                <option value="CRIT">{t('severity.CRIT')}</option>
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="flow-attack-stage">{t('flow.trigger.attackStage')}</label>
              <SelectBox id="flow-attack-stage" className="select" value={trigger.minStage} onChange={(event) => setTrigger({ ...trigger, minStage: event.target.value as AttackStage })}>
                {ATTACK_STAGES.map((stage) => (
                  <option key={stage} value={stage}>
                    {t(`flow.trigger.stage.${stage}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field full">
              <label id="flow-attack-resources-label">{t('flow.trigger.deployResources')}</label>
              <CheckPicks id="flow-attack-resources" items={options.watched} selected={trigger.resourceIds} onPick={(resourceIds) => setTrigger({ ...trigger, resourceIds })} />
              <span className="hint">{options.watching ? t('flow.trigger.attackHint') : t('flow.trigger.attackOff')}</span>
            </div>
          </div>
        ) : null}
        {trigger.type === 'scan' ? (
          <div className="form-grid">
            <div className="field">
              <label id="flow-scan-plans-label">{t('flow.trigger.scanPlans')}</label>
              <CheckPicks id="flow-scan-plans" items={options.scans} selected={trigger.profileIds} onPick={(profileIds) => setTrigger({ ...trigger, profileIds })} />
              <span className="hint">{t('flow.trigger.scanPlansHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="flow-scan-sev">{t('flow.trigger.scanSeverity')}</label>
              <SelectBox id="flow-scan-sev" className="select" value={trigger.minSeverity} onChange={(event) => setTrigger({ ...trigger, minSeverity: event.target.value as 'INFO' | 'WARN' | 'CRIT' })}>
                <option value="WARN">{t('severity.WARN')}</option>
                <option value="CRIT">{t('severity.CRIT')}</option>
              </SelectBox>
              <span className="hint">{t('flow.trigger.scanHint')}</span>
            </div>
          </div>
        ) : null}
        {trigger.type === 'schedule' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="flow-cron">{t('flow.trigger.cron')}</label>
              <input id="flow-cron" className="input mono" value={trigger.cron} onChange={(event) => setTrigger({ ...trigger, cron: event.target.value })} placeholder="0 9 * * 1-5" />
              <span className="hint">{t('flow.trigger.cronHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="flow-tz">{t('flow.trigger.timeZone')}</label>
              <input id="flow-tz" className="input mono" list="flow-tzs" value={trigger.timeZone} onChange={(event) => setTrigger({ ...trigger, timeZone: event.target.value })} />
              <datalist id="flow-tzs">
                {TIME_ZONES.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </div>
            <div className="field full">
              <SchedulePreview cron={trigger.cron} timeZone={trigger.timeZone} />
            </div>
          </div>
        ) : null}
        {trigger.type === 'regression' ? (
          <div className="field">
            <label id="flow-regression-label">{t('flow.trigger.regressionResources')}</label>
            {resourcePicker('flow-regression', trigger.resourceIds, (resourceIds) => setTrigger({ type: 'regression', resourceIds }))}
            <span className="hint">{t('flow.trigger.regressionHint')}</span>
          </div>
        ) : null}
        {trigger.type === 'deploy' ? (
          <div className="field">
            <label id="flow-deploy-label">{t('flow.trigger.deployResources')}</label>
            {resourcePicker('flow-deploy', trigger.resourceIds, (resourceIds) => setTrigger({ type: 'deploy', resourceIds }))}
            <span className="hint">{t('flow.trigger.deployHint')}</span>
          </div>
        ) : null}
        {trigger.type === 'external' ? <span className="hint">{t('flow.trigger.externalHint')}</span> : null}
      </Panel>

      <Panel
        title={`2 · ${t('flow.condition')}`}
        icon="filter"
        bodyClassName="stack"
        actions={
          <label className="check">
            <input
              type="checkbox"
              checked={condition !== null}
              onChange={(event) =>
                setCondition(event.target.checked ? { resourceId: options.resources[0]?.id ?? '', metric: '', op: '>', value: 0, forSec: 60 } : null)
              }
            />
            {t('flow.condition.use')}
          </label>
        }
      >
        {condition ? (
          <div className="stack">
            <Segmented
              value={isSloCondition(condition) ? 'slo' : 'metric'}
              onChange={(kind) =>
                setCondition(kind === 'slo' ? { kind: 'slo', sloId: options.slos[0]?.id ?? '', minRemainingPct: 50 } : { resourceId: options.resources[0]?.id ?? '', metric: '', op: '>', value: 0, forSec: 60 })
              }
              options={[
                { value: 'metric', label: t('flow.condition.kind.metric') },
                { value: 'slo', label: t('flow.condition.kind.slo') },
              ]}
            />
            {isSloCondition(condition) ? (
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="cond-slo">{t('flow.condition.slo')}</label>
                  <SelectBox id="cond-slo" className="select" value={condition.sloId} onChange={(event) => setCondition({ ...condition, sloId: event.target.value })}>
                    {options.slos.map((slo) => (
                      <option key={slo.id} value={slo.id}>
                        {slo.name}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="cond-budget">{t('flow.condition.minRemainingPct')}</label>
                  <input id="cond-budget" className="input" type="number" min={-1000} max={100} value={condition.minRemainingPct} onChange={(event) => setCondition({ ...condition, minRemainingPct: Number(event.target.value) })} />
                </div>
                <span className="hint full">{options.slos.length ? t('flow.condition.sloHint') : t('flow.sloLimit.noSlos')}</span>
              </div>
            ) : (
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="cond-resource">{t('flow.condition.resource')}</label>
                  <SelectBox id="cond-resource" className="select" value={condition.resourceId} onChange={(event) => setCondition({ ...condition, resourceId: event.target.value, metric: '' })}>
                    {options.resources.map((resource) => (
                      <option key={resource.id} value={resource.id}>
                        {resource.name}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="cond-metric">{t('flow.condition.metric')}</label>
                  <input id="cond-metric" className="input mono" list="cond-keys" value={condition.metric} onChange={(event) => setCondition({ ...condition, metric: event.target.value })} required />
                  <datalist id="cond-keys">
                    {conditionKeys.map((key) => (
                      <option key={key} value={key} />
                    ))}
                  </datalist>
                </div>
                <div className="field">
                  <label htmlFor="cond-op">{t('flow.condition.op')}</label>
                  <div className="row">
                    <SelectBox id="cond-op" className="select" style={{ maxWidth: 90 }} value={condition.op} onChange={(event) => setCondition({ ...condition, op: event.target.value as Operator })}>
                      {OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </SelectBox>
                    <input className="input" type="number" step="any" value={condition.value} onChange={(event) => setCondition({ ...condition, value: Number(event.target.value) })} />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="cond-for">{t('flow.condition.forSec')}</label>
                  <input id="cond-for" className="input" type="number" min={0} value={condition.forSec} onChange={(event) => setCondition({ ...condition, forSec: Number(event.target.value) })} />
                </div>
              </div>
            )}
          </div>
        ) : (
          <span className="hint">{t('flow.condition.none')}</span>
        )}
      </Panel>

      <Panel title={`3 · ${t('flow.action')}`} icon="zap" bodyClassName="stack">
        <SelectBox className="select" style={{ maxWidth: 360 }} value={action.type} onChange={(event) => setAction(defaultAction(event.target.value as ActionType, options))}>
          <option value="scale_auto">{t('flow.action.scale_auto')}</option>
          <option value="scale_fixed">{t('flow.action.scale_fixed')}</option>
          <option value="notify">{t('flow.action.notify')}</option>
          <option value="webhook">{t('flow.action.webhook')}</option>
          <option value="backup">{t('flow.action.backup')}</option>
          <option value="resize">{t('flow.action.resize')}</option>
          <option value="pipeline">{t('flow.action.pipeline')}</option>
          <option value="rollback">{t('flow.action.rollback')}</option>
          <option value="block">{t('flow.action.block')}</option>
          <option value="scan">{t('flow.action.scan')}</option>
          <option value="slo_limit">{t('flow.action.slo_limit')}</option>
        </SelectBox>
        <span className="hint">{t(`flow.actionHint.${action.type}` as MessageKey)}</span>
        {action.type === 'resize' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="act-rworker">{t('flow.action.service')}</label>
              <SelectBox id="act-rworker" className="select" value={action.workerId} onChange={(event) => setAction({ ...action, workerId: event.target.value })}>
                {offered.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {t(`kind.${item.kind}`)}
                  </option>
                ))}
              </SelectBox>
              {unable ? <span className="hint">{t(unable)}</span> : null}
            </div>
            <div className="field">
              <label htmlFor="act-cpu">{t('flow.action.cpu')}</label>
              <input id="act-cpu" className="input mono" value={action.cpu} onChange={(event) => setAction({ ...action, cpu: event.target.value })} placeholder="2" />
            </div>
            <div className="field">
              <label htmlFor="act-memory">{t('flow.action.memory')}</label>
              <input id="act-memory" className="input mono" value={action.memory} onChange={(event) => setAction({ ...action, memory: event.target.value })} placeholder="2Gi" />
              <span className="hint">{t('flow.action.shapeHint')}</span>
            </div>
          </div>
        ) : null}
        {action.type === 'scale_fixed' || action.type === 'scale_auto' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="act-worker">{action.type === 'scale_auto' ? t('relation.worker') : t('flow.action.service')}</label>
              <SelectBox
                id="act-worker"
                className="select"
                value={action.workerId}
                onChange={(event) => {
                  const next = options.workers.find((item) => item.id === event.target.value);
                  setAction(action.type === 'scale_auto' ? { ...action, workerId: event.target.value, relationId: next?.relations[0]?.id ?? '' } : { ...action, workerId: event.target.value });
                }}
              >
                {offered.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {t(`kind.${item.kind}`)}
                  </option>
                ))}
              </SelectBox>
              {unable ? <span className="hint">{t(unable)}</span> : null}
            </div>
            {action.type === 'scale_fixed' ? (
              <div className="field">
                <label htmlFor="act-instances">{t('flow.action.instances')}</label>
                <input id="act-instances" className="input" type="number" min={0} value={action.instances} onChange={(event) => setAction({ ...action, instances: Number(event.target.value) })} />
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="act-relation">{t('flow.action.relation')}</label>
                  <SelectBox id="act-relation" className="select" value={action.relationId} onChange={(event) => setAction({ ...action, relationId: event.target.value })}>
                    {(worker?.relations ?? []).map((relation) => (
                      <option key={relation.id} value={relation.id}>
                        {relation.label}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="act-util">{t('flow.action.targetUtilization')}</label>
                  <input id="act-util" className="input" type="number" step="0.05" min={0.1} max={1} value={action.targetUtilization} onChange={(event) => setAction({ ...action, targetUtilization: Number(event.target.value) })} />
                </div>
                <div className="field">
                  <label htmlFor="act-minmax">{t('flow.action.minMax')}</label>
                  <div className="row">
                    <input id="act-minmax" className="input" type="number" min={0} value={action.min} onChange={(event) => setAction({ ...action, min: Number(event.target.value) })} />
                    <input className="input" type="number" min={1} value={action.max} onChange={(event) => setAction({ ...action, max: Number(event.target.value) })} />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="act-step">{t('flow.action.maxStep')}</label>
                  <input id="act-step" className="input" type="number" min={1} value={action.maxStep} onChange={(event) => setAction({ ...action, maxStep: Number(event.target.value) })} />
                </div>
                <div className="field">
                  <label htmlFor="act-drain">{t('flow.action.drainSec')}</label>
                  <input id="act-drain" className="input" type="number" min={30} value={action.drainSec} onChange={(event) => setAction({ ...action, drainSec: Number(event.target.value) })} />
                </div>
                <div className="field">
                  <label htmlFor="act-down">{t('flow.action.scaleDownAfterSec')}</label>
                  <input id="act-down" className="input" type="number" min={0} value={action.scaleDownAfterSec} onChange={(event) => setAction({ ...action, scaleDownAfterSec: Number(event.target.value) })} />
                </div>
              </>
            )}
          </div>
        ) : null}
        {action.type === 'notify' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="act-sev">{t('flow.action.severity')}</label>
              <SelectBox id="act-sev" className="select" value={action.severity} onChange={(event) => setAction({ ...action, severity: event.target.value as 'INFO' | 'WARN' | 'CRIT' })}>
                <option value="INFO">{t('severity.INFO')}</option>
                <option value="WARN">{t('severity.WARN')}</option>
                <option value="CRIT">{t('severity.CRIT')}</option>
              </SelectBox>
            </div>
            <div className="field full">
              <label htmlFor="act-message">{t('flow.action.message')}</label>
              <input id="act-message" className="input" value={action.message} onChange={(event) => setAction({ ...action, message: event.target.value })} required />
            </div>
          </div>
        ) : null}
        {action.type === 'webhook' ? (
          <div className="field">
            <label htmlFor="act-url">{t('flow.action.url')}</label>
            <input id="act-url" className="input mono" value={action.url} onChange={(event) => setAction({ ...action, url: event.target.value })} required />
          </div>
        ) : null}
        {action.type === 'block' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="act-block-hours">{t('flow.block.hours')}</label>
              <input
                id="act-block-hours"
                className="input"
                type="number"
                min={0}
                max={BLOCK_HOURS_MAX}
                value={action.hours ?? ''}
                placeholder={String(options.blocking.hours)}
                onChange={(event) => setAction({ ...action, hours: event.target.value === '' ? null : Number(event.target.value) })}
              />
              <span className="hint">{t('flow.block.hoursHint', { hours: options.blocking.hours })}</span>
            </div>
            <div className="field">
              <label htmlFor="act-block-min">{t('flow.block.minRequests')}</label>
              <input id="act-block-min" className="input" type="number" min={1} value={action.minRequests} onChange={(event) => setAction({ ...action, minRequests: Number(event.target.value) })} />
              <span className="hint">{t('flow.block.minRequestsHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="act-block-most">{t('flow.block.most')}</label>
              <input id="act-block-most" className="input" type="number" min={1} max={50} value={action.most} onChange={(event) => setAction({ ...action, most: Number(event.target.value) })} />
            </div>
            <div className="field full">
              <BlockWhere places={options.blocking.places} value={action.placeIds} onChange={(placeIds) => setAction({ ...action, placeIds })} />
              <span className="hint">{t('flow.block.safe')}</span>
            </div>
          </div>
        ) : null}
        {action.type === 'scan' ? (
          <div className="field" style={{ maxWidth: 420 }}>
            <label htmlFor="act-scan-plan">{t('flow.scan.plan')}</label>
            <SelectBox id="act-scan-plan" className="select" value={action.profileId} onChange={(event) => setAction({ ...action, profileId: event.target.value })}>
              <option value="">{trigger.type === 'attack' ? t('flow.scan.attacked') : t('flow.scan.whole')}</option>
              {options.scans.map((scan) => (
                <option key={scan.id} value={scan.id}>
                  {scan.name}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {action.type === 'pipeline' ? <PipelineActionFields projectId={projectId} action={action} onChange={setAction} repositories={options.repositories} /> : null}
        {trigger.type === 'deploy' && (action.type === 'pipeline' || action.type === 'notify') ? <span className="hint">{t('flow.deploy.placeholders')}</span> : null}
        {trigger.type === 'attack' && (action.type === 'pipeline' || action.type === 'notify') ? <span className="hint">{t('flow.attack.placeholders')}</span> : null}
        {action.type === 'slo_limit' ? (
          limitSlos.length ? (
            <div className="form-grid">
              <div className="field">
                <label htmlFor="act-slo">{t('flow.sloLimit.slo')}</label>
                <SelectBox id="act-slo" className="select" value={action.sloId} onChange={(event) => setAction({ ...action, sloId: event.target.value })}>
                  {limitSlos.map((slo) => (
                    <option key={slo.id} value={slo.id}>
                      {slo.name}
                    </option>
                  ))}
                </SelectBox>
                {limitSlo?.threshold ? <span className="hint">{t('flow.sloLimit.current', { key: limitSlo.threshold.key, op: limitSlo.threshold.op === 'below' ? '<' : '>', value: limitSlo.threshold.value })}</span> : null}
              </div>
              <div className="field">
                <label htmlFor="act-slo-source">{t('flow.sloLimit.source')}</label>
                <SelectBox id="act-slo-source" className="select" value={action.sourceId} onChange={(event) => setAction({ ...action, sourceId: event.target.value, key: '' })}>
                  {options.resources.map((resource) => (
                    <option key={resource.id} value={resource.id}>
                      {resource.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
              <div className="field">
                <label htmlFor="act-slo-key">{t('flow.sloLimit.key')}</label>
                <input id="act-slo-key" className="input mono" list="act-slo-keys" value={action.key} onChange={(event) => setAction({ ...action, key: event.target.value })} required placeholder="consumer.EVENTS/….ack_rate" />
                <datalist id="act-slo-keys">
                  {limitKeys.map((key) => (
                    <option key={key} value={key} />
                  ))}
                </datalist>
              </div>
              <div className="field">
                <label htmlFor="act-slo-window">{t('flow.sloLimit.windowSec')}</label>
                <input id="act-slo-window" className="input" type="number" min={60} step={60} value={action.windowSec} onChange={(event) => setAction({ ...action, windowSec: Number(event.target.value) })} />
              </div>
              <div className="field">
                <label htmlFor="act-slo-factor">{t('flow.sloLimit.factor')}</label>
                <input id="act-slo-factor" className="input" type="number" step="any" min={0} value={action.factor} onChange={(event) => setAction({ ...action, factor: Number(event.target.value) })} />
              </div>
              <div className="field">
                <label htmlFor="act-slo-min">{t('flow.sloLimit.minMax')}</label>
                <div className="row">
                  <input id="act-slo-min" className="input" type="number" step="any" value={action.min} onChange={(event) => setAction({ ...action, min: Number(event.target.value) })} />
                  <input className="input" type="number" step="any" value={action.max} aria-label={t('flow.sloLimit.max')} onChange={(event) => setAction({ ...action, max: Number(event.target.value) })} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="act-slo-change">{t('flow.sloLimit.minChangePct')}</label>
                <input id="act-slo-change" className="input" type="number" min={0} value={action.minChangePct} onChange={(event) => setAction({ ...action, minChangePct: Number(event.target.value) })} />
              </div>
              <div className="field">
                <label htmlFor="act-slo-fallback">{t('flow.sloLimit.fallback')}</label>
                <input id="act-slo-fallback" className="input" type="number" step="any" value={action.fallback ?? ''} onChange={(event) => setAction({ ...action, fallback: event.target.value === '' ? null : Number(event.target.value) })} />
                <span className="hint">{t('flow.sloLimit.fallbackHint')}</span>
              </div>
              <span className="hint full">{t('flow.sloLimit.formula', { max: action.max, min: action.min, factor: action.factor, window: Math.round(action.windowSec / 60), change: action.minChangePct })}</span>
            </div>
          ) : (
            <span className="hint">{t('flow.sloLimit.noSlos')}</span>
          )
        ) : null}
        {action.type === 'rollback' ? (
          options.links.length || trigger.type === 'regression' ? (
            <div className="field">
              <label htmlFor="act-link">{t('flow.action.link')}</label>
              <SelectBox id="act-link" className="select" value={action.linkId} onChange={(event) => setAction({ ...action, linkId: event.target.value })}>
                {trigger.type === 'regression' ? <option value={ROLLBACK_FROM_TRIGGER}>{t('flow.rollback.fromTrigger')}</option> : null}
                {options.links.map((link) => (
                  <option key={link.id} value={link.id}>
                    {link.label}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : (
            <span className="hint">{t('flow.rollback.noLinks')}</span>
          )
        ) : null}
        {action.type === 'backup' ? (
          <div className="field">
            <label htmlFor="act-policy">{t('flow.action.policy')}</label>
            <SelectBox id="act-policy" className="select" value={action.policyId} onChange={(event) => setAction({ ...action, policyId: event.target.value })}>
              {options.policies.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {policy.name}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
      </Panel>

      <Panel title={`4 · ${t('flow.running')}`} icon="play">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="flow-cooldown">{t('flow.cooldown')}</label>
            <input id="flow-cooldown" className="input" type="number" min={0} value={cooldownSec} onChange={(event) => setCooldownSec(Number(event.target.value))} />
          </div>
          <div className="field">
            <span className="label">{t('flow.mode')}</span>
            <div className="row wrap">
              <label className="check">
                <input type="checkbox" checked={dryRun} onChange={(event) => setDryRun(event.target.checked)} />
                {t('flow.dryRun')}
              </label>
              <label className="check">
                <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
                {t('flow.enabled')}
              </label>
            </div>
            <span className="hint">{t('flow.dryRunHint')}</span>
          </div>
        </div>
      </Panel>
      {error ? <div className="error-text">{t(error as MessageKey) === error ? error : t(error as MessageKey)}</div> : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={16} />}
          {initial?.id ? t('common.save') : t('flow.create')}
        </button>
      </div>
    </form>
  );
}
