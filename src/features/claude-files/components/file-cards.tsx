'use client';

import { useState } from 'react';
import type { FileView } from '@/core/files/model';
import { extensionOf } from '@/core/files/model';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { FileDownloads, FileViewer, fileHref } from './file-viewer';

const SHOT = { width: 260, height: 150 };

function shotSize({ width, height }: FileView): { width: number; height: number } {
  if (!width || !height) return SHOT;
  const scale = Math.min(1, SHOT.width / width, SHOT.height / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function FileCards({ files }: { files: readonly FileView[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [open, setOpen] = useState<number | null>(null);
  if (!files.length) return null;
  return (
    <div className="file-cards">
      {files.map((file, index) =>
        file.kind === 'image' ? (
          <div key={file.id} className="file-shot">
            <button type="button" className="file-shot-open" onClick={() => setOpen(index)} title={file.name} aria-label={t('files.open', { name: file.name })}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileHref(file.id)} alt={file.name} loading="lazy" {...shotSize(file)} />
            </button>
            <FileDownloads file={file} look="icon" />
          </div>
        ) : (
          <div key={file.id} className="file-card">
            <button type="button" className="file-card-open" onClick={() => setOpen(index)} aria-label={t('files.open', { name: file.name })}>
              <span className="file-card-mark" lang="en">{extensionOf(file.name) || 'txt'}</span>
              <span className="file-card-text">
                <b title={file.name}>{file.name}</b>
                <small>
                  {format.bytes(file.size)}
                  {file.pages ? ` · ${t('files.pages', { count: file.pages })}` : ''}
                  {file.masked ? ` · ${t('files.masked', { count: file.masked })}` : ''}
                </small>
              </span>
            </button>
            <FileDownloads file={file} look="icon" />
          </div>
        ),
      )}
      <FileViewer files={files} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
    </div>
  );
}
