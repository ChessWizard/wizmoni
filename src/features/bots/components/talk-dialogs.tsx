'use client';

import { useState, useTransition } from 'react';
import type { TalkFormat } from '@/core/bots/export';
import { TALK_FORMATS } from '@/core/bots/export';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { downloadUrl } from '@/shared/lib/download';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteConversationAction } from '../actions';
import { deletePersonAction } from '../storage-actions';

export interface TalkFilter {
  provider: BotProvider | '';
  status: ConversationStatus | '';
  query: string;
  person: string;
  from: number | null;
  to: number | null;
}

export function ExportDialog({ botId, filter, ids, onClose }: { botId: string; filter: TalkFilter | null; ids: readonly string[]; onClose: () => void }) {
  const t = useTranslator();
  const zone = useTimeZone();
  const [format, setFormat] = useState<TalkFormat>('csv');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const wanted = ids.length ? { ids: ids.join(',') } : { provider: filter?.provider, status: filter?.status, query: filter?.query.trim(), person: filter?.person, from: filter?.from, to: filter?.to };
  const query = new URLSearchParams(Object.entries({ format, zone, ...wanted }).flatMap(([name, value]) => (value ? [[name, String(value)]] : [])));
  const filtered = !ids.length && Object.values(wanted).some(Boolean);
  const href = withBasePath(`/api/bots/${botId}/conversations/export?${query}`);
  const download = () =>
    start(async () => {
      const answer = await fetch(`${href}&check=1`, { cache: 'no-store' }).catch(() => null);
      if (!answer?.ok) {
        const said = answer?.status === 503 ? await answer.text() : '';
        setProblem(said || t('bots.export.failed'));
        return;
      }
      downloadUrl(href);
      onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('bots.export.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={download}>
            <Icon name={pending ? 'refresh' : 'download'} size={14} className={pending ? 'spin' : undefined} />
            {t('bots.export.download')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{ids.length ? t('bots.export.chosen', { count: ids.length }) : t(filtered ? 'bots.export.filtered' : 'bots.export.all')}</p>
        <Choices<TalkFormat> name="talk-format" label={t('bots.export.format')} value={format} onChange={setFormat} options={TALK_FORMATS.map((value) => ({ value, title: t(`bots.export.format.${value}`), about: t(`bots.export.format.${value}Hint`) }))} />
        <p className="xs muted">{t('bots.export.hint')}</p>
        {problem ? <p className="error-text small">{problem}</p> : null}
      </div>
    </Modal>
  );
}

export function DeleteTalkDialog({ botId, conversationId, person, stopped, onClose, onDeleted }: { botId: string; conversationId: string; person: string; stopped: boolean; onClose: () => void; onDeleted: () => void }) {
  const t = useTranslator();
  const [what, setWhat] = useState<'talk' | 'person'>('talk');
  const [tickets, setTickets] = useState(false);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('bots.conversation.deleteTitle')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const done = what === 'person' ? await deletePersonAction(botId, conversationId, tickets) : await deleteConversationAction(botId, conversationId);
                setResult(done);
                if (done && 'ok' in done) onDeleted();
              })
            }
          >
            <Icon name="trash" size={14} />
            {t('common.delete')}
          </button>
        </>
      }
    >
      <div className="stack">
        {person ? (
          <Choices<'talk' | 'person'>
            name="delete-what"
            label={t('bots.conversation.deleteWhat')}
            value={what}
            onChange={setWhat}
            options={[
              { value: 'talk', title: t('bots.conversation.deleteTalk'), about: t('bots.conversation.deleteBody') },
              { value: 'person', title: t('bots.conversation.deletePerson', { name: person }), about: t('bots.conversation.deletePersonHint') },
            ]}
          />
        ) : (
          <p>{t('bots.conversation.deleteBody')}</p>
        )}
        {what === 'person' ? (
          <label className="check">
            <input type="checkbox" checked={tickets} onChange={(event) => setTickets(event.target.checked)} />
            {t('bots.conversation.deleteTickets')}
          </label>
        ) : null}
        {stopped ? <p className="notice warn small">{t('bots.conversation.deleteStopped')}</p> : null}
        <FormResultLine result={result} />
      </div>
    </Modal>
  );
}
