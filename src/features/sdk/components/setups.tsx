'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { describeError } from '@/core/format/errors';
import { studioHref } from '@/core/sdk/links';
import type { SdkSetupRow, SdkSetupView, SetupContent, SubjectKind } from '@/core/sdk/setup';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { deleteSetupAction, renameSetupAction, saveSetupAction } from '../actions';

const NAME_MAX = 120;

function RenameForm({ id, name: before, onDone }: { id: string; name: string; onDone: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(before);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      try {
        const saved = await renameSetupAction(id, name);
        if (saved && 'error' in saved) return setError(saved.error);
        onDone();
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  return (
    <form
      className="row grow sdk-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !pending) save();
      }}
    >
      <input className="input" value={name} maxLength={NAME_MAX} aria-label={t('sdk.setup.name')} autoFocus onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="btn btn-sm" disabled={pending || !name.trim()}>
        <Icon name={pending ? 'refresh' : 'check'} size={13} className={pending ? 'spin' : undefined} />
        {t('common.save')}
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onDone}>
        {t('common.cancel')}
      </button>
      {error ? <span className="error-text xs">{saidText(t, error)}</span> : null}
    </form>
  );
}

export function SetupRows({ rows, onGone }: { rows: readonly SdkSetupRow[]; onGone?: (id: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const may = useAllowed()('sdk.setups');
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <ul className="sdk-setups">
      {rows.map((row) => (
        <li key={row.id}>
          {renaming === row.id ? (
            <RenameForm id={row.id} name={row.name} onDone={() => setRenaming(null)} />
          ) : (
            <>
              <Link className="sdk-setup grow" href={studioHref(row.product, row.part, { version: row.version, subject: row.subject, setup: row.id })}>
                <strong className="trunc">{row.name}</strong>
                <span className="xs muted trunc">
                  {[row.subject ? (row.subject.name ?? t('sdk.setup.gone')) : t('sdk.bot.sample'), row.version ?? t('sdk.version.newest'), row.by, format.ago(row.updatedAt)].filter(Boolean).join(' · ')}
                </span>
              </Link>
              {may ? (
                <>
                  <button type="button" className="icon-btn" title={t('sdk.setup.rename')} aria-label={t('sdk.setup.renameOf', { name: row.name })} onClick={() => setRenaming(row.id)}>
                    <Icon name="edit" size={14} />
                  </button>
                  <ConfirmButton
                    variant="danger"
                    small
                    icon="trash"
                    label={t('sdk.setup.delete')}
                    title={t('sdk.setup.deleteTitle', { name: row.name })}
                    body={t('sdk.setup.deleteBody')}
                    confirmLabel={t('sdk.setup.delete')}
                    onConfirm={async () => {
                      const gone = await deleteSetupAction(row.id);
                      if (gone && 'error' in gone) throw new Error(saidText(t, gone.error));
                      onGone?.(row.id);
                    }}
                  />
                </>
              ) : null}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

interface SetupsProps {
  product: string;
  part: string;
  version: string | null;
  subject: { kind: SubjectKind; id: string } | null;
  content: SetupContent;
  setup: SdkSetupView | null;
  rows: readonly SdkSetupRow[];
  isChanged: boolean;
  onSaved: (setup: SdkSetupView) => void;
  onGone: () => void;
  onRevert: () => void;
}

/** What was made, kept under a name so that others can open it and go on. */
export function SetupsButton({ product, part, version, subject, content, setup, rows, isChanged, onSaved, onGone, onRevert }: SetupsProps) {
  const t = useTranslator();
  const may = useAllowed()('sdk.setups');
  const [isOpen, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (id: string | null, called: string) =>
    start(async () => {
      setError(null);
      try {
        const saved = await saveSetupAction(id, { name: called, product, part, subject, version, content });
        if ('error' in saved) return setError(saved.error);
        onSaved(saved.setup);
        setName('');
        setOpen(false);
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  const others = rows.filter((row) => row.id !== setup?.id);
  if (!may && !rows.length) return null;
  return (
    <>
      <button type="button" className="btn sdk-setups-button" onClick={() => setOpen(true)}>
        <Icon name="bookmark" size={15} />
        <span className="trunc">{setup?.name ?? t('sdk.setup.title')}</span>
        {isChanged ? <span className="sdk-dot" title={t('sdk.setup.changed')} /> : null}
      </button>
      <Modal open={isOpen} onClose={() => setOpen(false)} title={t('sdk.setup.title')} size="lg">
        <div className="stack">
          <p className="small muted">{t('sdk.setup.hint')}</p>
          {setup ? (
            <div className="sdk-setup-open">
              <Icon name="bookmark" size={16} />
              <span className="stack-0 grow">
                <strong>{setup.name}</strong>
                <span className="xs muted">{t(isChanged ? 'sdk.setup.changed' : 'sdk.setup.same')}</span>
              </span>
              {isChanged ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={onRevert}>
                  {t('sdk.setup.revert')}
                </button>
              ) : null}
              {may ? (
                <button type="button" className="btn btn-sm btn-primary" disabled={pending || !isChanged} onClick={() => save(setup.id, setup.name)}>
                  {t('common.save')}
                </button>
              ) : null}
            </div>
          ) : null}
          {may ? (
            <form
              className="field"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) save(null, name);
              }}
            >
              <label htmlFor="sdk-setup-name">{t(setup ? 'sdk.setup.saveAs' : 'sdk.setup.saveNew')}</label>
              <span className="row">
                <input id="sdk-setup-name" className="input grow" value={name} maxLength={NAME_MAX} placeholder={t('sdk.setup.placeholder')} onChange={(event) => setName(event.target.value)} />
                <button type="submit" className="btn" disabled={pending || !name.trim()}>
                  <Icon name={pending ? 'refresh' : 'plus'} size={14} className={pending ? 'spin' : undefined} />
                  {t('sdk.setup.save')}
                </button>
              </span>
            </form>
          ) : null}
          {error ? <span className="error-text small">{saidText(t, error)}</span> : null}
          {setup && may ? <SetupRows rows={rows.filter((row) => row.id === setup.id)} onGone={onGone} /> : null}
          {others.length ? (
            <>
              <h4 className="hs-section-title">{t('sdk.setup.others')}</h4>
              <SetupRows rows={others} />
            </>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
