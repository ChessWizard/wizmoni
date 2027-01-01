'use client';

import { useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';

const SHOWN = 6_000;

export function LongText({ text, className }: { text: string; className?: string }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  if (text.length <= SHOWN) return <div className={className}>{text}</div>;
  return (
    <div className={className}>
      {open ? text : `${text.slice(0, SHOWN)}…`}
      <div>
        <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('text.fewer') : t('text.all', { count: text.length })}
        </button>
      </div>
    </div>
  );
}
