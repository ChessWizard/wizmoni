'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { CheckContext } from '@/core/botflow/check';
import { checkFlow, isPublicBase, sharedVariables } from '@/core/botflow/check';
import { addStep, connect, copyStep, moveStep, openExit, patchStep } from '@/core/botflow/edit';
import { GRID, boxesOf, placeAll } from '@/core/botflow/layout';
import type { FlowForm, FlowSettings, StepKind } from '@/core/botflow/model';
import { exitsOf, removeStep, savedVariables, sendsTemplates, stepById } from '@/core/botflow/model';
import type { FlowTiming } from '@/core/botflow/schedule';
import { wholeFlow } from '@/core/botflow/part';
import { knownFrom } from '@/core/whatsapp/accounts';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AdvicePayload, AdviceStepView } from '@/core/bots/advice';
import type { FlowRecord } from '@/services/bots/flows';
import type { FlowEditorData } from '@/services/bots/flow-views';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { useDismiss } from '@/shared/lib/use-dismiss';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice, Trail } from '@/shared/ui/primitives';
import { AdvisorPane } from '../advisor/advisor-pane';
import { useTemplateLists } from '../templates/use-templates';
import { currentFlowAction, deleteFlowAction, publishFlowAction, restoreFlowAction, resumeFlowAction, saveFlowAction, setFlowEnabledAction } from '../flow-actions';
import { KIND_ICON, KIND_TONE, errorText, exitName, stepName, worstLevel } from './bits';
import { FlowCanvas } from './canvas';
import { FlowChecks, IssueList } from './checks';
import { ClaudeEdit } from './claude';
import type { FlowEditing } from './context';
import { EditingProvider } from './context';
import { dropDraft, useFoundDraft, useNarrow, writeDraft } from './draft';
import { flowFile } from './new-flow';
import { FlowOutline } from './outline';
import { StepPicker } from './picker';
import { StepPreview } from './preview';
import { fileName } from './runs';
import { FlowSecrets } from './secrets';
import { SettingsForm } from './settings-form';
import { ShareFlow } from './share';
import { TemplateSheets } from './sheet';
import { sameForm, useFlowHistory } from './state';
import { StepForm } from './step-form';
import { FlowPauseDialog, FlowSchedule, FlowState } from './timing';
import type { TryBegin } from '../try/desk';
import { TryDesk } from '../try/desk';

type Pane = 'step' | 'settings' | 'checks' | 'try' | 'claude';
type Dialog = 'sheet' | 'share' | 'secrets' | 'publish' | 'delete' | 'restore' | 'claude' | 'schedule' | 'pause' | null;

interface Picking {
  from: string | null;
  exit: string | null;
  at: { x: number; y: number } | null;
  targets: boolean;
}

const PANE_ICON: Record<Pane, IconName> = { step: 'edit', settings: 'settings', checks: 'check', try: 'play', claude: 'assistant' };

function formOf(flow: Pick<FlowRecord, 'name' | 'description' | 'definition'>): FlowForm {
  return { name: flow.name, description: flow.description, definition: flow.definition };
}

function typing(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  return Boolean(element && (element.isContentEditable || element.closest('input, textarea, select, [role="listbox"], [role="combobox"]')));
}

