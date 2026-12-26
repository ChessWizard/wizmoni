'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CORRECTABLE_KINDS } from '@/core/resources/recognize';
import type { KindSuggestion } from '@/services/resources/recognition';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { DialogButtons, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { correctKindsAction, keepKindsAction } from '../actions';

type Correctable = (typeof CORRECTABLE_KINDS)[number];

interface Draft {
  picked: boolean;
  kind: Correctable;
  address: string;
}

export function useKindReason(): (found: Pick<KindSuggestion, 'reason' | 'clue'> & { helper?: boolean }) => string {
  const t = useTranslator();
  return ({ reason, clue }) => t(`recognize.reason.${reason}`, { clue });
}

function ReviewDialog({ projectId, suggestions, onClose }: { projectId: string; suggestions: KindSuggestion[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const reasonOf = useKindReason();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(suggestions.map((item) => [item.id, { picked: item.sure && (item.suggested !== 'zitadel' || Boolean(item.address)), kind: item.suggested, address: item.address }])));
  const [failures, setFailures] = useState<{ name: string; error: string }[]>([]);
  const [pending, start] = useTransition();
  const patch = (id: string, change: Partial<Draft>) => setDrafts((current) => ({ ...current, [id]: { ...current[id], ...change } }));
  const chosen = suggestions.filter((item) => drafts[item.id].picked);
  const rest = suggestions.filter((item) => !drafts[item.id].picked);
  const finish = (work: () => Promise<{ failed: { name: string; error: string }[] } | { error: string }>) =>
    start(async () => {
      const outcome = await work();
      if ('error' in outcome) return setFailures([{ name: '', error: outcome.error }]);
      router.refresh();
      if (outcome.failed.length) setFailures(outcome.failed);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('recognize.review.title')}
      footer={
        <DialogButtons form="kind-review" onCancel={onClose} pending={pending} disabled={!chosen.length} icon="check" label={t('recognize.review.submit', { count: chosen.length })}>
          <button type="button" className="btn" disabled={pending || !rest.length} onClick={() => finish(() => keepKindsAction(projectId, rest.map((item) => item.id)))}>
            {t('recognize.review.keep', { count: rest.length })}
          </button>
        </DialogButtons>
      }
    >
      <form
        id="kind-review"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          finish(() => correctKindsAction(projectId, chosen.map((item) => ({ id: item.id, kind: drafts[item.id].kind, ...(drafts[item.id].address ? { address: drafts[item.id].address } : {}) }))));
        }}
      >
        <p className="small muted">{t('recognize.review.body')}</p>
        <ul className="kind-review">
          {suggestions.map((item) => {
            const draft = drafts[item.id];
            const needsAddress = draft.kind === 'zitadel' && !item.address;
            return (
              <li key={item.id} data-on={draft.picked}>
                <label className="check">
                  <input type="checkbox" checked={draft.picked} onChange={(event) => patch(item.id, { picked: event.target.checked })} aria-label={item.name} />
                  <ResourceMark kind={draft.kind} variant={draft.kind === item.suggested ? (item.engine ?? item.framework ?? null) : null} size={18} />
                  <span className="kind-review-name">
                    <strong className="break">{item.name}</strong>
                    <span className="xs muted break">{reasonOf(item)}</span>
                  </span>
                </label>
                <div className="kind-review-change">
                  <span className="xs muted">{t(`kind.${item.kind}`)}</span>
                  <Icon name="chevron" size={12} />
                  <SelectBox className="select" aria-label={t('recognize.review.newKind', { name: item.name })} value={draft.kind} onChange={(event) => patch(item.id, { kind: event.target.value as Correctable, picked: true })}>
                    {CORRECTABLE_KINDS.filter((kind) => kind !== item.kind).map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`kind.${kind}`)}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                {needsAddress && draft.picked ? (
                  <div className="field kind-review-address">
                    <label htmlFor={`kr-${item.id}`}>{t('zitadel.field.url')}</label>
                    <input id={`kr-${item.id}`} className="input mono" type="url" required placeholder="https://auth.example.com" value={draft.address} onChange={(event) => patch(item.id, { address: event.target.value })} />
                    <span className="hint">{t('zitadel.field.urlHint')}</span>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {failures.length ? (
          <div className="error-text small" role="alert">
            {failures.map((failure) => (
              <div key={failure.name}>{[failure.name, t(failure.error as MessageKey)].filter(Boolean).join(' · ')}</div>
            ))}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function KindReview({ projectId, suggestions }: { projectId: string; suggestions: KindSuggestion[] }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  if (!suggestions.length) return null;
  const names = suggestions.slice(0, 3).map((item) => item.name.split(' · ').at(-1)).join(', ');
  return (
    <>
      <Notice tone="warn">
        <div className="row wrap op-remote-add">
          <span className="grow">{t(suggestions.length > 3 ? 'recognize.notice.more' : 'recognize.notice.lede', { count: suggestions.length, names, rest: suggestions.length - 3 })}</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpen(true)}>
            <Icon name="check" size={14} />
            {t('recognize.notice.open')}
          </button>
        </div>
      </Notice>
      {open ? <ReviewDialog projectId={projectId} suggestions={suggestions} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
