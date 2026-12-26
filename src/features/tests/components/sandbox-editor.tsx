'use client';

import { useMemo, useState, useTransition } from 'react';
import type { SandboxEnv, SandboxService } from '@/core/agent/sandbox';
import { SANDBOX_KINDS, SANDBOX_LIMITS, specFingerprint } from '@/core/agent/sandbox';
import type { ProtocolKind } from '@/core/tests/generate';
import { PROTOCOL_KINDS } from '@/core/tests/generate';
import type { ScenarioSettings } from '@/core/tests/model';
import type { Note } from '@/core/tests/sandbox';
import { DEFAULT_PORTS, READY_PORT, checkSpec, officialImage, placeholdersOf, serviceName } from '@/core/tests/sandbox';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { draftSandboxAction, sandboxReadinessAction } from '../actions';
import { errorText, noteText } from './shared';

type Spec = NonNullable<ScenarioSettings['sandbox']>;

const ENV_FILE = '~/.wizmoni-agent/sandbox.env';

function numbers(text: string): number[] {
  return text
    .split(',')
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((value) => Number.isInteger(value) && value > 0 && value < 65_536);
}

function PortsInput({ ports, onCommit }: { ports: number[]; onCommit: (ports: number[]) => void }) {
  const t = useTranslator();
  const [text, setText] = useState(ports.join(', '));
  return <input className="input mono" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => onCommit(numbers(text).slice(0, SANDBOX_LIMITS.ports))} placeholder="8080" aria-label={t('tests.sandbox.ports')} />;
}

function ArgsInput({ args, onCommit }: { args: string[]; onCommit: (args: string[]) => void }) {
  const t = useTranslator();
  const [text, setText] = useState(args.join('\n'));
  return (
    <textarea
      className="input mono"
      rows={2}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() =>
        onCommit(
          text
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, SANDBOX_LIMITS.args),
        )
      }
      placeholder="--jetstream"
      aria-label={t('tests.sandbox.args')}
    />
  );
}

