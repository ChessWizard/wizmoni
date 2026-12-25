'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RemoteCommand } from '@/core/remote/model';
import { askedInShort } from '@/core/remote/model';
import { MACHINE_SERVICE } from '@/core/remote/drafts';
import type { ConsoleAnswer, RemoteLogEntry, RemoteTask } from '@/services/remote/agent';
import type { RemoteLinkView, RemoteServerView } from '@/services/remote/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { addRemoteResourcesAction, remoteCommandAction, remoteConsoleAction, remoteConsoleResultAction, remoteLogAction, remoteTaskAction } from '../remote-actions';
import type { Failure } from './onprem-bits';
import { Problem, useRun, useWhen } from './onprem-bits';

const TASK_EVERY_MS = 2000;
const TASK_MISSES = 5;

export function AddResourcesDialog({ projectId, server, link, onClose, onDone }: { projectId: string; server: RemoteServerView; link: RemoteLinkView; onClose: () => void; onDone: (count: number) => void }) {
  const t = useTranslator();
  const [names] = useState(link.missing);
  const [picked, setPicked] = useState<string[]>(link.missing);
  const { pending, failure, run } = useRun();
  const byName = new Map(link.services.map((service) => [service.name, service]));
  return (
    <Modal open onClose={onClose} title={t('remote.add.title', { server: server.name })} footer={<DialogButtons form="op-remote-add" onCancel={onClose} pending={pending} disabled={!picked.length} icon="plus" label={t('remote.add.submit', { count: picked.length })} />}>
      <form
        id="op-remote-add"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => addRemoteResourcesAction(projectId, server.id, picked),
            (outcome) => onDone(outcome.count),
          );
        }}
      >
        <p className="small muted">{t('remote.add.body')}</p>
        <ul className="env-picks">
          {names.map((name) => {
            const service = byName.get(name);
            return (
              <li key={name}>
                <label className="check">
                  <input type="checkbox" checked={picked.includes(name)} onChange={(event) => setPicked((current) => (event.target.checked ? [...current, name] : current.filter((item) => item !== name)))} />
                  <span className="break">{name === MACHINE_SERVICE ? t('remote.add.machine') : service?.title || name}</span>
                  <span className="xs muted">{name === MACHINE_SERVICE ? t('kind.machine') : service ? t(`remote.type.${service.type}`) : ''}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

function useTask(projectId: string, serverId: string, id: string | null): { task: RemoteTask | null; failure: Failure | null } {
  const [seen, setSeen] = useState<{ id: string; task: RemoteTask | null; failure: Failure | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let over = false;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = async () => {
      const outcome = await remoteTaskAction(projectId, serverId, id).catch((error: unknown): Failure => ({ error: 'remote.error.lost', detail: error instanceof Error ? error.message : String(error) }));
      if (over) return;
      if ('error' in outcome) {
        misses += 1;
        if (misses >= TASK_MISSES) {
          setSeen((current) => ({ id, task: current?.id === id ? current.task : null, failure: outcome }));
          return;
        }
      } else {
        misses = 0;
        setSeen({ id, task: outcome, failure: null });
        if (outcome.state === 'done' || outcome.state === 'failed') return;
      }
      timer = setTimeout(() => void look(), TASK_EVERY_MS);
    };
    void look();
    return () => {
      over = true;
      if (timer) clearTimeout(timer);
    };
  }, [projectId, serverId, id]);
  return seen && seen.id === id ? { task: seen.task, failure: seen.failure } : { task: null, failure: null };
}

function Output({ text }: { text: string }) {
  const t = useTranslator();
  return text.trim() ? <pre className="code op-output">{text}</pre> : <p className="small muted">{t('remote.output.none')}</p>;
}

function TaskOutcome({ task, failure }: { task: RemoteTask | null; failure: Failure | null }) {
  const t = useTranslator();
  const state = task?.state ?? 'waiting';
  const busy = !failure && (state === 'waiting' || state === 'running');
  return (
    <div className="stack" aria-live="polite">
      <div className="row wrap">
        <Chip tone={state === 'done' ? 'ok' : state === 'failed' ? 'crit' : 'accent'}>
          {busy ? <Icon name="refresh" size={11} className="spin" /> : null}
          {t(`remote.task.${state}`)}
        </Chip>
        {state === 'failed' ? <span className="xs muted">{t('remote.output.code', { code: task?.code ?? 0 })}</span> : null}
      </div>
      {busy ? <p className="xs muted">{t('remote.task.hint')}</p> : null}
      {task && (task.output || !busy) ? <Output text={task.output} /> : null}
      <Problem failure={failure} />
    </div>
  );
}

export function CommandDialog({ projectId, server, commands, onClose }: { projectId: string; server: RemoteServerView; commands: RemoteCommand[]; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(commands[0]?.name ?? '');
  const [args, setArgs] = useState<string[]>([]);
  const [task, setTask] = useState<string | null>(null);
  const { pending, failure, run } = useRun();
  const command = commands.find((item) => item.name === name) ?? null;
  const watched = useTask(projectId, server.id, task);
  const values = command ? command.args.map((_, index) => args[index] ?? '') : [];
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t('remote.command.title', { server: server.name })}
      footer={
        task ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setTask(null)}>
              {t('remote.command.again')}
            </button>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              {t('common.close')}
            </button>
          </>
        ) : (
          <DialogButtons form="op-remote-command" onCancel={onClose} pending={pending} disabled={!command || values.some((value) => !value.trim())} icon="play" label={t('remote.command.run')} />
        )
      }
    >
      {task ? (
        <TaskOutcome task={watched.task} failure={watched.failure} />
      ) : (
        <form
          id="op-remote-command"
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            run(
              () => remoteCommandAction(projectId, server.id, { name, args: values.map((value) => value.trim()) }),
              (outcome) => setTask(outcome.id),
            );
          }}
        >
          <p className="small muted">{t('remote.command.body')}</p>
          <div className="field">
            <label htmlFor="op-remote-command-name">{t('remote.command.name')}</label>
            <SelectBox
              id="op-remote-command-name"
              className="select"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setArgs([]);
              }}
            >
              {commands.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.title || item.name}
                </option>
              ))}
            </SelectBox>
            {command?.note ? <span className="xs muted">{command.note}</span> : null}
          </div>
          {command?.args.map((arg, index) => (
            <div key={`${command.name}-${arg.name}-${index}`} className="field">
              <label htmlFor={`op-remote-arg-${index}`}>{arg.name}</label>
              <input
                id={`op-remote-arg-${index}`}
                className="input mono"
                value={values[index]}
                maxLength={300}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) =>
                  setArgs((current) => {
                    const next = [...current];
                    next[index] = event.target.value;
                    return next;
                  })
                }
              />
              {arg.hint ? <span className="xs muted">{arg.hint}</span> : null}
            </div>
          ))}
          <Problem failure={failure} />
        </form>
      )}
    </Modal>
  );
}

