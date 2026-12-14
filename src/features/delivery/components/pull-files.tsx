'use client';

import { useMemo, useState } from 'react';
import type { InlineComment } from '@/core/delivery/pulls';
import { diffRows } from '@/core/delivery/pulls';
import type { PullDetail } from '@/services/delivery/pulls';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Panel } from '@/shared/ui/primitives';

type File = PullDetail['files'][number];

const STATUS_TONE: Record<string, Tone> = { added: 'ok', removed: 'crit', modified: 'info', renamed: 'accent', copied: 'accent', changed: 'info' };
const SIGN = { add: '+', del: '−', ctx: ' ', hunk: '', meta: '' } as const;

function DiffView({ file, canComment, drafts, onComment }: { file: File; canComment: boolean; drafts: ReadonlySet<number>; onComment: (path: string, line: number) => void }) {
  const t = useTranslator();
  const [all, setAll] = useState(false);
  const { rows, cut } = useMemo(() => diffRows(file.patch, all ? 20_000 : 600), [file.patch, all]);
  if (!file.patch) return <p className="xs muted pull-diff-empty">{t('delivery.pull.files.noPatch')}</p>;
  return (
    <div className="pull-diff-wrap">
      <table className="pull-diff">
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={`pull-diff-${row.kind}${row.newLine !== null && drafts.has(row.newLine) ? ' has-draft' : ''}`}>
              <td className="pull-diff-num">{row.oldLine ?? ''}</td>
              <td className="pull-diff-num">
                {row.newLine !== null && canComment ? (
                  <button type="button" className="pull-diff-line" onClick={() => onComment(file.filename, row.newLine!)} title={t('delivery.pull.files.commentLine', { line: row.newLine })}>
                    {row.newLine}
                  </button>
                ) : (
                  (row.newLine ?? '')
                )}
              </td>
              <td className="pull-diff-code">
                <span className="pull-diff-sign">{SIGN[row.kind]}</span>
                {row.text}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {cut ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)}>
          {t('delivery.pull.files.showAll')}
        </button>
      ) : null}
    </div>
  );
}

export function FilesPanel({ detail, canComment, drafts, onComment }: { detail: PullDetail; canComment: boolean; drafts: InlineComment[]; onComment: (path: string, line: number) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [onlyServers, setOnlyServers] = useState(false);
  const draftLines = useMemo(() => {
    const out = new Map<string, Set<number>>();
    for (const draft of drafts) out.set(draft.path, (out.get(draft.path) ?? new Set()).add(Number(draft.line)));
    return out;
  }, [drafts]);
  const anyServers = detail.files.some((file) => file.servers.length);
  const files = onlyServers ? detail.files.filter((file) => file.servers.length) : detail.files;
  const allOpen = files.length > 0 && files.every((file) => open[file.filename]);
  const toggleAll = () => setOpen(allOpen ? {} : Object.fromEntries(files.map((file) => [file.filename, true])));
  const added = detail.files.reduce((sum, file) => sum + file.additions, 0);
  const deleted = detail.files.reduce((sum, file) => sum + file.deletions, 0);

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.files.title', { count: detail.files.length })}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.files.help')}</HelpTip>
        </span>
      }
      icon="code"
      actions={
        <span className="row wrap" style={{ gap: 8 }}>
          <span className="xs mono">
            <span className="ok-text">+{format.number(added)}</span> <span className="error-text">−{format.number(deleted)}</span>
          </span>
          {anyServers ? (
            <label className="row xs" style={{ gap: 4 }}>
              <input type="checkbox" checked={onlyServers} onChange={(event) => setOnlyServers(event.target.checked)} />
              {t('delivery.pull.files.onlyServers')}
            </label>
          ) : null}
          {files.length ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={toggleAll}>
              {allOpen ? t('delivery.pull.files.collapse') : t('delivery.pull.files.expand')}
            </button>
          ) : null}
        </span>
      }
    >
      {files.length ? (
        <ul className="pull-files">
          {files.map((file) => {
            const expanded = Boolean(open[file.filename]);
            const drafted = draftLines.get(file.filename);
            return (
              <li key={file.filename} className={expanded ? 'is-open' : undefined}>
                <button type="button" className="pull-file-head" onClick={() => setOpen((current) => ({ ...current, [file.filename]: !expanded }))} aria-expanded={expanded}>
                  <Icon name={expanded ? 'down' : 'chevron'} size={14} />
                  <Chip tone={STATUS_TONE[file.status] ?? 'muted'}>{translateDynamic(locale, `delivery.pull.fileStatus.${file.status}`, undefined, file.status)}</Chip>
                  <span className="pull-file-name mono small" title={file.filename}>
                    {file.previous ? <span className="faint">{file.previous} → </span> : null}
                    {file.filename}
                  </span>
                  {drafted?.size ? <Chip tone="info">{t('delivery.pull.files.drafts', { count: drafted.size })}</Chip> : null}
                  {file.servers.map((server) => (
                    <Chip key={server} tone="accent">
                      <Icon name="server" size={11} />
                      {server}
                    </Chip>
                  ))}
                  <span className="pull-file-stat xs mono">
                    <span className="ok-text">+{file.additions}</span> <span className="error-text">−{file.deletions}</span>
                  </span>
                </button>
                {expanded ? <DiffView file={file} canComment={canComment} drafts={drafted ?? new Set()} onComment={onComment} /> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="small muted">{t(detail.partial.includes('files') ? 'delivery.pull.files.unavailable' : 'delivery.pull.files.empty')}</p>
      )}
      {detail.files.length >= 300 ? <p className="xs faint">{t('delivery.pull.files.limit')}</p> : null}
    </Panel>
  );
}