function ServiceCard({ service, onChange, onRemove }: { service: SandboxService; onChange: (service: SandboxService) => void; onRemove: (() => void) | null }) {
  const t = useTranslator();
  const set = (patch: Partial<SandboxService>) => onChange({ ...service, ...patch });
  const setEnv = (index: number, patch: Partial<SandboxEnv>) => set({ env: service.env.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  return (
    <div className="step-card">
      <div className="row spread wrap" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 6 }}>
          <b className="mono small">{service.name}</b>
          <Chip tone={service.role === 'primary' ? 'accent' : 'muted'}>{t(`tests.sandbox.role.${service.role}` as MessageKey)}</Chip>
        </div>
        {onRemove ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove}>
            <Icon name="trash" size={13} />
            {t('common.remove')}
          </button>
        ) : null}
      </div>
      <div className="form-grid">
        <div className="field">
          <span className="label">{t('tests.sandbox.name')}</span>
          <input className="input mono" value={service.name} onChange={(event) => set({ name: event.target.value })} maxLength={31} />
        </div>
        <div className="field">
          <span className="label">{t('tests.sandbox.kind')}</span>
          <SelectBox className="select" value={service.kind} onChange={(event) => set({ kind: event.target.value as SandboxService['kind'] })}>
            {SANDBOX_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kind.${kind}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field full">
          <span className="label">{t('tests.sandbox.image')}</span>
          <input className="input mono" value={service.image} onChange={(event) => set({ image: event.target.value })} placeholder="registry.example.com/orders-api:1.4.2" />
        </div>
        <div className="field">
          <span className="label">{t('tests.sandbox.ports')}</span>
          <PortsInput key={service.ports.join('|')} ports={service.ports} onCommit={(ports) => set({ ports, ready: { ...service.ready, port: service.ready.port !== null && ports.includes(service.ready.port) ? service.ready.port : (ports[0] ?? null) } })} />
        </div>
        <div className="field">
          <span className="label">{t('tests.sandbox.memory')}</span>
          <input className="input" type="number" min={SANDBOX_LIMITS.memoryMb.min} max={SANDBOX_LIMITS.memoryMb.max} value={service.memoryMb} onChange={(event) => set({ memoryMb: Number(event.target.value) || SANDBOX_LIMITS.memoryMb.min })} />
        </div>
        <div className="field">
          <span className="label">{t('tests.sandbox.readyPort')}</span>
          <SelectBox className="select" value={service.ready.port ?? ''} onChange={(event) => set({ ready: { ...service.ready, port: event.target.value ? Number(event.target.value) : null, path: event.target.value ? service.ready.path : '' } })}>
            <option value="">{t('tests.sandbox.readyNone')}</option>
            {service.ports.map((port) => (
              <option key={port} value={port}>
                {port}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <span className="label">{t('tests.sandbox.readyPath')}</span>
          <input className="input mono" value={service.ready.path} disabled={service.ready.port === null} onChange={(event) => set({ ready: { ...service.ready, path: event.target.value } })} placeholder="/health" />
        </div>
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="label">{t('tests.sandbox.env')}</span>
        {service.env.map((entry, index) => (
          <div key={index} className="row wrap" style={{ gap: 6 }}>
            <input className="input mono" style={{ width: 200 }} value={entry.name} onChange={(event) => setEnv(index, { name: event.target.value })} placeholder="LOG_LEVEL" aria-label={t('tests.sandbox.envName')} />
            <input className="input mono" style={{ flex: 1, minWidth: 140 }} value={entry.placeholder ? '' : entry.value} disabled={entry.placeholder} onChange={(event) => setEnv(index, { value: event.target.value })} placeholder={entry.placeholder ? t('tests.sandbox.fromFile') : 'debug'} aria-label={t('tests.sandbox.envValue')} />
            <label className="check xs">
              <input type="checkbox" checked={entry.placeholder} onChange={(event) => setEnv(index, { placeholder: event.target.checked, value: event.target.checked ? '' : entry.value })} />
              {t('tests.sandbox.placeholder')}
            </label>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ env: service.env.filter((_, at) => at !== index) })} aria-label={t('common.remove')}>
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={service.env.length >= SANDBOX_LIMITS.env} onClick={() => set({ env: [...service.env, { name: '', value: '', placeholder: false }] })}>
          <Icon name="plus" size={13} />
          {t('tests.sandbox.addEnv')}
        </button>
        <span className="hint">{t('tests.sandbox.envHint', { file: ENV_FILE })}</span>
      </div>
      <div className="field">
        <span className="label">{t('tests.sandbox.args')}</span>
        <ArgsInput key={service.args.join('\n')} args={service.args} onCommit={(args) => set({ args })} />
      </div>
    </div>
  );
}

export function SandboxEditor({ project, resourceId, spec, onChange }: { project: { id: string }; resourceId: string | null; spec: Spec | null; onChange: (spec: Spec | null) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [notes, setNotes] = useState<Note[]>([]);
  const [readiness, setReadiness] = useState<{ agent: string | null; reasons: Note[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dependency, setDependency] = useState<ProtocolKind>('postgres');
  const [pending, start] = useTransition();
  const checked = useMemo(() => (spec ? checkSpec(spec) : null), [spec]);
  const fingerprint = checked?.ok ? specFingerprint(checked.spec) : null;
  const placeholders = checked?.ok ? placeholdersOf(checked.spec) : [];

  const build = () =>
    start(async () => {
      if (!resourceId) return;
      setError(null);
      setReadiness(null);
      const result = await draftSandboxAction(project.id, resourceId);
      if ('error' in result) setError(result.error);
      else {
        onChange(result.spec as Spec);
        setNotes(result.notes);
      }
    });

  const check = () =>
    start(async () => {
      setError(null);
      const result = await sandboxReadinessAction(project.id, spec);
      setReadiness({ agent: result.agent, reasons: result.reasons });
    });

  const addDependency = () => {
    if (!spec) return;
    const taken = new Set(spec.services.map((service) => service.name));
    const service: SandboxService = {
      name: serviceName(dependency, taken),
      role: 'dependency',
      kind: dependency,
      image: officialImage(dependency, null).image,
      ports: DEFAULT_PORTS[dependency],
      env: dependency === 'postgres' ? [{ name: 'POSTGRES_HOST_AUTH_METHOD', value: 'trust', placeholder: false }] : dependency === 'clickhouse' ? [{ name: 'CLICKHOUSE_SKIP_USER_SETUP', value: '1', placeholder: false }] : [],
      args: [],
      memoryMb: dependency === 'clickhouse' ? 2048 : 512,
      ready: { port: READY_PORT[dependency], path: dependency === 'clickhouse' ? '/ping' : '' },
    };
    onChange({ ...spec, services: [...spec.services, service] });
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="small muted">{t('tests.sandbox.lede')}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={pending || !resourceId || !allowed('tests.scenarios.manage')} onClick={build}>
          <Icon name={pending ? 'refresh' : 'layers'} size={14} className={pending ? 'spin' : undefined} />
          {t('tests.sandbox.build')}
        </button>
        {spec ? (
          <button type="button" className="btn btn-sm" disabled={pending} onClick={check}>
            <Icon name="terminal" size={14} />
            {t('tests.sandbox.check')}
          </button>
        ) : null}
        {spec ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>
            <Icon name="trash" size={14} />
            {t('tests.sandbox.clear')}
          </button>
        ) : null}
      </div>
      {!resourceId ? <span className="hint">{t('tests.sandbox.needsResource')}</span> : null}
      {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
      {notes.length ? (
        <Notice tone="info">
          <ul className="stack" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
            {notes.map((note, index) => (
              <li key={index}>{noteText(t, note)}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {readiness ? (
        readiness.reasons.length ? (
          <Notice tone="warn">
            <ul className="stack" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
              {readiness.reasons.map((note, index) => (
                <li key={index}>{noteText(t, note)}</li>
              ))}
            </ul>
          </Notice>
        ) : (
          <Notice tone="ok">{t('tests.sandbox.ready', { agent: readiness.agent ?? '' })}</Notice>
        )
      ) : null}
      {!spec ? (
        <p className="small faint">{t('tests.sandbox.none')}</p>
      ) : (
        <>
          {spec.services.map((service, index) => (
            <ServiceCard
              key={index}
              service={service}
              onChange={(next) => onChange({ ...spec, services: spec.services.map((item, at) => (at === index ? next : item)) })}
              onRemove={service.role === 'primary' ? null : () => onChange({ ...spec, services: spec.services.filter((_, at) => at !== index) })}
            />
          ))}
          {spec.services.length < SANDBOX_LIMITS.services ? (
            <div className="row wrap" style={{ gap: 6 }}>
              <SelectBox className="select input-sm" value={dependency} onChange={(event) => setDependency(event.target.value as ProtocolKind)} aria-label={t('tests.sandbox.kind')}>
                {PROTOCOL_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`kind.${kind}` as MessageKey)}
                  </option>
                ))}
              </SelectBox>
              <button type="button" className="btn btn-sm btn-ghost" onClick={addDependency}>
                <Icon name="plus" size={13} />
                {t('tests.sandbox.addDependency')}
              </button>
            </div>
          ) : null}
          {checked && !checked.ok ? <Notice tone="crit">{errorText(t, checked.error)}</Notice> : null}
          {fingerprint ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="xs faint">{t('tests.sandbox.fingerprint')}</span>
              <code className="xs">{fingerprint}</code>
            </div>
          ) : null}
          {placeholders.length ? <Notice tone="info">{t('tests.sandbox.placeholders', { file: ENV_FILE, names: placeholders.join(', ') })}</Notice> : null}
        </>
      )}
    </div>
  );
}