const SECONDS = ['30', '60', '300'] as const;

export function ConsoleDialog({ projectId, server, link, onClose }: { projectId: string; server: RemoteServerView; link: RemoteLinkView; onClose: () => void }) {
  const t = useTranslator();
  const containers = link.services.filter((service) => service.container && service.state === 'running');
  const [service, setService] = useState(containers[0]?.name ?? '');
  const [command, setCommand] = useState('');
  const [seconds, setSeconds] = useState<(typeof SECONDS)[number]>('60');
  const [answer, setAnswer] = useState<ConsoleAnswer | null>(null);
  const { pending, failure, run } = useRun();
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const execute = async (): Promise<Failure | ConsoleAnswer> => {
    let outcome = await remoteConsoleAction(projectId, server.id, { service, command: command.trim(), timeoutSec: Number(seconds) as 30 | 60 | 300 });
    while ('run' in outcome) outcome = gone.current ? { error: 'remote.error.lost' } : await remoteConsoleResultAction(projectId, outcome.run);
    return outcome;
  };
  return (
    <Modal open size="lg" onClose={onClose} title={t('remote.console.titleOn', { server: server.name })} footer={<DialogButtons form="op-remote-console" onCancel={onClose} pending={pending} disabled={!service || !command.trim()} icon="play" label={t('remote.console.run')} />}>
      <form
        id="op-remote-console"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          setAnswer(null);
          run(execute, setAnswer);
        }}
      >
        <Notice tone="warn">{t('remote.console.body')}</Notice>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="op-remote-container">{t('remote.console.container')}</label>
            <SelectBox id="op-remote-container" className="select" value={service} onChange={(event) => setService(event.target.value)}>
              {containers.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.title || item.name}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <span className="label">{t('remote.console.limit')}</span>
            <Segmented value={seconds} options={SECONDS.map((value) => ({ value, label: t(`remote.console.seconds.${value}`) }))} onChange={setSeconds} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="op-remote-text">{t('remote.console.command')}</label>
          <textarea id="op-remote-text" className="textarea mono" rows={3} maxLength={8000} value={command} spellCheck={false} autoComplete="off" onChange={(event) => setCommand(event.target.value)} />
          <span className="xs muted">{t('remote.console.commandHint')}</span>
        </div>
        <Problem failure={failure} />
        {answer ? (
          <div className="stack" aria-live="polite">
            <div className="row wrap">
              <Chip tone={answer.late ? 'warn' : answer.code === 0 ? 'ok' : 'crit'}>{answer.late ? t('remote.console.late') : t('remote.output.code', { code: answer.code ?? 0 })}</Chip>
              {answer.cut ? <Chip tone="warn">{t('remote.output.cut')}</Chip> : null}
            </div>
            <Output text={[answer.stdout, answer.stderr].filter(Boolean).join('\n')} />
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function RemoteLogDialog({ projectId, server, onClose }: { projectId: string; server: RemoteServerView; onClose: () => void }) {
  const t = useTranslator();
  const when = useWhen();
  const format = useFormat();
  const [entries, setEntries] = useState<RemoteLogEntry[] | null>(null);
  const { pending, failure, run } = useRun();
  const load = useCallback(() => run(() => remoteLogAction(projectId, server.id), (outcome) => setEntries(outcome.entries)), [projectId, run, server.id]);
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    load();
  }, [load]);
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={t('remote.log.title', { server: server.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={load}>
            <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
            {t('common.refresh')}
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('remote.log.body')}</p>
        <Problem failure={failure} />
        {entries && !entries.length ? <Empty title={t('remote.log.none')} /> : null}
        {entries?.length ? (
          <ul className="op-log">
            {entries.map((entry, index) => (
              <li key={`${entry.at}-${index}`} data-refused={entry.refused ? true : undefined}>
                <div className="row wrap">
                  <span className="xs muted">{when(Date.parse(entry.at))}</span>
                  <strong className="small break">{entry.by && entry.by !== 'automatic' ? entry.by : t('remote.log.automatic')}</strong>
                  {entry.assistant ? <Chip tone="accent">{t('remote.log.assistant')}</Chip> : null}
                  <Chip>{entry.service}</Chip>
                  {entry.refused ? <Chip tone="crit">{t('remote.log.refused')}</Chip> : null}
                  {entry.bytes ? <span className="xs muted">{format.bytes(entry.bytes)}</span> : null}
                  {entry.count && entry.count > 1 ? <span className="xs muted">{t('remote.log.times', { count: entry.count })}</span> : null}
                  {entry.daily ? <span className="xs muted">{t('remote.log.daily')}</span> : null}
                </div>
                {entry.refused ? <p className="small break">{entry.refused}</p> : null}
                {entry.asked?.length ? <pre className="code op-output">{askedInShort(entry.asked).join('\n')}</pre> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}
