'use client';

import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import useSWR from 'swr';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { InlineSkeleton } from '@/shared/ui/skeleton';

interface SubjectsPayload {
  subjects?: { subject: string; count: number }[];
  total?: number;
  error?: string;
}

interface MessagesPayload {
  messages?: { seq: number; subject: string; time: string; size: number; headers: Record<string, string>; preview: string }[];
  error?: string;
}

function SubjectsBody({ resourceId, stream }: { resourceId: string; stream: string }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, isLoading } = useSWR<SubjectsPayload>(`/api/resources/${resourceId}/subjects?stream=${encodeURIComponent(stream)}`, async (url: string) => {
    const response = await fetch(withBasePath(url));
    return (await response.json()) as SubjectsPayload;
  });
  if (isLoading || !data) return <InlineSkeleton lines={4} />;
  if (data.error) return <div className="notice crit small">{data.error}</div>;
  const subjects = data.subjects ?? [];
  const top = subjects[0]?.count ?? 1;
  return (
    <div className="stack">
      <div className="faint xs">{t('stream.subjects.total', { count: data.total ?? 0 })}</div>
      <div className="table-wrap" style={{ maxHeight: 420 }}>
        <table className="table">
          <thead>
            <tr>
              <th>{t('stream.subjects.subject')}</th>
              <th className="num">{t('stream.subjects.count')}</th>
              <th style={{ width: 160 }} />
            </tr>
          </thead>
          <tbody>
            {subjects.map((item) => (
              <tr key={item.subject}>
                <td className="mono xs">{item.subject}</td>
                <td className="num">{format.number(item.count)}</td>
                <td>
                  <Meter ratio={item.count / top} tone="accent" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MessagesBody({ resourceId, stream }: { resourceId: string; stream: string }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, isLoading } = useSWR<MessagesPayload>(`/api/resources/${resourceId}/messages?stream=${encodeURIComponent(stream)}&count=10`, fetchJson);
  if (isLoading || !data) return <InlineSkeleton lines={4} />;
  if (data.error) return <div className="notice crit small">{data.error}</div>;
  return (
    <div className="stack">
      <div className="notice warn small">{t('stream.peek.warning')}</div>
      {(data.messages ?? []).map((message) => (
        <div key={message.seq} className="action-card">
          <div className="row spread wrap">
            <span className="mono xs">#{message.seq} · {message.subject}</span>
            <span className="faint xs">
              {format.dateTime(message.time)} · {format.bytes(message.size)}
            </span>
          </div>
          {Object.keys(message.headers).length ? (
            <dl className="kv">
              {Object.entries(message.headers).map(([key, value]) => (
                <div key={key} style={{ display: 'contents' }}>
                  <dt className="mono xs">{key}</dt>
                  <dd className="mono xs">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <pre className="code" style={{ maxHeight: 140 }}>
            {message.preview}
          </pre>
        </div>
      ))}
    </div>
  );
}

/** On-demand tools for one stream: its subjects, and its newest messages. Both open a client connection. */
export function StreamTools({ resourceId, stream, hasClient }: { resourceId: string; stream: string; hasClient: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [open, setOpen] = useState<'subjects' | 'messages' | null>(null);
  if (!allowed('resources.messages') || !hasClient) return null;
  return (
    <>
      <div className="row" style={{ gap: 4 }}>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen('subjects')} title={t('stream.subjects.title', { stream })}>
          <Icon name="search" size={13} />
          {t('stream.subjects.button')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen('messages')} title={t('stream.peek.title', { stream })}>
          <Icon name="eye" size={13} />
          {t('stream.peek.button')}
        </button>
      </div>
      <Modal open={open !== null} onClose={() => setOpen(null)} title={open === 'subjects' ? t('stream.subjects.title', { stream }) : t('stream.peek.title', { stream })}>
        {open === 'subjects' ? <SubjectsBody resourceId={resourceId} stream={stream} /> : null}
        {open === 'messages' ? <MessagesBody resourceId={resourceId} stream={stream} /> : null}
      </Modal>
    </>
  );
}
