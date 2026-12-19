'use client';

import { useState, useTransition } from 'react';
import { KNOWLEDGE_ENTRY_MAX, KNOWLEDGE_MAX_ENTRIES, KNOWLEDGE_TITLE_MAX, KNOWLEDGE_TOTAL_MAX, knowledgeSize } from '@/core/bots/model';
import type { KnowledgeView } from '@/services/bots/repo';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteKnowledgeAction, moveKnowledgeAction, saveKnowledgeAction } from '../actions';

interface Editing {
  id: string | null;
  title: string;
  content: string;
  enabled: boolean;
}

export function BotKnowledge({ botId, entries }: { botId: string; entries: KnowledgeView[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [listResult, setListResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const used = knowledgeSize(entries);

  const save = () =>
    start(async () => {
      if (!editing) return;
      const saved = await saveKnowledgeAction(botId, editing.id, { title: editing.title, content: editing.content, enabled: editing.enabled });
      setResult(saved);
      if (saved && 'ok' in saved) setEditing(null);
    });

  const open = (entry: KnowledgeView | null) => {
    setResult(null);
    setEditing(entry ? { id: entry.id, title: entry.title, content: entry.content, enabled: entry.enabled } : { id: null, title: '', content: '', enabled: true });
  };

  return (
    <div className="stack">
      <Panel
        title={t('bots.knowledge.title')}
        icon="book"
        actions={
          <button type="button" className="btn btn-sm btn-primary" disabled={entries.length >= KNOWLEDGE_MAX_ENTRIES} onClick={() => open(null)}>
            <Icon name="plus" size={14} />
            {t('bots.knowledge.add')}
          </button>
        }
      >
        <div className="stack">
          <p className="small muted">{t('bots.knowledge.lede')}</p>
          <div className="row wrap xs muted">
            <span>{t('bots.knowledge.size', { used: format.number(used), max: format.number(KNOWLEDGE_TOTAL_MAX) })}</span>
            <span>·</span>
            <span>{t('bots.knowledge.count', { count: entries.length, max: KNOWLEDGE_MAX_ENTRIES })}</span>
          </div>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={KNOWLEDGE_TOTAL_MAX} aria-valuenow={used} aria-label={t('bots.knowledge.title')}>
            <span className={used / KNOWLEDGE_TOTAL_MAX > 0.9 ? 'fill warn' : 'fill'} style={{ width: `${Math.min(100, (used / KNOWLEDGE_TOTAL_MAX) * 100)}%` }} />
          </div>
          {entries.length ? (
            <div className="stack-xs">
              {entries.map((entry, index) => (
                <div key={entry.id} className="bot-card stack-xs">
                  <div className="row spread">
                    <div className="row" style={{ minWidth: 0 }}>
                      <strong className="trunc">{entry.title}</strong>
                      {entry.enabled ? null : <Chip>{t('bots.knowledge.off')}</Chip>}
                    </div>
                    <div className="row">
                      <button type="button" className="btn btn-sm btn-ghost" aria-label={t('bots.knowledge.up')} title={t('bots.knowledge.up')} disabled={pending || index === 0} onClick={() => start(async () => setListResult(await moveKnowledgeAction(botId, entry.id, -1)))}>
                        <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" aria-label={t('bots.knowledge.down')} title={t('bots.knowledge.down')} disabled={pending || index === entries.length - 1} onClick={() => start(async () => setListResult(await moveKnowledgeAction(botId, entry.id, 1)))}>
                        <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => open(entry)}>
                        {t('common.edit')}
                      </button>
                      <ConfirmButton
                        small
                        variant="danger"
                        icon="trash"
                        label={t('common.delete')}
                        title={t('bots.knowledge.deleteTitle', { title: entry.title })}
                        body={t('bots.knowledge.deleteBody')}
                        confirmLabel={t('common.delete')}
                        disabled={pending}
                        onConfirm={async () => setListResult(await deleteKnowledgeAction(botId, entry.id))}
                      />
                    </div>
                  </div>
                  <p className="small bot-clamp">{entry.content}</p>
                  <span className="xs muted">{t('bots.knowledge.meta', { characters: format.number(entry.content.length), time: format.ago(entry.updatedAt) })}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty title={t('bots.knowledge.empty')} body={t('bots.knowledge.emptyBody')} />
          )}
          <FormResultLine result={listResult} />
        </div>
      </Panel>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        size="lg"
        title={editing?.id ? t('bots.knowledge.edit') : t('bots.knowledge.add')}
        footer={
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={pending || !editing?.title.trim() || !editing?.content.trim()} onClick={save}>
              {t('common.save')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </button>
          </div>
        }
      >
        {editing ? (
          <div className="form">
            <div className="field">
              <label htmlFor="knowledge-title">{t('bots.knowledge.entryTitle')}</label>
              <input id="knowledge-title" className="input" value={editing.title} maxLength={KNOWLEDGE_TITLE_MAX} onChange={(event) => setEditing({ ...editing, title: event.target.value })} placeholder={t('bots.knowledge.titlePlaceholder')} />
            </div>
            <div className="field">
              <label htmlFor="knowledge-content">{t('bots.knowledge.content')}</label>
              <textarea id="knowledge-content" className="input" rows={14} value={editing.content} maxLength={KNOWLEDGE_ENTRY_MAX} onChange={(event) => setEditing({ ...editing, content: event.target.value })} placeholder={t('bots.knowledge.contentPlaceholder')} />
              <span className="hint">
                {t('bots.knowledge.contentHint')} · {format.number(editing.content.length)}/{format.number(KNOWLEDGE_ENTRY_MAX)}
              </span>
            </div>
            <label className="check">
              <input type="checkbox" checked={editing.enabled} onChange={(event) => setEditing({ ...editing, enabled: event.target.checked })} />
              {t('bots.knowledge.enabled')}
            </label>
            <FormResultLine result={result} />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
