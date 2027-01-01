'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, useTransition } from 'react';
import type { OutsideMode } from '@/core/bots/model';
import type { FlowView } from '@/core/botflow/model';
import { MAX_FLOWS } from '@/core/botflow/model';
import { wholeFlow } from '@/core/botflow/part';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowCardView, FlowsDetail } from '@/services/bots/flow-views';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { useDismiss } from '@/shared/lib/use-dismiss';
import { timeZones } from '@/shared/lib/zones';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteFlowAction, duplicateFlowAction, exportFlowsAction, moveFlowAction, resumeFlowAction, saveFlowModeAction, setFlowEnabledAction } from '../flow-actions';
import { ClaudeFlows } from './claude';
import { NewFlow, fitsFlowFile, flowFile } from './new-flow';
import { fileName } from './runs';
import { FlowSecrets } from './secrets';
import { ShareFlow } from './share';
import { FlowPauseDialog, FlowSchedule, FlowState } from './timing';
import type { TryBegin } from '../try/desk';
import { TryDesk } from '../try/desk';

const NO_FLOWS: readonly FlowView[] = [];

function Behaviour({ botId, outside, flowIntro, timeZone, claude }: { botId: string; outside: OutsideMode; flowIntro: string; timeZone: string; claude: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const given = JSON.stringify([outside, flowIntro, timeZone]);
  const [seen, setSeen] = useState(given);
  const [form, setForm] = useState({ outside, flowIntro, timeZone });
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const dirty = form.outside !== outside || form.flowIntro !== flowIntro || form.timeZone !== timeZone;
  if (seen !== given) {
    setSeen(given);
    setForm({ outside, flowIntro, timeZone });
  }
  const set = (patch: Partial<typeof form>) => {
    setResult(null);
    setForm({ ...form, ...patch });
  };
  return (
    <Panel title={t('botflow.mode.title')} icon="split">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => setResult(await saveFlowModeAction(botId, form)));
        }}
      >
        <div className="bf-modes" role="radiogroup" aria-label={t('botflow.mode.title')}>
          {(['claude', 'flows'] as const).map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={form.outside === mode} disabled={!allowed('bots.flows.edit')} className={cn('bf-mode', form.outside === mode && 'is-on')} onClick={() => set({ outside: mode })}>
              <Icon name={mode === 'claude' ? 'assistant' : 'list'} size={18} />
              <span>
                <strong>{t(`botflow.mode.${mode}`)}</strong>
                <small>{t(`botflow.mode.${mode}Text`)}</small>
              </span>
            </button>
          ))}
        </div>
        {form.outside === 'claude' && !claude ? <Notice tone="warn">{t('botflow.mode.noKey')}</Notice> : null}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="flow-intro">{t('botflow.mode.intro')}</label>
            <textarea id="flow-intro" className="textarea is-text bf-area" rows={2} maxLength={1000} disabled={!allowed('bots.flows.edit')} value={form.flowIntro} placeholder={t('botflow.reply.offer')} onChange={(event) => set({ flowIntro: event.target.value })} />
            <span className="hint">{t(form.outside === 'claude' ? 'botflow.mode.introClaude' : 'botflow.mode.introFlows')}</span>
          </div>
          <div className="field">
            <label htmlFor="flow-zone">{t('botflow.mode.timeZone')}</label>
            <SelectBox id="flow-zone" className="select" disabled={!allowed('bots.flows.edit')} value={form.timeZone} onChange={(event) => set({ timeZone: event.target.value })}>
              <option value="">{t('botflow.mode.timeZoneAuto')}</option>
              {timeZones().map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('botflow.mode.timeZoneHint')}</span>
          </div>
        </div>
        {allowed('bots.flows.edit') ? (
          <div className="row wrap">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!dirty || pending}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {t('common.save')}
            </button>
            <FormResultLine result={result} />
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

async function exportFlows(botId: string, flowId: string | null, name: string): Promise<FormResult | null> {
  const found = await exportFlowsAction(botId, flowId);
  if ('error' in found) return found;
  const text = flowFile(found.flows);
  if (!fitsFlowFile(text)) return { error: 'botflow.error.fileSize' };
  downloadText(`${name}.json`, text, 'application/json');
  return null;
}

function CardMenu({ botId, flow, first, last, onResult, onTiming }: { botId: string; flow: FlowCardView; first: boolean; last: boolean; onResult: (result: FormResult | null) => void; onTiming: (dialog: 'schedule' | 'pause') => void }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const mayEdit = allowed('bots.flows.edit');
  const mayPublish = allowed('bots.flows.publish');
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  useDismiss(open, () => setOpen(false), root);
  const run = (work: () => Promise<FormResult | null>) => {
    setOpen(false);
    start(async () => onResult(await work()));
  };
  return (
    <div className="menu" ref={root}>
      <button type="button" className="icon-btn bf-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('botflow.list.more', { name: flow.name })} disabled={pending} onClick={() => setOpen((value) => !value)}>
        <Icon name={pending ? 'refresh' : 'more'} size={18} className={pending ? 'spin' : undefined} />
      </button>
      {open ? (
        <div className="menu-pop" role="menu">
          {mayPublish ? (
            <>
              <button type="button" role="menuitem" className="menu-item" onClick={() => (setOpen(false), onTiming('schedule'))}>
                <Icon name="calendar" size={15} />
                {t('botflow.timing.menu')}
              </button>
              {flow.version > 0 && flow.enabled ? (
                flow.timing.pause ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-item"
                    onClick={() =>
                      run(async () => {
                        const resumed = await resumeFlowAction(botId, flow.id);
                        return 'error' in resumed ? resumed : { ok: 'botflow.pause.resumed', detail: flow.name };
                      })
                    }
                  >
                    <Icon name="play" size={15} />
                    {t('botflow.pause.resume')}
                  </button>
                ) : (
                  <button type="button" role="menuitem" className="menu-item" onClick={() => (setOpen(false), onTiming('pause'))}>
                    <Icon name="pause" size={15} />
                    {t('botflow.pause.menu')}
                  </button>
                )
              ) : null}
            </>
          ) : null}
          {mayEdit ? (
            <>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() =>
                  run(async () => {
                    const made = await duplicateFlowAction(botId, flow.id);
                    return 'error' in made ? made : { ok: 'botflow.list.copied', detail: flow.name };
                  })
                }
              >
                <Icon name="copy" size={15} />
                {t('botflow.list.copy')}
              </button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => run(() => exportFlows(botId, flow.id, fileName(flow.name)))}>
                <Icon name="download" size={15} />
                {t(flow.linked ? 'botflow.editor.exportLinked' : 'botflow.editor.export')}
              </button>
              <button type="button" role="menuitem" className="menu-item" disabled={first} onClick={() => run(() => moveFlowAction(botId, flow.id, -1))}>
                <Icon name="down" size={15} className="bf-flip" />
                {t('botflow.field.upShort')}
              </button>
              <button type="button" role="menuitem" className="menu-item" disabled={last} onClick={() => run(() => moveFlowAction(botId, flow.id, 1))}>
                <Icon name="down" size={15} />
                {t('botflow.field.downShort')}
              </button>
              <button type="button" role="menuitem" className="menu-item is-danger" onClick={() => (setOpen(false), setAsking(true))}>
                <Icon name="trash" size={15} />
                {t('common.delete')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={t('botflow.list.deleteTitle', { name: flow.name })}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-danger" disabled={pending} onClick={() => (setAsking(false), run(() => deleteFlowAction(botId, flow.id)))}>
              {t('common.delete')}
            </button>
          </>
        }
      >
        <p>{t('botflow.list.deleteBody')}</p>
      </Modal>
    </div>
  );
}

export function BotFlows({ botId, name, enabled, language, detail, outside, flowIntro, timeZone, problem, locale }: { botId: string; name: string; enabled: boolean; language: string; detail: FlowsDetail; outside: OutsideMode; flowIntro: string; timeZone: string; problem: string | null; locale: Locale }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [dialog, setDialog] = useState<'new' | 'claude' | 'secrets' | null>(null);
  const [sharing, setSharing] = useState<FlowCardView | null>(null);
  const [timing, setTiming] = useState<{ dialog: 'schedule' | 'pause'; flow: FlowCardView } | null>(null);
  const [trying, setTrying] = useState<TryBegin | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const { flows, secrets, setup } = detail;
  const secretNames = useMemo(() => secrets.map((secret) => secret.name), [secrets]);
  const toggle = (flow: FlowCardView) => start(async () => setResult(await setFlowEnabledAction(botId, flow.id, !flow.enabled)));
  const [exporting, startExport] = useTransition();
  const exportAll = () => startExport(async () => setResult(await exportFlows(botId, null, `${fileName(name)}-flows`)));
  const close = () => setDialog(null);
  const mayTry = allowed('bots.try') || allowed('bots.try.live');
  const tryFlow = (id: string) => setTrying((now) => ({ parts: [wholeFlow(id)], tick: (now?.tick ?? 0) + 1 }));
  const timed = (key: MessageKey, flow: FlowCardView) => setResult({ ok: key, detail: flow.name });
  return (
    <div className="stack">
      {setup.numbers.length ? null : (
        <Notice tone="warn">
          {t('botflow.list.noNumber')} {allowed('bots.channels') ? <Link href={`/bots/${botId}?tab=channels`}>{t('botflow.list.toChannels')}</Link> : null}
        </Notice>
      )}
      <Panel
        title={t('botflow.list.title')}
        icon="split"
        actions={
          allowed('bots.flows.edit') ? (
            <span className="row wrap">
              {flows.length > 1 ? (
                <button type="button" className="btn btn-sm" disabled={exporting} onClick={exportAll}>
                  <Icon name={exporting ? 'refresh' : 'download'} size={14} className={exporting ? 'spin' : undefined} />
                  {t('botflow.list.exportAll')}
                </button>
              ) : null}
              {allowed('bots.flows.secrets') ? (
                <button type="button" className="btn btn-sm" onClick={() => setDialog('secrets')}>
                  <Icon name="key" size={14} />
                  {secrets.length ? t('botflow.secrets.count', { count: secrets.length }) : t('botflow.secrets.manage')}
                </button>
              ) : null}
              {allowed('bots.claude') ? (
                <button type="button" className="btn btn-sm" onClick={() => setDialog('claude')}>
                  <Icon name="assistant" size={14} />
                  {t('botflow.list.claude')}
                </button>
              ) : null}
              <button type="button" className="btn btn-sm btn-primary" disabled={flows.length >= MAX_FLOWS} onClick={() => setDialog('new')}>
                <Icon name="plus" size={14} />
                {t('botflow.list.add')}
              </button>
            </span>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('botflow.list.lede')}</p>
          <FormResultLine result={result} />
          {flows.length ? (
            <ul className="bf-list">
              {flows.map((flow, index) => (
                <li key={flow.id} className="bf-flow">
                  <div className="bf-flow-main">
                    <div className="row wrap">
                      {allowed('bots.flows.edit') ? (
                        <Link className="bf-flow-name" href={`/bots/${botId}/flows/${flow.id}`}>
                          {flow.name}
                        </Link>
                      ) : (
                        <Link className="bf-flow-name" href={`/bots/${botId}/flows/${flow.id}?view=runs`}>
                          {flow.name}
                        </Link>
                      )}
                      <FlowState flow={flow} />
                      {flow.problems ? <Chip tone="crit">{t('botflow.list.problems', { count: flow.problems })}</Chip> : null}
                    </div>
                    {flow.description ? <p className="small muted">{flow.description}</p> : null}
                    <div className="bf-flow-words">
                      {flow.words.length ? (
                        <>
                          <span className="faint xs">{t('botflow.list.startsWith')}</span>
                          {flow.words.slice(0, 6).map((word) => (
                            <span key={word} className="bf-word is-plain">
                              {word}
                            </span>
                          ))}
                          {flow.words.length > 6 ? <span className="faint xs">{`+${flow.words.length - 6}`}</span> : null}
                        </>
                      ) : (
                        <span className="faint xs">{t(flow.offer ? 'botflow.list.noWordOffered' : 'botflow.list.noWord')}</span>
                      )}
                    </div>
                  </div>
                  <dl className="bf-flow-stats">
                    <div>
                      <dt>{t('botflow.list.steps')}</dt>
                      <dd>{format.number(flow.steps)}</dd>
                    </div>
                    <div>
                      <dt>{t('botflow.list.started')}</dt>
                      <dd>{format.number(flow.stats?.started ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>{t('botflow.list.finished')}</dt>
                      <dd>{flow.stats?.started ? format.percent(flow.stats.finished / flow.stats.started, 0) : '—'}</dd>
                    </div>
                  </dl>
                  <div className="bf-flow-tools">
                    <Link className="btn btn-sm btn-ghost" href={`/bots/${botId}/flows/${flow.id}?view=runs`}>
                      {t('botflow.list.runs')}
                    </Link>
                    {mayTry ? (
                      <button type="button" className="icon-btn" disabled={!flow.steps} title={t('botflow.tab.try')} aria-label={t('botflow.list.tryOf', { name: flow.name })} onClick={() => tryFlow(flow.id)}>
                        <Icon name="play" size={16} />
                      </button>
                    ) : null}
                    <button type="button" className="icon-btn" title={t('botflow.list.share')} aria-label={t('botflow.list.shareOf', { name: flow.name })} onClick={() => setSharing(flow)}>
                      <Icon name="qr" size={16} />
                    </button>
                    {allowed('bots.flows.publish') ? (
                      <>
                        {flow.version > 0 ? (
                          flow.enabled ? (
                            <ConfirmButton small label={t('botflow.list.turnOff')} title={t('botflow.list.turnOffTitle', { name: flow.name })} body={t('botflow.list.turnOffBody')} confirmLabel={t('botflow.list.turnOff')} disabled={pending} onConfirm={async () => setResult(await setFlowEnabledAction(botId, flow.id, false))} />
                          ) : (
                            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => toggle(flow)}>
                              {t('botflow.list.turnOn')}
                            </button>
                          )
                        ) : null}
                      </>
                    ) : null}
                    {allowed('bots.flows.edit') ? (
                      <Link className="btn btn-sm btn-primary" href={`/bots/${botId}/flows/${flow.id}`}>
                        {t('common.edit')}
                      </Link>
                    ) : null}
                    {allowed('bots.flows.edit') || allowed('bots.flows.publish') ? <CardMenu botId={botId} flow={flow} first={index === 0} last={index === flows.length - 1} onResult={setResult} onTiming={(dialog) => setTiming({ dialog, flow })} /> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              title={t('botflow.list.empty')}
              body={t('botflow.list.emptyText')}
              action={
                allowed('bots.flows.edit') ? (
                  <span className="row wrap">
                    <button type="button" className="btn btn-primary" onClick={() => setDialog('new')}>
                      <Icon name="plus" size={15} />
                      {t('botflow.list.add')}
                    </button>
                    {allowed('bots.claude') ? (
                      <button type="button" className="btn" onClick={() => setDialog('claude')}>
                        <Icon name="assistant" size={15} />
                        {t('botflow.list.claude')}
                      </button>
                    ) : null}
                  </span>
                ) : null
              }
            />
          )}
        </div>
      </Panel>
      <Behaviour botId={botId} outside={outside} flowIntro={flowIntro} timeZone={timeZone} claude={setup.claude} />
      <NewFlow open={dialog === 'new'} botId={botId} locale={locale} onClaude={() => setDialog('claude')} onClose={close} onAdded={(count) => setResult({ ok: 'botflow.list.added', detail: format.number(count) })} />
      {dialog === 'claude' ? <ClaudeFlows botId={botId} bot={{ name, timeZone, outside }} mode={{ outside, flowIntro, timeZone }} problem={problem} locale={locale} onClose={close} /> : null}
      <FlowSecrets open={dialog === 'secrets'} botId={botId} secrets={secrets} onClose={close} />
      {timing?.dialog === 'schedule' ? <FlowSchedule botId={botId} flow={timing.flow} timeZone={timeZone} onSaved={() => timed('botflow.timing.saved', timing.flow)} onClose={() => setTiming(null)} /> : null}
      {timing?.dialog === 'pause' ? <FlowPauseDialog botId={botId} flow={timing.flow} timeZone={timeZone} onSaved={() => timed('botflow.pause.done', timing.flow)} onClose={() => setTiming(null)} /> : null}
      {trying ? <TryDesk bot={{ id: botId, name, enabled, timeZone, outside }} locale={language === 'tr' || language === 'en' ? language : locale} names={flows.filter((flow) => flow.steps > 0)} own={null} dirty={false} linked={NO_FLOWS} secrets={secretNames} setup={setup} begin={trying} onClose={() => setTrying(null)} /> : null}
      <ShareFlow open={sharing !== null} name={sharing?.name ?? ''} words={sharing?.words ?? []} numbers={setup.numbers} live={Boolean(sharing && sharing.enabled && sharing.version > 0)} onClose={() => setSharing(null)} />
    </div>
  );
}