export function FlowEditor({ data, problem, locale }: { data: FlowEditorData; problem: string | null; locale: Locale }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const { bot, setup } = data;
  const history = useFlowHistory(formOf(data.flow));
  const { form, edit, define, undo, redo, canUndo, canRedo } = history;
  const { definition } = form;
  const [saved, setSaved] = useState({ form: formOf(data.flow), record: data.flow });
  const [selected, setSelected] = useState<string | null>(null);
  const [edge, setEdge] = useState<string | null>(null);
  const [pane, setPane] = useState<Pane>('settings');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'map' | 'list' | null>(null);
  const [focus, setFocus] = useState<{ id: string; tick: number } | null>(null);
  const [trial, setTrial] = useState<TryBegin | null>(null);
  const [live, setLive] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const mayPublish = allowed('bots.flows.publish');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [draftSeen, setDraftSeen] = useState(false);
  const [advised, setAdvised] = useState(false);
  const [turnOn, setTurnOn] = useState(true);
  const [busy, startWork] = useTransition();
  const menuRoot = useRef<HTMLDivElement>(null);
  const phone = useNarrow('(max-width: 760px)');
  const overlay = useNarrow('(max-width: 1100px)');
  useDismiss(menu, () => setMenu(false), menuRoot);

  const { record } = saved;
  const shown = view ?? (phone ? 'list' : 'map');
  const dirty = useMemo(() => !sameForm(form, saved.form), [form, saved.form]);
  const touched = canUndo || canRedo || dirty;
  const found = useFoundDraft(record.id, !touched && !draftSeen);
  const offered = found && !sameForm(found.form, saved.form) ? found : null;

  const [asked, setAsked] = useState(false);
  const templates = useTemplateLists(bot.id, asked || sendsTemplates(definition));
  const askTemplates = useCallback(() => setAsked(true), []);
  const known = useMemo(() => knownFrom(templates.accounts ?? []), [templates.accounts]);
  const context = useMemo<CheckContext>(() => ({ self: record.id, flows: new Map(data.others.map((flow) => [flow.id, flow])), secrets: data.secrets, gateway: setup.gateway, claude: setup.claude, publicUrl: isPublicBase(setup.base), templates: known }), [record.id, data.others, data.secrets, setup, known]);
  const issues = useMemo(() => checkFlow(definition, context), [definition, context]);
  const levels = useMemo(() => worstLevel(issues), [issues]);
  const errors = issues.filter((issue) => issue.level === 'error').length;
  const warnings = issues.filter((issue) => issue.level === 'warn').length;
  const flowNames = useMemo(() => new Map(data.others.map((flow) => [flow.id, flow.name])), [data.others]);
  const borrowed = useMemo(() => sharedVariables(definition, context), [definition, context]);
  const variables = useMemo(() => [...savedVariables(definition), ...[...borrowed.keys()].sort()], [definition, borrowed]);
  const tried = useMemo(() => [{ id: record.id, name: form.name }, ...data.others.map(({ id, name }) => ({ id, name }))], [data.others, form.name, record.id]);
  const step = selected ? stepById(definition, selected) : null;
  const flowView = useMemo(() => ({ id: record.id, name: form.name, description: form.description, definition }), [record.id, form.name, form.description, definition]);
  const talks = bot.language === 'tr' || bot.language === 'en' ? bot.language : locale;

  const latest = useRef({ form, dirty, revision: record.revision, id: record.id });
  useEffect(() => {
    latest.current = { form, dirty, revision: record.revision, id: record.id };
  }, [form, dirty, record.revision, record.id]);

  useEffect(() => {
    if (!touched) return;
    if (!dirty) {
      dropDraft(record.id);
      return;
    }
    const timer = setTimeout(() => writeDraft(record.id, { revision: record.revision, at: Date.now(), form }), 700);
    return () => clearTimeout(timer);
  }, [form, dirty, touched, record.id, record.revision]);

  useEffect(() => {
    const keep = () => {
      const now = latest.current;
      if (now.dirty) writeDraft(now.id, { revision: now.revision, at: Date.now(), form: now.form });
    };
    const guard = (event: BeforeUnloadEvent) => {
      if (!latest.current.dirty) return;
      keep();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('beforeunload', guard);
      keep();
    };
  }, []);

  const show = useCallback((next: Pane) => {
    setPane(next);
    setOpen(true);
  }, []);

  const select = useCallback(
    (id: string | null, jump = false) => {
      setSelected(id);
      setEdge(null);
      if (!id) return;
      setPane((now) => (now === 'try' && !jump ? now : 'step'));
      setOpen(true);
      if (jump) setFocus({ id, tick: Date.now() });
    },
    [],
  );

  const openStep = useCallback((id: string) => select(id, true), [select]);

  const place = (picked: Picking, kind: StepKind) => {
    const made = addStep(definition, kind, { from: picked.from, exit: picked.exit, spot: picked.at, language: bot.language === 'auto' ? locale : bot.language });
    define(() => made.definition);
    setPicking(null);
    select(made.id, true);
  };

  const add = useCallback(() => {
    const at = selected ? stepById(definition, selected) : null;
    setPicking({ from: at?.id ?? null, exit: at ? openExit(at) : null, at: null, targets: false });
  }, [definition, selected]);

  const createFor = useCallback((id: string, exit: string) => setPicking({ from: id, exit, at: null, targets: false }), []);
  const openSecrets = useCallback(() => setDialog('secrets'), []);

  const remove = useCallback(
    (id: string) => {
      define((now) => removeStep(now, id));
      setSelected(null);
    },
    [define],
  );

  const duplicate = useCallback(
    (id: string) => {
      const made = copyStep(definition, id);
      if (!made) return;
      define(() => made.definition);
      select(made.id, true);
    },
    [define, definition, select],
  );

  const save = useCallback(async (): Promise<FlowRecord | null> => {
    const sent = latest.current.form;
    const result = await saveFlowAction(bot.id, record.id, sent, latest.current.revision);
    if ('error' in result) {
      setError(result.error);
      return null;
    }
    dropDraft(record.id);
    setError(null);
    setSaved({ form: sent, record: result.flow });
    return result.flow;
  }, [bot.id, record.id]);

  const onSave = useCallback(() => {
    setDone(null);
    startWork(async () => {
      if (await save()) setDone('botflow.editor.savedNow');
    });
  }, [save]);

  const publish = (enable: boolean) =>
    startWork(async () => {
      setDone(null);
      const base = dirty ? await save() : record;
      if (!base) return setDialog(null);
      const result = await publishFlowAction(bot.id, record.id, base.revision, enable);
      setDialog(null);
      if ('error' in result) {
        setError(result.error);
        if (result.error === 'botflow.error.blocked') show('checks');
        return;
      }
      setError(null);
      setSaved((now) => ({ ...now, record: result.flow }));
      setDone(result.flow.enabled ? 'botflow.editor.publishedLive' : 'botflow.editor.published');
    });

  const loadNewest = () =>
    startWork(async () => {
      const result = await currentFlowAction(bot.id, record.id);
      if ('error' in result) return setError(result.error);
      const newest = formOf(result.flow);
      edit(() => newest);
      setSaved({ form: newest, record: result.flow });
      setError(null);
      setDone('botflow.editor.loadedNewest');
    });

  const restore = () =>
    startWork(async () => {
      const result = await restoreFlowAction(bot.id, record.id);
      setDialog(null);
      if ('error' in result) return setError(result.error);
      const before = formOf(result.flow);
      edit(() => before);
      setSaved({ form: before, record: result.flow });
      setSelected(null);
      setError(null);
      setDone('botflow.editor.restored');
    });

  const toggle = () =>
    startWork(async () => {
      const result = await setFlowEnabledAction(bot.id, record.id, !record.enabled);
      if (result && 'error' in result) return setError(result.error);
      setSaved((now) => ({ ...now, record: { ...now.record, enabled: !record.enabled } }));
      setDone(record.enabled ? 'botflow.list.turnedOff' : 'botflow.list.turnedOn');
    });

  const retimed = (timing: FlowTiming, key: string) => {
    setSaved((now) => ({ ...now, record: { ...now.record, timing } }));
    setError(null);
    setDone(key);
  };

  const resume = () =>
    startWork(async () => {
      const result = await resumeFlowAction(bot.id, record.id);
      if ('error' in result) return setError(result.error);
      retimed(result.timing, 'botflow.pause.resumed');
    });

  const destroy = () =>
    startWork(async () => {
      const result = await deleteFlowAction(bot.id, record.id);
      if (result && 'error' in result) {
        setDialog(null);
        return setError(result.error);
      }
      latest.current.dirty = false;
      dropDraft(record.id);
      router.push(`/bots/${bot.id}?tab=flows`);
    });

  const tryFrom = (id: string | null) => {
    setTrial((now) => ({ parts: [id ? { flow: record.id, from: id, to: '' } : wholeFlow(record.id)], tick: (now?.tick ?? 0) + 1 }));
    show('try');
  };

  const openPane = (id: Pane) => {
    if (id === 'claude') setAdvised(true);
    if (id === 'try' && !trial) tryFrom(null);
    else show(id);
  };

  const holdAdvice = (payload: AdvicePayload) => (dirty && payload.input.kind === 'flow.publish' && payload.flow?.id === record.id ? 'bots.advisor.saveFirst' : null);

  const onAdvice = (step: AdviceStepView) => {
    if (step.status !== 'done') return;
    router.refresh();
    if (step.payload.flow?.id !== record.id || (step.payload.input.kind !== 'flow.publish' && step.payload.input.kind !== 'flow.switch')) return;
    startWork(async () => {
      const result = await currentFlowAction(bot.id, record.id);
      if ('flow' in result) setSaved((now) => ({ ...now, record: result.flow }));
    });
  };

  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keys.current = (event) => {
      if (document.querySelector('.modal')) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === 's') {
        event.preventDefault();
        if (dirty && !busy) onSave();
        return;
      }
      if (typing(event.target)) return;
      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && key === 'y') {
        event.preventDefault();
        redo();
      } else if (mod && key === 'd' && selected) {
        event.preventDefault();
        duplicate(selected);
      } else if (key === 'delete' || key === 'backspace') {
        if (edge) {
          event.preventDefault();
          const [id, exit] = edge.split(/\/(.*)/s);
          define((now) => connect(now, id, exit, ''));
          setEdge(null);
        } else if (selected) {
          event.preventDefault();
          remove(selected);
        }
      } else if (key === 'escape') {
        setSelected(null);
        setEdge(null);
        setOpen(false);
      } else if (shown === 'map' && selected && key.startsWith('arrow') && !mod) {
        const by = GRID * (event.shiftKey ? 5 : 1);
        const [dx, dy] = key === 'arrowleft' ? [-by, 0] : key === 'arrowright' ? [by, 0] : key === 'arrowup' ? [0, -by] : [0, by];
        event.preventDefault();
        define((now) => {
          const box = boxesOf(now).get(selected);
          return box ? moveStep(now, selected, box.x + dx, box.y + dy) : now;
        }, `move:${selected}`);
      }
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const editing = useMemo<FlowEditing>(() => ({ botId: bot.id, flowId: record.id, definition, flows: data.others, secrets: data.secrets, variables, borrowed, setup, templates, askTemplates, define, openStep, createFor, openSecrets }), [bot.id, record.id, definition, data.others, data.secrets, variables, borrowed, setup, templates, askTemplates, define, openStep, createFor, openSecrets]);

  const pickingStep = picking?.from ? stepById(definition, picking.from) : null;
  const pickingExit = pickingStep && picking?.exit ? exitsOf(pickingStep).find((exit) => exit.key === picking.exit) : undefined;
  const pickingTitle = pickingStep && pickingExit ? t('botflow.picker.after', { step: stepName(pickingStep, t), exit: exitName(pickingExit, pickingStep, t) }) : t('botflow.canvas.add');
  const canPublish = dirty || record.changed || record.version === 0;
  const status = busy ? t('botflow.editor.working') : dirty ? t('botflow.editor.unsaved') : done ? t(done as 'botflow.editor.savedNow') : record.changed && record.version > 0 ? t('botflow.editor.notPublished') : t('botflow.editor.allSaved');

  const panes: { id: Pane; label: string; badge?: string; tone?: 'crit' | 'warn' }[] = [
    { id: 'step', label: t('botflow.tab.step') },
    { id: 'settings', label: t('botflow.tab.settings') },
    { id: 'checks', label: t('botflow.tab.checks'), ...(errors ? { badge: format.number(errors), tone: 'crit' as const } : warnings ? { badge: format.number(warnings), tone: 'warn' as const } : {}) },
    { id: 'try', label: t('botflow.tab.try') },
    ...(allowed('bots.claude') ? [{ id: 'claude' as const, label: t('botflow.tab.claude') }] : []),
  ];

  return (
    <EditingProvider value={editing}>
      <div className="page bf-page">
        <header className="bf-head">
          <div className="bf-head-main">
            <Trail
              steps={[
                { label: t('bots.title'), href: '/bots' },
                { label: bot.name, href: `/bots/${bot.id}?tab=flows` },
              ]}
            />
            <div className="bf-title">
              <input className="bf-name" value={form.name} maxLength={80} size={Math.max(8, form.name.length)} aria-label={t('botflow.settings.name')} aria-invalid={!form.name.trim()} onChange={(event) => edit((now) => ({ ...now, name: event.target.value }), 'flowName')} />
              <span className="bf-chips">
                <FlowState flow={record} />
              </span>
            </div>
          </div>
          <div className="bf-actions">
            <span className={cn('bf-status', dirty && 'is-dirty')} role="status">
              {busy ? <Icon name="refresh" size={12} className="spin" /> : <Icon name={dirty ? 'edit' : 'check'} size={12} />}
              {status}
            </span>
            <span className="bf-tools-group">
              <button type="button" className="icon-btn" disabled={!canUndo} aria-label={t('botflow.editor.undo')} title={t('botflow.editor.undo')} onClick={undo}>
                <Icon name="undo" size={15} />
              </button>
              <button type="button" className="icon-btn" disabled={!canRedo} aria-label={t('botflow.editor.redo')} title={t('botflow.editor.redo')} onClick={redo}>
                <Icon name="redo" size={15} />
              </button>
            </span>
            {allowed('bots.claude') ? (
              <button type="button" className="btn btn-sm" title={t('botflow.claude.change')} onClick={() => setDialog('claude')}>
                <Icon name="assistant" size={14} />
                <span className="bf-hide">{t('botflow.claude.change')}</span>
              </button>
            ) : null}
            <button type="button" className="btn btn-sm" disabled={!dirty || busy || !form.name.trim()} onClick={onSave}>
              {t('botflow.editor.save')}
            </button>
            {!mayPublish ? null : canPublish ? (
              <button type="button" className="btn btn-sm btn-primary" disabled={busy || !form.name.trim()} onClick={() => (errors ? show('checks') : (setTurnOn(true), setDialog('publish')))}>
                {t('botflow.editor.publish')}
              </button>
            ) : record.enabled ? null : (
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={toggle}>
                {t('botflow.list.turnOn')}
              </button>
            )}
            <div className="menu" ref={menuRoot}>
              <button type="button" className="icon-btn bf-more" aria-haspopup="menu" aria-expanded={menu} aria-label={t('botflow.editor.more')} title={t('botflow.editor.more')} onClick={() => setMenu((value) => !value)}>
                <Icon name="more" size={18} />
              </button>
              {menu ? (
                <div className="menu-pop" role="menu" onClick={() => setMenu(false)}>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('share')}>
                    <Icon name="qr" size={15} />
                    {t('botflow.list.share')}
                  </button>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('sheet')}>
                    <Icon name="template" size={15} />
                    {t('botflow.sheet.title')}
                  </button>
                  <Link role="menuitem" className="menu-item" href={`/bots/${bot.id}/flows/${record.id}?view=runs`}>
                    <Icon name="activity" size={15} />
                    {t('botflow.run.title')}
                  </Link>
                  {allowed('bots.flows.secrets') ? (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('secrets')}>
                      <Icon name="key" size={15} />
                      {t('botflow.secrets.manage')}
                    </button>
                  ) : null}
                  <button type="button" role="menuitem" className="menu-item" onClick={() => downloadText(`${fileName(form.name)}.json`, flowFile([flowView, ...data.linked]), 'application/json')}>
                    <Icon name="download" size={15} />
                    {t(data.linked.length ? 'botflow.editor.exportLinked' : 'botflow.editor.export')}
                  </button>
                  {record.version > 0 && (record.changed || dirty) ? (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('restore')}>
                      <Icon name="undo" size={15} />
                      {t('botflow.editor.restore')}
                    </button>
                  ) : null}
                  {mayPublish ? (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('schedule')}>
                      <Icon name="calendar" size={15} />
                      {t('botflow.timing.menu')}
                    </button>
                  ) : null}
                  {record.version > 0 && record.enabled && mayPublish ? (
                    record.timing.pause ? (
                      <button type="button" role="menuitem" className="menu-item" disabled={busy} onClick={resume}>
                        <Icon name="play" size={15} />
                        {t('botflow.pause.resume')}
                      </button>
                    ) : (
                      <button type="button" role="menuitem" className="menu-item" onClick={() => setDialog('pause')}>
                        <Icon name="pause" size={15} />
                        {t('botflow.pause.menu')}
                      </button>
                    )
                  ) : null}
                  {record.version > 0 && record.enabled && mayPublish ? (
                    <button type="button" role="menuitem" className="menu-item" disabled={busy} onClick={toggle}>
                      <Icon name="stop" size={15} />
                      {t('botflow.list.turnOff')}
                    </button>
                  ) : null}
                  <button type="button" role="menuitem" className="menu-item is-danger" onClick={() => setDialog('delete')}>
                    <Icon name="trash" size={15} />
                    {t('common.delete')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        {offered ? (
          <Notice tone="warn">
            <span>{t(offered.revision < record.revision ? 'botflow.editor.foundOld' : 'botflow.editor.found', { ago: format.ago(offered.at) })}</span>{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                edit(() => offered.form);
                setDraftSeen(true);
              }}
            >
              {t('botflow.editor.useFound')}
            </button>
            {' · '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                dropDraft(record.id);
                setDraftSeen(true);
              }}
            >
              {t('botflow.editor.dropFound')}
            </button>
          </Notice>
        ) : null}
        {error ? (
          <Notice tone="crit">
            <span>{errorText(t, error)}</span>{' '}
            {error === 'botflow.error.changed' ? (
              <button type="button" className="link-button" disabled={busy} onClick={loadNewest}>
                {t('botflow.editor.loadNewest')}
              </button>
            ) : (
              <button type="button" className="link-button" onClick={() => setError(null)}>
                {t('common.close')}
              </button>
            )}
          </Notice>
        ) : null}
        <div className={cn('bf-body', open && 'is-open')}>
          <div className="bf-main">
            <div className="bf-switch segmented" role="group" aria-label={t('botflow.editor.view')}>
              {(['map', 'list'] as const).map((mode) => (
                <button key={mode} type="button" className={shown === mode ? 'is-on' : undefined} aria-pressed={shown === mode} onClick={() => setView(mode)}>
                  <Icon name={mode === 'map' ? 'split' : 'list'} size={13} />
                  {t(`botflow.editor.${mode}`)}
                </button>
              ))}
            </div>
            {shown === 'map' ? (
              <FlowCanvas
                definition={definition}
                flows={flowNames}
                selected={selected}
                edge={edge}
                current={pane === 'try' ? live : null}
                levels={levels}
                reach={data.reach}
                started={data.started}
                focus={focus}
                onSelect={select}
                onEdge={(key) => {
                  setEdge(key);
                  if (key) setSelected(null);
                }}
                onMove={(id, x, y) => define((now) => moveStep(now, id, x, y))}
                onConnect={(id, exit, to) => {
                  define((now) => connect(now, id, exit, to));
                  setEdge(null);
                }}
                onExit={(id, exit, at) => setPicking({ from: id, exit, at, targets: true })}
                onTidy={() => define(placeAll)}
                onAdd={add}
              />
            ) : (
              <FlowOutline definition={definition} flows={flowNames} selected={selected} current={pane === 'try' ? live : null} levels={levels} reach={data.reach} started={data.started} onSelect={openStep} onExit={(id, exit) => setPicking({ from: id, exit, at: null, targets: true })} onAdd={add} />
            )}
          </div>
          {overlay && open ? <button type="button" className="bf-scrim" aria-label={t('common.close')} onClick={() => setOpen(false)} /> : null}
          <aside className="bf-side" aria-label={t('botflow.editor.panel')} {...(overlay && !open ? { inert: true } : {})}>
            <div className="bf-tabs" role="tablist">
              {panes.map((item) => (
                <button key={item.id} type="button" role="tab" aria-selected={pane === item.id} className={cn('bf-tab', pane === item.id && 'is-on')} onClick={() => openPane(item.id)}>
                  <Icon name={PANE_ICON[item.id]} size={13} />
                  <span>{item.label}</span>
                  {item.badge ? <em className={`is-${item.tone}`}>{item.badge}</em> : null}
                </button>
              ))}
              <button type="button" className="icon-btn bf-side-close" aria-label={t('common.close')} onClick={() => setOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className={cn('bf-side-body', pane === 'try' && 'is-try', pane === 'claude' && 'is-claude')} role="tabpanel">
              {pane === 'step' ? (
                step ? (
                  <>
                    <div className={cn('bf-step-head', `is-${KIND_TONE[step.kind]}`)}>
                      <span className="bf-node-icon">
                        <Icon name={KIND_ICON[step.kind]} size={16} />
                      </span>
                      <span className="bf-node-text">
                        <strong>{stepName(step, t)}</strong>
                        <small>{t(`botflow.kindHint.${step.kind}`)}</small>
                      </span>
                      <span className="row">
                        <button type="button" className="icon-btn" aria-label={t('botflow.editor.tryFrom')} title={t('botflow.editor.tryFrom')} onClick={() => tryFrom(step.id)}>
                          <Icon name="play" size={14} />
                        </button>
                        <button type="button" className="icon-btn" aria-label={t('botflow.editor.duplicate')} title={t('botflow.editor.duplicate')} onClick={() => duplicate(step.id)}>
                          <Icon name="copy" size={14} />
                        </button>
                        <button type="button" className="icon-btn" aria-label={t('botflow.editor.remove')} title={t('botflow.editor.remove')} onClick={() => remove(step.id)}>
                          <Icon name="trash" size={14} />
                        </button>
                      </span>
                    </div>
                    {issues.some((issue) => issue.step === step.id) ? <IssueList compact issues={issues.filter((issue) => issue.step === step.id)} definition={definition} /> : null}
                    <StepForm key={step.id} step={step} change={(patch, tag) => define((now) => patchStep(now, step.id, patch), tag ? `${step.id}:${tag}` : null)} onSheet={() => setDialog('sheet')} />
                    {definition.start === step.id ? null : (
                      <button type="button" className="link-button small" onClick={() => define((now) => ({ ...now, start: step.id }))}>
                        {t('botflow.editor.makeStart')}
                      </button>
                    )}
                    <StepPreview step={step} flow={flowView} bot={bot} locale={talks} />
                  </>
                ) : (
                  <div className="bf-clean">
                    <Icon name="edit" size={20} />
                    <b>{t('botflow.editor.pickStep')}</b>
                    <p className="small muted">{t('botflow.editor.pickStepText')}</p>
                    <button type="button" className="btn btn-sm btn-primary" onClick={add}>
                      <Icon name="plus" size={14} />
                      {t('botflow.canvas.add')}
                    </button>
                  </div>
                )
              ) : null}
              {pane === 'settings' ? (
                <SettingsForm
                  form={form}
                  onForm={(patch, tag) => edit((now) => ({ ...now, ...patch }), tag)}
                  onSettings={(patch: Partial<FlowSettings>, tag) => define((now) => ({ ...now, settings: { ...now.settings, ...patch } }), tag ? `settings:${tag}` : null)}
                  onStart={(id) => define((now) => ({ ...now, start: id }))}
                />
              ) : null}
              {pane === 'checks' ? <FlowChecks issues={issues} definition={definition} onOpen={(id) => (id ? openStep(id) : show('settings'))} /> : null}
              {trial ? (
                <div hidden={pane !== 'try'} className="bf-sim-keep">
                  <TryDesk bot={bot} locale={talks} names={tried} own={flowView} dirty={dirty} linked={data.linked} secrets={data.secrets} setup={setup} begin={trial} onStep={setLive} />
                </div>
              ) : null}
              {advised ? (
                <div hidden={pane !== 'claude'} className="bf-sim-keep">
                  <AdvisorPane botId={bot.id} flowId={record.id} form={form} locale={talks} hold={holdAdvice} onApplyFlow={(next) => (edit(() => next), setSelected(null))} onStep={onAdvice} />
                </div>
              ) : null}
            </div>
          </aside>
        </div>
        <div className="bf-dock" role="group" aria-label={t('botflow.editor.panel')}>
          {panes.map((item) => (
            <button key={item.id} type="button" onClick={() => openPane(item.id)}>
              <Icon name={PANE_ICON[item.id]} size={16} />
              <span>{item.label}</span>
              {item.badge ? <em className={`is-${item.tone}`}>{item.badge}</em> : null}
            </button>
          ))}
        </div>
      </div>

      <StepPicker
        open={picking !== null}
        title={pickingTitle}
        definition={definition}
        current={pickingExit?.to}
        targets={Boolean(picking?.targets && pickingExit)}
        onKind={(kind) => picking && place(picking, kind)}
        onTarget={(to) => {
          if (picking?.from && picking.exit) {
            const { from: id, exit } = picking;
            define((now) => connect(now, id, exit, to));
          }
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
      <TemplateSheets open={dialog === 'sheet'} form={form} base={setup.base} onClose={() => setDialog(null)} />
      <ShareFlow open={dialog === 'share'} name={form.name} words={definition.settings.words} numbers={setup.numbers} live={record.enabled && record.version > 0} onClose={() => setDialog(null)} />
      {dialog === 'schedule' ? <FlowSchedule botId={bot.id} flow={{ ...record, name: form.name }} timeZone={bot.timeZone} onSaved={(timing) => retimed(timing, 'botflow.timing.saved')} onClose={() => setDialog(null)} /> : null}
      {dialog === 'pause' ? <FlowPauseDialog botId={bot.id} flow={{ ...record, name: form.name }} timeZone={bot.timeZone} onSaved={(timing) => retimed(timing, 'botflow.pause.done')} onClose={() => setDialog(null)} /> : null}
      <FlowSecrets open={dialog === 'secrets'} botId={bot.id} secrets={data.secrets.map((name) => ({ name, updatedAt: null }))} onClose={() => setDialog(null)} />
      {dialog === 'claude' ? <ClaudeEdit botId={bot.id} flowId={record.id} form={form} bot={bot} problem={problem} locale={talks} onApply={(next) => (edit(() => next), setSelected(null), setDialog(null))} onClose={() => setDialog(null)} /> : null}
      <Modal
        open={dialog === 'publish'}
        onClose={() => setDialog(null)}
        title={t('botflow.publish.title', { name: form.name })}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => publish(record.enabled || turnOn)}>
              {busy ? <Icon name="refresh" size={14} className="spin" /> : null}
              {t('botflow.editor.publish')}
            </button>
          </>
        }
      >
        <div className="stack">
          <p>{t(record.version > 0 ? 'botflow.publish.again' : 'botflow.publish.first')}</p>
          {record.enabled ? null : (
            <label className="check bf-check">
              <input type="checkbox" checked={turnOn} onChange={(event) => setTurnOn(event.target.checked)} />
              <span>
                {t('botflow.publish.turnOn')}
                <small>{t('botflow.publish.turnOnHint')}</small>
              </span>
            </label>
          )}
          {setup.numbers.length ? null : <Notice tone="warn">{t('botflow.list.noNumber')}</Notice>}
          {bot.enabled ? null : <Notice tone="warn">{t('botflow.publish.botOff')}</Notice>}
          {warnings ? (
            <>
              <p className="small muted">{t('botflow.publish.warnings', { count: warnings })}</p>
              <IssueList issues={issues.filter((issue) => issue.level === 'warn')} definition={definition} />
            </>
          ) : null}
        </div>
      </Modal>
      <Modal
        open={dialog === 'restore' || dialog === 'delete'}
        onClose={() => setDialog(null)}
        title={dialog === 'delete' ? t('botflow.list.deleteTitle', { name: form.name }) : t('botflow.editor.restoreTitle')}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={dialog === 'delete' ? destroy : restore}>
              {dialog === 'delete' ? t('common.delete') : t('botflow.editor.restore')}
            </button>
          </>
        }
      >
        <p>{t(dialog === 'delete' ? 'botflow.list.deleteBody' : 'botflow.editor.restoreBody', { version: format.number(record.version) })}</p>
      </Modal>
    </EditingProvider>
  );
}
