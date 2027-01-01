'use client';

import { useId, useState } from 'react';
import { useFormat } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from './icons';
import { Icon } from './icons';

/** A place to drop one file of any kind, or to click and choose it; it says the name and size of the chosen one. */
export function FileDrop({ hint, accept, file, onPick, icon = 'upload', disabled = false }: { hint: string; accept?: string; file: File | null; onPick: (file: File) => void; icon?: IconName; disabled?: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const id = useId();
  const [over, setOver] = useState(false);
  const take = (picked: File | undefined) => {
    if (picked && !disabled) onPick(picked);
  };
  return (
    <label
      htmlFor={id}
      className={cn('drop', over && 'is-over', file && 'is-filled', disabled && 'is-off')}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(event.dataTransfer.files?.[0]);
      }}
    >
      <input
        id={id}
        type="file"
        accept={accept}
        className="drop-input"
        disabled={disabled}
        onChange={(event) => {
          take(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <span className="drop-preview" aria-hidden="true">
        <Icon name={file ? 'file' : icon} size={20} />
      </span>
      <span className="drop-text">
        <span className={cn('drop-main', !file && 'is-free')}>{file ? file.name : t('drop.invite')}</span>
        <span className="drop-hint">{file ? `${format.bytes(file.size)} · ${t('drop.replace')}` : hint}</span>
      </span>
    </label>
  );
}
