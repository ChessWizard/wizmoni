'use client';

import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { checkFlow, isPublicBase, knownFlow } from '@/core/botflow/check';
import type { FlowForm, FlowView } from '@/core/botflow/model';
import { sendsTemplates } from '@/core/botflow/model';
import type { FlowPart } from '@/core/botflow/part';
import { isWhole, partInputs, partSteps } from '@/core/botflow/part';
import { knownFrom } from '@/core/whatsapp/accounts';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowSetup } from '@/services/bots/flow-views';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { useTemplateLists } from '../templates/use-templates';
import { LiveRun } from './live-run';
import type { LivePlan } from './live-setup';
import { LiveSetup } from './live-setup';
import { Phone } from './phone';
import { PhoneMenu } from './phone-menu';
import type { FlowName } from './plan';
import { PlanEditor, PlanInputs } from './plan';
import { useLive } from './use-live';
import type { TryBot } from './use-sim';
import { useKnownFlows, useSim } from './use-sim';
import { Values } from './values';

type Mode = 'sim' | 'live';
type Panel = 'plan' | 'values' | null;

export interface TryBegin {
  parts: FlowPart[];
  tick: number;
}

export interface TryDeskProps {
  bot: TryBot & { id: string; enabled: boolean };
  locale: Locale;
  names: readonly FlowName[];
  own: FlowView | null;
  dirty: boolean;
  linked: readonly FlowView[];
  secrets: readonly string[];
  setup: FlowSetup;
  begin: TryBegin;
  onStep?: (step: string | null) => void;
  onClose?: () => void;
}

