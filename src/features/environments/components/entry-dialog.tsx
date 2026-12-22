'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { guessType, valueWarnings } from '@/core/environments/classify';
import type { GenerateStyle } from '@/core/environments/generate';
import { GENERATE_STYLES, bytesNeeded, formatRandom } from '@/core/environments/generate';
import type { EntryType } from '@/core/environments/model';
import { ENTRY_TYPES, KEY_PATTERN, MAX_VALUE_BYTES, ROTATE_DAYS, TYPE_GUIDE, byteLength, kindOf } from '@/core/environments/model';
import type { EntryView, EnvironmentView, EnvironmentsData, VersionView } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { entryHistoryAction, retireVersionAction, revealValueAction } from '../actions';
import type { Flash } from './env-bits';
import { ApprovalFields, ErrorLine, SubmitButton, TYPE_ICON, TargetMark, useChange } from './env-bits';

const LENGTHS: Record<GenerateStyle, readonly number[]> = { password: [16, 24, 32, 48], hex: [16, 32, 64], base64: [16, 32, 64], base64url: [16, 32, 64] };
const REVEAL_MS = 30_000;

function Generator({ type, onValue }: { type: EntryType; onValue: (value: string) => void }) {
  const t = useTranslator();
  const [style, setStyle] = useState<GenerateStyle>(type === 'signing' ? 'base64url' : 'password');
  const [length, setLength] = useState(32);
  const make = () => {
    let out = '';
    while (out.length < (style === 'password' ? length : 1)) out = formatRandom(crypto.getRandomValues(new Uint8Array(bytesNeeded(style, length))), style, length);
    onValue(out);
  };
  return (
    <div className="env-generator">
      <SelectBox
        className="select select-sm"
        aria-label={t('env.generate.style')}
        value={style}
        onChange={(event) => {
          const next = event.target.value as GenerateStyle;
          setStyle(next);
          if (!LENGTHS[next].includes(length)) setLength(32);
        }}
      >
        {GENERATE_STYLES.map((item) => (
          <option key={item} value={item}>
            {t(`env.generate.${item}`)}
          </option>
        ))}
      </SelectBox>
      <SelectBox className="select select-sm" aria-label={t('env.generate.length')} value={String(length)} onChange={(event) => setLength(Number(event.target.value))}>
        {LENGTHS[style].map((item) => (
          <option key={item} value={item}>
            {style === 'password' ? t('env.generate.characters', { count: item }) : t('env.generate.bytes', { count: item })}
          </option>
        ))}
      </SelectBox>
      <button type="button" className="btn btn-sm" onClick={make}>
        <Icon name="zap" size={14} />
        {t('env.generate.make')}
      </button>
    </div>
  );
}

function Reveal({ data, environment, entry }: { data: EnvironmentsData; environment: EnvironmentView; entry: EntryView }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [value, setValue] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(() => setValue(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [value]);
  const show = () =>
    start(async () => {
      setFailure(null);
      const outcome = await revealValueAction(data.project.id, environment.id, entry.id, null, password);
      setPassword('');
      if ('error' in outcome) setFailure(outcome);
      else {
        setValue(outcome.value);
        setOpen(false);
      }
    });
  if (value !== null) {
    return (
      <div className="env-revealed">
        <pre className="code">{value}</pre>
        <div className="row wrap">
          <CopyButton text={value} />
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setValue(null)}>
            <Icon name="eyeOff" size={14} />
            {t('env.reveal.hide')}
          </button>
          <span className="xs muted">{t('env.reveal.soon')}</span>
        </div>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <Icon name="eye" size={14} />
        {t('env.reveal.open')}
      </button>
    );
  }
  return (
    <form
      className="env-reveal"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (password) show();
      }}
    >
      <label className="small" htmlFor="env-reveal-password">
        {t('env.reveal.password')}
      </label>
      <div className="row">
        <PasswordInput id="env-reveal-password" className="input input-sm grow" value={password} autoFocus autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={!password || pending}>
          {t('env.reveal.show')}
        </button>
      </div>
      <span className="xs muted">{t('env.reveal.audited')}</span>
      <ErrorLine {...(failure ?? { error: null })} />
    </form>
  );
}

