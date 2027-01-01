'use client';

import type { EntryView, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import type { Flash } from './env-bits';
import { ApprovalFields, ErrorLine, NameList, useChange } from './env-bits';

export function RemoveDialog({ data, environment, entries, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; entries: readonly EntryView[]; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const change = useChange(data, environment, onDone);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('env.select.title', { count: entries.length, name: environment.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-danger" disabled={change.pending || !entries.length} onClick={() => change.run({ op: 'delete', ids: entries.map((entry) => entry.id) })}>
            {change.asks ? t('env.approval.ask') : t('env.entry.deleteSure')}
          </button>
        </>
      }
    >
      <div className="stack">
        <Notice tone="warn">{t('env.select.body')}</Notice>
        <NameList names={entries.map((entry) => entry.key)} max={60} />
        <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} />
        <ErrorLine {...(change.failure ?? { error: null })} />
      </div>
    </Modal>
  );
}