export function TryDesk({ bot, locale, names, own, dirty, linked, secrets, setup, begin, onStep, onClose }: TryDeskProps) {
  const t = useTranslator();
  const allowed = useAllowed();
  const mayTry = allowed('bots.try');
  const mayLive = allowed('bots.try.live');
  const [mode, setMode] = useState<Mode>(mayTry ? 'sim' : 'live');
  const [seen, setSeen] = useState(begin.tick);
  const [parts, setParts] = useState<FlowPart[]>(begin.parts);
  const [values, setValues] = useState<Record<string, string>>({});
  const [panel, setPanel] = useState<Panel>(null);
  const [focused, setFocused] = useState(false);
  const [side, setSide] = useState(false);
  const [realRequest, setRealRequest] = useState(false);
  const [realClaude, setRealClaude] = useState(false);
  const [testId, setTestId] = useState<string | null>(null);
  const [ran, setRan] = useState(() => JSON.stringify([begin.parts, values]));
  if (seen !== begin.tick) {
    setSeen(begin.tick);
    setParts(begin.parts);
    setRan(JSON.stringify([begin.parts, values]));
  }

  const flows = useKnownFlows(bot.id, own, linked, parts);
  const sim = useSim({ botId: bot.id, flows, parts, values, bot, locale, realRequest: realRequest && mayLive, realClaude: realClaude && mayTry });
  const live = useLive({ botId: bot.id, testId: mode === 'live' ? testId : null, locale });
  const plan = JSON.stringify([parts, values]);
  const ready = parts.length > 0 && parts.every((part) => flows.has(part.flow));
  const { start } = sim;

  const begun = useRef(-1);
  useEffect(() => {
    if (!ready || !mayTry || begun.current === begin.tick) return;
    begun.current = begin.tick;
    start();
  }, [begin.tick, mayTry, ready, start]);

  const place = mode === 'sim' ? sim.place : live.place;
  const here = place && own && place.flow === own.id ? place.step : null;
  const told = useRef(onStep);
  useEffect(() => {
    told.current = onStep;
  }, [onStep]);
  useEffect(() => {
    told.current?.(here);
  }, [here]);

  const inputs = useMemo(() => partInputs(flows, parts), [flows, parts]);
  const templated = parts.some((part) => {
    const flow = flows.get(part.flow);
    return flow ? sendsTemplates(flow.definition) : false;
  });
  const { accounts } = useTemplateLists(bot.id, templated && (mayLive || allowed('bots.flows.edit')));
  const templates = useMemo(() => knownFrom(accounts ?? []), [accounts]);
  const issues = useMemo<LivePlan['issues']>(() => {
    const known = new Map([...flows.values()].map((flow) => [flow.id, knownFlow(flow, true)]));
    return [...new Set(parts.map((part) => part.flow))].flatMap((id) => {
      const flow = flows.get(id);
      if (!flow) return [];
      const steps = new Set(parts.filter((part) => part.flow === id).flatMap((part) => [...partSteps(flow.definition, part)]));
      const found = checkFlow(flow.definition, { self: id, flows: known, secrets, gateway: setup.gateway, claude: setup.claude, publicUrl: isPublicBase(setup.base), templates }).filter((issue) => issue.level === 'error' && issue.step !== null && steps.has(issue.step));
      return found.length ? [{ flow: id, name: flow.name, issues: found }] : [];
    });
  }, [flows, parts, secrets, setup.base, setup.claude, setup.gateway, templates]);
  const draft = useMemo<{ id: string; form: FlowForm } | null>(() => (own && dirty && allowed('bots.flows.edit') ? { id: own.id, form: { name: own.name, description: own.description ?? '', definition: own.definition } } : null), [allowed, dirty, own]);
  const kinds = useMemo(() => new Set(parts.flatMap((part) => flows.get(part.flow)?.definition.steps.map((step) => step.kind) ?? [])), [flows, parts]);

  const wide = onClose !== undefined || focused;
  const change = (next: FlowPart[]) => setParts(next);
  const setValue = (name: string, value: string) => setValues((before) => ({ ...before, [name]: value }));
  const restart = (part = 0) => {
    setRan(plan);
    setSide(false);
    setPanel((now) => (now === 'plan' ? null : now));
    start(part, part > 0);
  };
  const stale = sim.started && ran !== plan;

  const modes = mayTry && mayLive ? (
    <Segmented<Mode>
      value={mode}
      onChange={(next) => {
        setMode(next);
        setPanel(null);
        setSide(next === 'live' && !testId);
      }}
      options={[
        { value: 'sim', label: t('botflow.try.mode.sim') },
        { value: 'live', label: t('botflow.try.mode.live') },
      ]}
    />
  ) : (
    <b className="small">{t(mode === 'sim' ? 'botflow.try.mode.sim' : 'botflow.try.mode.live')}</b>
  );

  const options = (
    <>
      {kinds.has('request') && mayLive ? (
        <label className="check bf-check">
          <input type="checkbox" checked={realRequest} onChange={(event) => setRealRequest(event.target.checked)} />
          <span>
            {t('botflow.sim.realRequest')}
            <small>{t('botflow.sim.realRequestHint')}</small>
          </span>
        </label>
      ) : null}
      {kinds.has('claude') ? (
        <label className="check bf-check">
          <input type="checkbox" checked={realClaude} onChange={(event) => setRealClaude(event.target.checked)} />
          <span>
            {t('botflow.sim.realClaude')}
            <small>{t('botflow.sim.realClaudeHint')}</small>
          </span>
        </label>
      ) : null}
    </>
  );

  const planned = (
    <>
      <PlanEditor names={names} flows={flows} parts={parts} current={mode === 'sim' && sim.started ? sim.part : null} onParts={change} />
      <PlanInputs inputs={inputs} values={values} onValue={setValue} />
    </>
  );

  const stops =
    parts.length > 1 ? (
      <ol className="bt-steps">
        {parts.map((part, index) => (
          <li key={index}>
            <button type="button" className={cn(sim.started && index === sim.part && 'is-on')} disabled={sim.busy || !ready} title={t('botflow.try.startHere')} onClick={() => restart(index)}>
              <span className="bt-number">{index + 1}</span>
              <span className="trunc">{names.find((item) => item.id === part.flow)?.name ?? flows.get(part.flow)?.name ?? '…'}</span>
              {isWhole(part) ? null : <Icon name="target" size={11} />}
            </button>
          </li>
        ))}
      </ol>
    ) : null;

  const again = (
    <button type="button" className={cn('btn btn-sm', (stale || !sim.started) && 'btn-primary')} disabled={sim.busy || !ready} onClick={() => restart()}>
      <Icon name={sim.started ? 'refresh' : 'play'} size={13} />
      {t(sim.started ? 'botflow.sim.restart' : 'botflow.try.start')}
    </button>
  );

  const simPhone = (
    <Phone
      name={bot.name}
      session={sim}
      clock={sim.clock}
      label={t('botflow.sim.chat')}
      empty={
        <div className="bt-empty">
          <Icon name={ready ? 'play' : 'refresh'} size={18} className={ready ? undefined : 'spin'} />
          <span>{t(ready ? 'botflow.try.empty' : 'botflow.try.loading')}</span>
        </div>
      }
    />
  );
  const livePhone = (
    <Phone
      key={live.target?.id ?? ''}
      name={bot.name}
      session={live}
      clock={live.clock}
      label={t('botflow.live.chat')}
      placeholder={t('botflow.live.write')}
      empty={
        <div className="bt-empty">
          <Icon name="phone" size={18} />
          <span>{t(testId ? 'botflow.live.empty' : 'botflow.live.emptyBefore')}</span>
        </div>
      }
    />
  );

  const setupForm = <LiveSetup bot={bot} numbers={setup.numbers} plan={{ parts, flows, values, draft, issues }} onTest={(id, waits) => (setTestId(id), setSide(waits), setPanel(null))} />;
  const liveRun = <LiveRun key={testId ?? ''} botId={bot.id} live={live} onNew={() => (setTestId(null), setSide(true))} />;

  const pane = (
    <div className="bt is-pane">
      <div className="bt-top">
        {modes}
        <span className="row">
          <PhoneMenu />
          <button type="button" className="icon-btn" aria-label={t('botflow.try.focus')} title={t('botflow.try.focus')} onClick={() => setFocused(true)}>
            <Icon name="fit" size={16} />
          </button>
        </span>
      </div>
      {mode === 'sim' ? (
        <>
          <div className="bf-sim-bar">
            {again}
            <span className="row">
              <button type="button" className={cn('btn btn-sm btn-ghost', panel === 'plan' && 'is-on')} aria-expanded={panel === 'plan'} onClick={() => setPanel((value) => (value === 'plan' ? null : 'plan'))}>
                <Icon name="layers" size={13} />
                {t('botflow.try.plan')}
              </button>
              <button type="button" className={cn('btn btn-sm btn-ghost', panel === 'values' && 'is-on')} aria-expanded={panel === 'values'} onClick={() => setPanel((value) => (value === 'values' ? null : 'values'))}>
                <Icon name="braces" size={13} />
                {t('botflow.try.values')}
              </button>
            </span>
          </div>
          {panel === 'plan' ? <div className="bf-sim-options">{planned}</div> : null}
          {panel === 'values' ? (
            <div className="bf-sim-options">
              {options}
              <Values values={sim.values} />
            </div>
          ) : null}
          {stops}
          {simPhone}
          <p className="hint bt-foot">{t(own ? 'botflow.sim.hint' : 'botflow.try.hint')}</p>
        </>
      ) : testId ? (
        <>
          {liveRun}
          {livePhone}
        </>
      ) : (
        <>
          <section className="bt-block">
            <h4>{t('botflow.try.plan')}</h4>
            {planned}
          </section>
          {setupForm}
        </>
      )}
    </div>
  );

  const block = (title: string, body: ReactNode) => (
    <section className="bt-block">
      <h4>{title}</h4>
      {body}
    </section>
  );

  const focus = (
    <div className={cn('bt is-focus', side && 'is-side')}>
      <div className="bt-top">
        {modes}
        <span className="row">
          <PhoneMenu />
          <button type="button" className={cn('btn btn-sm bt-side-switch', side && 'is-on')} aria-pressed={side} onClick={() => setSide((value) => !value)}>
            <Icon name={side ? 'phoneScreen' : 'layers'} size={13} />
            {t(side ? 'botflow.try.showPhone' : mode === 'live' && testId ? 'botflow.live.targets' : 'botflow.try.plan')}
          </button>
        </span>
      </div>
      <div className="bt-stage">{mode === 'sim' ? simPhone : livePhone}</div>
      <aside className="bt-side">
        {mode === 'sim' ? (
          <>
            <div className="row wrap">{again}</div>
            {stops}
            {block(t('botflow.try.plan'), planned)}
            {kinds.has('request') || kinds.has('claude') ? <div className="bt-block">{options}</div> : null}
            {block(t('botflow.try.values'), <Values values={sim.values} />)}
            <p className="hint">{t(own ? 'botflow.sim.hint' : 'botflow.try.hint')}</p>
          </>
        ) : testId ? (
          <>
            {liveRun}
            {block(t('botflow.try.values'), <Values values={live.values} />)}
          </>
        ) : (
          <>
            {block(t('botflow.try.plan'), planned)}
            {setupForm}
          </>
        )}
      </aside>
    </div>
  );

  return (
    <>
      {onClose ? null : focused ? (
        <div className="bt-away">
          <Icon name="fit" size={20} />
          <p className="small muted">{t('botflow.try.away')}</p>
          <button type="button" className="btn btn-sm" onClick={() => setFocused(false)}>
            {t('botflow.try.back')}
          </button>
        </div>
      ) : (
        pane
      )}
      <Modal open={wide} onClose={onClose ?? (() => setFocused(false))} title={t('botflow.try.title')} size="xl" className="bt-modal">
        {focus}
      </Modal>
    </>
  );
}