function History({ data, environment, entry, canWrite, onRestore }: { data: EnvironmentsData; environment: EnvironmentView; entry: EntryView; canWrite: boolean; onRestore: (version: number) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void entryHistoryAction(data.project.id, environment.id, entry.id).then((outcome) => {
      if (!live) return;
      if ('error' in outcome) setFailure(outcome);
      else setVersions(outcome.versions);
    });
    return () => {
      live = false;
    };
  }, [data.project.id, environment.id, entry.id, entry.version]);
  const erase = (version: number) =>
    start(async () => {
      setFailure(null);
      const outcome = await retireVersionAction(data.project.id, environment.id, entry.id, version);
      setAsking(null);
      if ('error' in outcome) setFailure(outcome);
      else setVersions((current) => current?.map((item) => (item.version === version ? { ...item, retiredAt: data.at, value: null } : item)) ?? null);
    });
  const canErase = entry.kind === 'secret' ? data.rights.secretsConfigure && data.rights.configure : data.rights.configure;
  return (
    <div className="env-history">
      <h4>{t('env.history.title')}</h4>
      <ErrorLine {...(failure ?? { error: null })} />
      {versions === null && !failure ? <p className="small muted">{t('common.loading')}</p> : null}
      <ul>
        {versions?.map((version) => (
          <li key={version.version} className={cn(version.retiredAt !== null && 'is-off')}>
            <span className="env-version">v{version.version}</span>
            <span className="env-version-text">
              <span className="small">
                {format.dateTime(version.createdAt)}
                {version.createdBy ? ` · ${version.createdBy}` : ''}
              </span>
              {version.value !== null ? <code className="xs trunc">{version.value || t('env.value.empty')}</code> : version.retiredAt !== null ? <span className="xs muted">{t('env.history.erased')}</span> : version.store ? <span className="xs muted">{t('env.history.stored', { store: version.store })}</span> : null}
            </span>
            {version.current ? <Chip tone="ok">{t('env.history.current')}</Chip> : null}
            {!version.current && version.retiredAt === null && canWrite ? (
              <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => onRestore(version.version)}>
                {t('env.history.restore')}
              </button>
            ) : null}
            {!version.current && version.retiredAt === null && canErase ? (
              asking === version.version ? (
                <button type="button" className="btn btn-sm btn-danger" disabled={pending} onClick={() => erase(version.version)}>
                  {t('env.history.eraseSure')}
                </button>
              ) : (
                <button type="button" className="icon-btn" aria-label={t('env.history.erase')} title={t('env.history.erase')} onClick={() => setAsking(version.version)}>
                  <Icon name="trash" size={14} />
                </button>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Guide({ type }: { type: EntryType }) {
  const t = useTranslator();
  return (
    <aside className="env-guide">
      <h4>
        <Icon name={TYPE_ICON[type]} size={15} />
        {t(`env.guide.${type}.title`)}
      </h4>
      <p className="small">{t(`env.guide.${type}.what`)}</p>
      <div className="eyebrow">{t('env.guide.where')}</div>
      <p className="small muted">{t(`env.guide.${type}.where`)}</p>
      <div className="eyebrow">{t('env.guide.change')}</div>
      <ol className="small muted">
        {([1, 2, 3] as const).map((step) => (
          <li key={step}>{t(`env.guide.${type}.step${step}`)}</li>
        ))}
      </ol>
    </aside>
  );
}

export function EntryDialog({ data, environment, entry, presetKey, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; entry: EntryView | null; presetKey: string; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [key, setKey] = useState(entry?.key ?? presetKey);
  const [value, setValue] = useState(entry?.kind === 'variable' ? (entry.value ?? '') : '');
  const [touched, setTouched] = useState(false);
  const [chosen, setChosen] = useState<EntryType | null>(entry?.type ?? null);
  const [rotate, setRotate] = useState<number | null | undefined>(entry ? entry.rotateDays : undefined);
  const [expires, setExpires] = useState(entry?.expiresAt ? new Date(entry.expiresAt).toISOString().slice(0, 10) : '');
  const [note, setNote] = useState(entry?.note ?? '');
  const [shown, setShown] = useState(false);
  const [removing, setRemoving] = useState(false);
  const change = useChange(data, environment, onDone);
  const type = chosen ?? guessType(key, value);
  const kind = kindOf(type);
  const guide = TYPE_GUIDE[type];
  const canType = (item: EntryType) => (kindOf(item) === 'secret' ? data.rights.secretsOperate : data.rights.operate);
  const canWrite = canType(type) && (!entry || canType(entry.type));
  const canDelete = entry !== null && (entry.kind === 'secret' ? data.rights.secretsConfigure : data.rights.operate);
  const rotateDays = rotate === undefined ? guide.rotateDays : rotate;
  const taken = !entry && environment.entries.some((item) => item.key === key.trim());
  const badKey = key.trim() !== '' && !KEY_PATTERN.test(key.trim());
  const large = byteLength(value) > MAX_VALUE_BYTES;
  const wrote = entry ? touched : value !== '' || touched;
  const saved = !touched && entry && entry.type === type ? entry.warnings : null;
  const warnings = useMemo(() => saved ?? (wrote && value ? valueWarnings({ key: key.trim(), type, kind, value }, environment.stage) : []), [saved, wrote, value, key, type, kind, environment.stage]);
  const needsValue = !entry || (entry.kind !== kind && kind === 'variable');
  const changed = !entry || touched || type !== entry.type || rotateDays !== entry.rotateDays || note !== entry.note || expires !== (entry.expiresAt ? new Date(entry.expiresAt).toISOString().slice(0, 10) : '');
  const ready = key.trim() !== '' && !badKey && !taken && !large && changed && canWrite && (!needsValue || wrote);
  const input = { key: key.trim(), type, value: wrote ? value : null, note, rotateDays: kind === 'secret' ? rotateDays : null, expiresAt: expires && guide.expires ? new Date(`${expires}T23:59:59Z`).toISOString() : null };
  const write = (next: string) => {
    setValue(next);
    setTouched(true);
  };
  const multiline = guide.multiline || value.includes('\n') || kind === 'variable';

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={entry ? <span className="mono">{entry.key}</span> : t('env.entry.title', { name: environment.name })}
      footer={
        removing && entry ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRemoving(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-danger" disabled={change.pending} onClick={() => change.run({ op: 'delete', ids: [entry.id] })}>
              {change.asks ? t('env.approval.ask') : t('env.entry.deleteSure')}
            </button>
          </>
        ) : (
          <>
            {canDelete ? (
              <button type="button" className="btn btn-ghost env-foot-left" onClick={() => setRemoving(true)}>
                <Icon name="trash" size={15} />
                {t('env.entry.delete')}
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {canWrite ? t('common.cancel') : t('common.close')}
            </button>
            {canWrite ? (
              <SubmitButton pending={change.pending} disabled={!ready} asks={change.asks} icon="check" onClick={() => change.run({ op: 'save', id: entry?.id ?? null, input })}>
                {t('common.save')}
              </SubmitButton>
            ) : null}
          </>
        )
      }
    >
      {removing && entry ? (
        <div className="stack">
          <Notice tone="warn">{entry.places.some((place) => place.version !== null) ? t('env.entry.deleteDelivered', { key: entry.key }) : t('env.entry.deleteBody', { key: entry.key })}</Notice>
          <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} />
          <ErrorLine {...(change.failure ?? { error: null })} />
        </div>
      ) : (
        <div className="env-entry">
          <div className="stack">
            <div className="field">
              <label htmlFor="env-key">{t('env.column.key')}</label>
              <input id="env-key" className="input mono" value={key} disabled={entry !== null} autoFocus={!entry && !presetKey} spellCheck={false} autoComplete="off" maxLength={128} placeholder="DATABASE_URL" onChange={(event) => setKey(event.target.value)} />
              {badKey ? <span className="error-text xs">{t('env.error.key')}</span> : taken ? <span className="error-text xs">{t('env.error.keyTaken')}</span> : null}
            </div>
            <div className="field">
              <span className="label">
                {t('env.entry.type')}
                {chosen === null && (key || value) ? <span className="xs faint"> · {t('env.entry.guessed')}</span> : null}
              </span>
              <div className="env-types" role="radiogroup" aria-label={t('env.entry.type')}>
                {ENTRY_TYPES.map((item) => (
                  <label key={item} className={cn('env-type-option', item === type && 'is-on', !canType(item) && 'is-disabled')} title={t(`env.guide.${item}.what`)}>
                    <input type="radio" className="sr-only" name="env-type" checked={item === type} disabled={!canType(item)} onChange={() => setChosen(item)} />
                    <Icon name={TYPE_ICON[item]} size={14} />
                    {t(`env.type.${item}`)}
                  </label>
                ))}
              </div>
            </div>
            <div className="field">
              <div className="row spread">
                <label className="label" htmlFor="env-value">
                  {t('env.column.value')}
                </label>
                {kind === 'secret' ? (
                  <button type="button" className="link-btn" onClick={() => setShown((current) => !current)}>
                    {shown ? t('common.hideSecret') : t('common.showSecret')}
                  </button>
                ) : null}
              </div>
              {multiline ? (
                <textarea
                  id="env-value"
                  className={cn('textarea env-value', kind === 'secret' && !shown && 'is-masked')}
                  value={value}
                  disabled={!canWrite}
                  rows={guide.multiline ? 6 : 2}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={entry && kind === 'secret' ? t('env.entry.keep') : ''}
                  onChange={(event) => write(event.target.value)}
                />
              ) : (
                <input id="env-value" className="input mono" type={shown ? 'text' : 'password'} value={value} disabled={!canWrite} spellCheck={false} autoComplete="new-password" placeholder={entry ? t('env.entry.keep') : ''} onChange={(event) => write(event.target.value)} />
              )}
              <div className="row wrap">
                {guide.generate && canWrite ? <Generator key={type} type={type} onValue={(next) => { write(next); setShown(true); }} /> : null}
                {guide.multiline && canWrite ? (
                  <label className="btn btn-sm">
                    <Icon name="upload" size={14} />
                    {t('env.entry.file')}
                    <input
                      type="file"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && file.size <= MAX_VALUE_BYTES) void file.text().then(write);
                        event.target.value = '';
                      }}
                    />
                  </label>
                ) : null}
                {entry?.kind === 'secret' && !touched && environment.revealable && data.rights.secretsConfigure ? <Reveal data={data} environment={environment} entry={entry} /> : null}
              </div>
              {large ? <span className="error-text xs">{t('env.error.large')}</span> : null}
              {entry && entry.kind === 'secret' && kind === 'variable' && !touched ? <span className="error-text xs">{t('env.error.kindValue')}</span> : null}
              {warnings.map((warning) => (
                <div key={warning} className="env-hint">
                  <Icon name="alert" size={14} />
                  <span>
                    <strong>{t(`env.warn.${warning}`)}</strong> {t(`env.warn.${warning}Hint`)}
                  </span>
                </div>
              ))}
            </div>
            {kind === 'secret' ? (
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="env-rotate">{t('env.entry.rotate')}</label>
                  <SelectBox id="env-rotate" className="select" value={rotateDays === null ? '' : String(rotateDays)} disabled={!canWrite} onChange={(event) => setRotate(event.target.value ? Number(event.target.value) : null)}>
                    <option value="">{t('env.entry.rotateNever')}</option>
                    {[...new Set([...ROTATE_DAYS, ...(rotateDays ? [rotateDays] : [])])]
                      .sort((a, b) => a - b)
                      .map((days) => (
                        <option key={days} value={days}>
                          {t('env.entry.rotateEvery', { days })}
                        </option>
                      ))}
                  </SelectBox>
                </div>
                {guide.expires ? (
                  <div className="field">
                    <label htmlFor="env-expires">{t('env.entry.expires')}</label>
                    <input id="env-expires" type="date" className="input" value={expires} disabled={!canWrite} onChange={(event) => setExpires(event.target.value)} />
                    <span className="xs muted">{t('env.entry.expiresHint')}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="env-note">{t('env.entry.note')}</label>
              <input id="env-note" className="input" value={note} maxLength={500} disabled={!canWrite} placeholder={t('env.entry.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
            </div>
            <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} />
            <ErrorLine {...(change.failure ?? { error: null })} />
            {entry ? (
              <>
                {entry.places.length ? (
                  <div className="env-places">
                    <h4>{t('env.entry.places')}</h4>
                    <ul>
                      {entry.places.map((place) => (
                        <li key={place.targetId}>
                          <TargetMark kind={place.kind} size={15} />
                          <span className="grow trunc">{place.name}</span>
                          <Chip tone={place.current ? 'ok' : 'info'}>{place.current ? t('env.entry.placeCurrent') : place.version === null ? t('env.entry.placeNever') : t('env.entry.placeOld', { version: place.version })}</Chip>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <History data={data} environment={environment} entry={entry} canWrite={canWrite} onRestore={(version) => change.run({ op: 'restore', id: entry.id, version })} />
              </>
            ) : null}
          </div>
          <Guide type={type} />
        </div>
      )}
    </Modal>
  );
}

