'use client';

import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import useSWR from 'swr';
import type { ExportFormat, FileView } from '@/core/files/model';
import { extensionOf, languageOf, otherFormats, previewOf } from '@/core/files/model';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { downloadMade, downloadUrl } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Notice } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { DiagramBlock } from '@/shared/ui/rich/diagram-block';
import { SvgPicture } from '@/shared/ui/rich/svg-block';
import { CsvTable, DataTable } from '@/shared/ui/rich/table-block';

export const fileHref = (id: string, download = false) => withBasePath(`/api/claude/files/${id}${download ? '?download=1' : ''}`);
const viewHref = (id: string) => withBasePath(`/api/claude/files/${id}?view=1`);
const formatHref = (id: string, format: ExportFormat) => withBasePath(`/api/claude/files/${id}?as=${format}`);

const SHUT = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; media-src data:">';

async function readText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

/** Where the text the viewer shows comes from: the file itself, or what the server reads out of it. */
function textHref(file: FileView | null): string | null {
  if (!file) return null;
  if (file.kind === 'text') return fileHref(file.id);
  const shown = previewOf(file);
  return shown === 'extract' || shown === 'listing' ? viewHref(file.id) : null;
}

function Listing({ text }: { text: string }) {
  const t = useTranslator();
  const format = useFormat();
  const files = useMemo(() => (JSON.parse(text) as { files: { name: string; size: number }[] }).files, [text]);
  if (!files.length) return <Notice tone="info">{t('files.noListing')}</Notice>;
  return (
    <div className="stack-sm grow">
      <span className="small muted">{t('files.inside', { count: files.length })}</span>
      <DataTable rows={[[t('files.name'), t('files.size')], ...files.map((file) => [file.name, format.bytes(file.size)])]} tall />
    </div>
  );
}

function TextPreview({ file, text, source }: { file: FileView; text: string; source: boolean }) {
  const kind = source ? 'code' : previewOf(file);
  switch (kind) {
    case 'markdown':
      return <Markdown text={text} />;
    case 'svg':
      return <SvgPicture source={text} label={file.name} />;
    case 'html':
      return <iframe className="file-page" sandbox="" srcDoc={`${SHUT}${text}`} title={file.name} />;
    case 'table':
      return <CsvTable text={text} name={file.name} tall />;
    case 'diagram':
      return <DiagramBlock source={text} />;
    default:
      return <CodeBlock code={text} lang={languageOf(file.name)} tall />;
  }
}

function FileBody({ file, text, failed, source }: { file: FileView; text: string | undefined; failed: boolean; source: boolean }) {
  const t = useTranslator();
  if (file.kind === 'image')
    return (
      <div className="file-image">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fileHref(file.id)} alt={file.name} width={file.width ?? undefined} height={file.height ?? undefined} />
      </div>
    );
  const shown = previewOf(file);
  if (shown === 'pdf' || shown === 'pages') return <iframe className="file-page" src={shown === 'pdf' ? fileHref(file.id) : viewHref(file.id)} title={file.name} />;
  if (shown === 'audio') return <audio className="file-play" controls preload="metadata" src={fileHref(file.id)} aria-label={file.name} />;
  if (shown === 'video') return <video className="file-play" controls preload="metadata" src={fileHref(file.id)} aria-label={file.name} />;
  if (shown === 'none') return <Notice tone="info">{t('files.noPreview')}</Notice>;
  if (failed) return <Notice tone="warn">{t('files.unreadable')}</Notice>;
  if (text === undefined)
    return (
      <div className="rich-wait" role="status">
        <Icon name="refresh" size={14} className="spin" />
        {t('files.opening')}
      </div>
    );
  if (shown === 'listing') return <Listing text={text} />;
  if (shown === 'extract')
    return (
      <div className="stack-sm file-extract">
        <span className="small muted">{t(extensionOf(file.name) === 'xlsx' ? 'files.extractSheets' : 'files.extract')}</span>
        {text.trim() ? <Markdown text={text} /> : <Notice tone="info">{t('files.extractEmpty')}</Notice>}
      </div>
    );
  return <TextPreview file={file} text={text} source={source} />;
}

/** The file as it is, and every other format it can be downloaded in. */
export function FileDownloads({ file, look }: { file: FileView; look?: 'primary' | 'icon' }) {
  const t = useTranslator();
  const own = extensionOf(file.name) || 'txt';
  const others = otherFormats(file);
  return (
    <DownloadMenu
      look={look}
      name={look === 'icon' ? file.name : undefined}
      choices={[
        { key: own.slice(0, 5), label: others.length ? t('files.original') : t('files.download'), get: () => downloadUrl(fileHref(file.id, true)) },
        ...others.map((format) => ({ key: format, label: t(`files.format.${format}`), get: () => downloadMade(formatHref(file.id, format), `${file.name}.${format}`) })),
      ]}
    />
  );
}

export function FileViewer({ files, index, onIndex, onClose }: { files: readonly FileView[]; index: number | null; onIndex: (index: number) => void; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [source, setSource] = useState(false);
  const file = index === null ? null : (files[index] ?? null);
  const { data, error } = useSWR(textHref(file), readText, { revalidateOnFocus: false, revalidateIfStale: false });
  const go = (step: number) => {
    if (index === null) return;
    setSource(false);
    onIndex((index + step + files.length) % files.length);
  };
  const several = file !== null && files.length > 1;
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.querySelectorAll('[role="dialog"]').length > 1) return;
    if (event.key === 'ArrowLeft') go(-1);
    else if (event.key === 'ArrowRight') go(1);
  });
  useEffect(() => {
    if (!several) return;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [several]);
  if (!file || index === null) return null;
  const shown = previewOf(file);
  const both = file.kind === 'text' && shown !== 'code';
  const whole = shown === 'image' || shown === 'pdf' || shown === 'pages' || shown === 'video';
  return (
    <Modal
      open
      onClose={() => {
        setSource(false);
        onClose();
      }}
      title={file.name}
      size="xl"
      className={cn('file-modal', whole && 'is-whole')}
      footer={
        <>
          <span className="small muted grow">
            {[format.bytes(file.size), file.width && file.height ? `${file.width} × ${file.height}` : '', file.pages ? t('files.pages', { count: file.pages }) : '', file.masked ? t('files.masked', { count: file.masked }) : ''].filter(Boolean).join(' · ')}
          </span>
          {files.length > 1 ? (
            <span className="row file-steps">
              <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label={t('files.previous')} title={t('files.previous')}>
                <Icon name="chevron" size={16} style={{ transform: 'rotate(180deg)' }} />
              </button>
              <span className="small muted num">{t('files.position', { index: index + 1, count: files.length })}</span>
              <button type="button" className="icon-btn" onClick={() => go(1)} aria-label={t('files.next')} title={t('files.next')}>
                <Icon name="chevron" size={16} />
              </button>
            </span>
          ) : null}
          {both ? (
            <button type="button" className="btn btn-sm" aria-pressed={source} onClick={() => setSource(!source)}>
              <Icon name={source ? 'image' : 'code'} size={14} />
              {source ? t('files.preview') : t('rich.source')}
            </button>
          ) : null}
          {data !== undefined && file.kind === 'text' ? <CopyButton text={data} /> : null}
          {whole ? (
            <a className="btn btn-sm" href={shown === 'pages' ? viewHref(file.id) : fileHref(file.id)} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} />
              {t('files.openTab')}
            </a>
          ) : null}
          <FileDownloads key={file.id} file={file} look="primary" />
        </>
      }
    >
      <FileBody key={file.id} file={file} text={data} failed={Boolean(error)} source={source} />
    </Modal>
  );
}
