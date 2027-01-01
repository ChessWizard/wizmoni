'use client';

import { languageOfFile } from '@/core/sdk/integrate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { DownloadMenu } from '@/shared/ui/download-menu';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';

export interface ShownFile {
  path: string;
  code: string;
  note: string;
  icon?: IconName;
  warning?: string;
  /** Said in place of a file too large to read here. */
  instead?: string;
  read?: () => Promise<string>;
}

const nameOf = (path: string): string => path.split('/').at(-1) ?? path;

/** Several files side by side: the list, and the one that is open. */
export function FileViewer({ files, open, onOpen }: { files: readonly ShownFile[]; open: string | null; onOpen: (path: string) => void }) {
  const t = useTranslator();
  const shown = files.find((file) => file.path === open) ?? files[0];
  if (!shown) return null;
  const name = nameOf(shown.path);
  return (
    <div className="sdk-files">
      <ul>
        {files.map((file) => (
          <li key={file.path}>
            <button type="button" className={cn('sdk-file', file === shown && 'is-on')} aria-pressed={file === shown} onClick={() => onOpen(file.path)}>
              <Icon name={file.icon ?? 'file'} size={14} />
              <span className="stack-0">
                <span className="mono xs break">{file.path}</span>
                <span className="xs muted">{file.note}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="sdk-file-view">
        {shown.warning ? <Notice tone="warn">{shown.warning}</Notice> : null}
        {shown.instead ? <Notice>{shown.instead}</Notice> : <CodeBlock code={shown.code} lang={languageOfFile(shown)} name={shown.path} tall />}
        <span>
          <DownloadMenu label={t('sdk.take.file', { name })} choices={[{ key: name.split('.').at(-1) ?? 'txt', label: name, get: async () => downloadText(name.replace(/^\./, ''), shown.read ? await shown.read() : shown.code) }]} />
        </span>
      </div>
    </div>
  );
}
