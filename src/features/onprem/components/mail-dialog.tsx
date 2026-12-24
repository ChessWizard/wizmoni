'use client';

import useSWR from 'swr';
import type { CustomerMessage } from '@/core/onprem/mail';
import { plainMessage } from '@/core/onprem/mail';
import type { OnpremView } from '@/services/onprem/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, CopyButton, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import type { MailRequest } from '../actions';
import { previewMailAction, sendMailAction } from '../actions';
import type { Flash } from './onprem-bits';
import { Problem, useRun } from './onprem-bits';

export function MessagePreview({ message }: { message: CustomerMessage }) {
  return (
    <article className="op-mail" data-tone={message.tone}>
      <h4>{message.title}</h4>
      {message.paragraphs.map((paragraph, index) => (
        <p key={index} className="small">
          {paragraph}
        </p>
      ))}
      {message.facts.length ? (
        <dl className="kv">
          {message.facts.map((fact) => (
            <div key={fact.label} style={{ display: 'contents' }}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {message.notes ? (
        <>
          <h5>{message.notes.heading}</h5>
          <div className="op-notes small">{message.notes.text}</div>
        </>
      ) : null}
      {message.code.map((block) => (
        <div key={block.heading} className="stack">
          <h5>{block.heading}</h5>
          <CommandBlock command={block.text} />
        </div>
      ))}
      {message.link ? (
        <p className="small break">
          {message.link.label}: <span className="mono">{message.link.url}</span>
        </p>
      ) : null}
      <p className="xs faint">{message.footer}</p>
    </article>
  );
}

export function MailDialog({ data, request, onClose, onDone }: { data: OnpremView; request: MailRequest; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const { pending, failure, run } = useRun();
  const { data: preview, isLoading } = useSWR(['onprem-mail', data.project.id, JSON.stringify(request)], () => previewMailAction(data.project.id, request), { revalidateOnFocus: false });
  const ready = preview && 'message' in preview ? preview : null;
  const blocked = !data.mailReady ? 'onprem.mail.noServer' : ready && !ready.recipients.length ? 'onprem.mail.noContacts' : null;
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t(`onprem.mail.title.${request.kind}` as MessageKey)}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          {ready ? <CopyButton text={plainMessage(ready.message)} label={t('onprem.mail.copy')} /> : null}
          <button type="button" className="btn btn-primary" disabled={pending || !ready || blocked !== null} onClick={() => run(() => sendMailAction(data.project.id, request).then((outcome) => outcome ?? { ok: '' }), () => onDone({ tone: 'ok', text: t('onprem.saved.mail') }))}>
            <Icon name={pending ? 'refresh' : 'send'} size={14} className={pending ? 'spin' : undefined} />
            {t('onprem.mail.send')}
          </button>
        </>
      }
    >
      <div className="stack">
        {isLoading ? <p className="small muted">{t('common.loading')}</p> : null}
        {preview && 'error' in preview ? <Problem failure={preview} /> : null}
        {ready ? (
          <>
            {blocked ? <Notice tone="warn">{t(blocked as MessageKey)}</Notice> : <p className="small muted">{t('onprem.mail.to', { recipients: ready.recipients.join(', ') })}</p>}
            <p className="small">
              <span className="muted">{t('onprem.mail.subject')}</span> <strong>{ready.message.subject}</strong>
            </p>
            <MessagePreview message={ready.message} />
          </>
        ) : null}
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}
