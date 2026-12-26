'use client';

import { useState } from 'react';
import type { FileView } from '@/core/files/model';
import { extensionOf } from '@/core/files/model';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { FileViewer, fileHref } from './file-viewer';

export function FileCards({ files }: { files: readonly FileView[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [open, setOpen] = useState<number | null>(null);
  if (!files.length) return null;
  return (
    <div className="file-cards">
      {files.map((file, index) =>
        file.kind === 'image' ? (
          <button key={file.id} type="button" className="file-shot" onClick={() => setOpen(index)} title={file.name} aria-label={t('files.open', { name: file.name })}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileHref(file.id)} alt={file.name} loading="lazy" />
          </button>
        ) : (
          <div key={file.id} className="file-card">
            <button type="button" className="file-card-open" onClick={() => setOpen(index)} aria-label={t('files.open', { name: file.name })}>
              <span className="file-card-mark">{extensionOf(file.name) || 'txt'}</span>
              <span className="file-card-text">
                <b title={file.name}>{file.name}</b>
                <small>
                  {format.bytes(file.size)}
                  {file.masked ? ` · ${t('files.masked', { count: file.masked })}` : ''}
                </small>
              </span>
            </button>
            <a className="icon-btn" href={fileHref(file.id, true)} download title={t('files.download')} aria-label={t('files.downloadName', { name: file.name })}>
              <Icon name="download" size={15} />
            </a>
          </div>
        ),
      )}
      <FileViewer files={files} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
    </div>
  );
}
