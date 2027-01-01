'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '../icons';
import type { DownloadChoice } from '../download-menu';
import { DownloadMenu } from '../download-menu';
import { CopyButton, Modal } from '../interactive';
import { CodeText } from './code-block';

function SourceText({ source, lang }: { source: string; lang: string }) {
  return (
    <pre className="rich-source" tabIndex={0}>
      <CodeText code={source} lang={lang} />
    </pre>
  );
}

export function RichFigure({ title, source, lang, other, large, downloads = [], children, className }: { title: string; source: string; lang: string; other?: { label: string; node: ReactNode }; large?: ReactNode; downloads?: readonly DownloadChoice[]; children: ReactNode; className?: string }) {
  const t = useTranslator();
  const [view, setView] = useState<'picture' | 'other' | 'source'>('picture');
  const [open, setOpen] = useState(false);
  const views = [
    ['picture', t('rich.picture')],
    ...(other ? [['other', other.label] as const] : []),
    ['source', t('rich.source')],
  ] as const;
  return (
    <figure className={cn('rich-figure', className)}>
      <div className="rich-bar">
        <figcaption className="rich-bar-name">{title}</figcaption>
        <div className="rich-views" role="group" aria-label={title}>
          {views.map(([key, label]) => (
            <button key={key} type="button" className={cn('rich-view', view === key && 'is-on')} aria-pressed={view === key} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
        {view === 'source' ? <CopyButton text={source} label="" /> : null}
        <DownloadMenu look="icon" name={title} choices={downloads} />
        {large ? (
          <button type="button" className="icon-btn" onClick={() => setOpen(true)} title={t('rich.enlarge')} aria-label={t('rich.enlarge')}>
            <Icon name="fit" size={14} />
          </button>
        ) : null}
      </div>
      <div className="rich-body">{view === 'picture' ? children : view === 'other' && other ? other.node : <SourceText source={source} lang={lang} />}</div>
      {large ? (
        <Modal open={open} onClose={() => setOpen(false)} title={title} size="xl" className="rich-modal">
          {large}
        </Modal>
      ) : null}
    </figure>
  );
}
