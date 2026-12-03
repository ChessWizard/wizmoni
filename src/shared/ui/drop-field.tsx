'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from './icons';

/**
 * A place to drop a file from this computer, or click to choose one.
 *
 * The browser's own file control cannot be styled and says nothing about what belongs in
 * it, so the real input stays, invisible, under a target that can be clicked, reached with
 * Tab, or dropped onto. It previews an image: the one just chosen, else the one in use,
 * else the default. A bin beside it takes the chosen or uploaded image away, so the default
 * shows again.
 */
export function DropField({
  id,
  accept,
  hint,
  current,
  file,
  onPick,
  fallback,
  removing = false,
  onRemove,
  disabled,
}: {
  id?: string;
  accept: string;
  /** What belongs here, in one line. */
  hint: string;
  /** The image in use now, if any. */
  current: string | null;
  file: File | null;
  onPick: (file: File | null) => void;
  /** What shows when nothing is uploaded: the product's own image. */
  fallback?: string;
  /** The uploaded image is marked to go when the form is saved. */
  removing?: boolean;
  /** Offered while there is something to take away: a chosen file, or an uploaded image. */
  onRemove?: () => void;
  disabled?: boolean;
}) {
  const t = useTranslator();
  const generated = useId();
  const inputId = id ?? generated;
  const input = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    if (!file && input.current) input.current.value = '';
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [file, preview]);

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) onPick(dropped);
  };

  const custom = preview ?? (removing ? null : current);
  const shown = custom ?? fallback ?? null;
  const main = file ? file.name : removing ? t('drop.removed') : custom ? t('drop.replace') : t('drop.invite');
  return (
    <div className="drop-wrap">
      <label
        htmlFor={inputId}
        className={`drop${over ? ' is-over' : ''}${file ? ' is-filled' : ''}${disabled ? ' is-off' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <input ref={input} id={inputId} type="file" accept={accept} className="drop-input" disabled={disabled} onChange={(event) => onPick(event.target.files?.[0] ?? null)} />
        <span className="drop-preview" aria-hidden="true">
          {shown ? <span className="drop-image" style={{ backgroundImage: `url("${shown.replace(/"/g, '%22')}")` }} /> : <Icon name="upload" size={20} />}
        </span>
        <span className="drop-text">
          <span className="drop-main">{main}</span>
          <span className="drop-hint">{file ? t('drop.ready') : removing ? t('drop.removedHint') : hint}</span>
          {!file && !removing && !custom ? <span className="drop-hint">{t('drop.defaultInUse')}</span> : null}
        </span>
      </label>
      {onRemove && custom ? (
        <button type="button" className="drop-remove" onClick={onRemove} disabled={disabled} title={t('drop.remove')} aria-label={t('drop.remove')}>
          <Icon name="trash" size={16} />
        </button>
      ) : null}
    </div>
  );
}
