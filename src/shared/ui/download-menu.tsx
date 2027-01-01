'use client';

import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from './icons';
import { usePopover } from './popover';

export interface DownloadChoice {
  key: string;
  label: string;
  get: () => Promise<void> | void;
}

/** One button for the formats something can be downloaded in; with a single format the button downloads at once. */
export function DownloadMenu({ choices, label, name, title: given, look = 'button' }: { choices: readonly DownloadChoice[]; label?: string; name?: string; title?: string; look?: 'button' | 'primary' | 'icon' }) {
  const t = useTranslator();
  const { button, pop, place, show, close } = usePopover(230);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const open = place !== null;
  const single = choices.length === 1 ? choices[0] : null;
  const title = given ?? (name ? t('files.downloadName', { name }) : (label ?? t('files.download')));

  const run = async (choice: DownloadChoice) => {
    setBusy(choice.key);
    setFailed(false);
    try {
      await choice.get();
      close(true);
    } catch {
      setFailed(true);
      show();
    } finally {
      setBusy(null);
    }
  };

  const press = () => {
    if (single && !failed) void run(single);
    else if (open) close();
    else {
      setFailed(false);
      show();
    }
  };

  const step = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
    items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus();
  };

  if (!choices.length) return null;
  const icon = <Icon name={busy ? 'refresh' : 'download'} size={look === 'icon' ? 15 : 14} className={busy ? 'spin' : undefined} />;
  return (
    <>
      <button ref={button} type="button" className={look === 'icon' ? 'icon-btn' : cn('btn btn-sm', look === 'primary' && 'btn-primary')} aria-haspopup={single ? undefined : 'menu'} aria-expanded={single ? undefined : open} disabled={busy !== null} onClick={press} title={title} aria-label={title}>
        {icon}
        {look === 'icon' ? null : (label ?? t('files.download'))}
      </button>
      {open
        ? createPortal(
            <div ref={pop} className="menu-pop download-pop" role="menu" aria-label={title} style={place} onKeyDown={step}>
              {choices.map((choice) => (
                <button key={choice.key} type="button" role="menuitem" className="menu-item" disabled={busy !== null} onClick={() => void run(choice)}>
                  <span className="download-mark" lang="en">{busy === choice.key ? <Icon name="refresh" size={13} className="spin" /> : choice.key}</span>
                  <span className="grow">{choice.label}</span>
                </button>
              ))}
              {failed ? (
                <span className="xs download-failed" role="alert">
                  {t('files.downloadFailed')}
                </span>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
