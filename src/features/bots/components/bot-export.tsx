'use client';

import { useState, useTransition } from 'react';
import type { BotPart } from '@/core/bots/transfer';
import { BOT_PARTS, EXPORT_FEATURE } from '@/core/bots/transfer';
import { downloadText } from '@/shared/lib/download';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BotDetail } from '@/services/bots/views';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { fileName } from '../flows/runs';
import { exportBotAction } from '../transfer-actions';
import type { PartRow } from './bot-parts';
import { BotParts } from './bot-parts';

export function ExportBot({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const locale = useLocale();
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState<{ flow: string; step: string }[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const counts: Record<BotPart, number | null> = { knowledge: data.knowledge.length, sources: data.sourceCount, flows: data.flowCount, channels: data.channels.length, access: data.grants.length, people: null };
  const rows: PartRow[] = BOT_PARTS.map((part) => ({ part, count: counts[part], hint: t(`bots.transfer.partHint.${part}`), blocked: allowed(EXPORT_FEATURE[part]) ? null : t('bots.transfer.forbidden') }));
  const [parts, setParts] = useState<BotPart[]>(() => rows.filter((row) => !row.blocked).map((row) => row.part));

  const run = () =>
    start(async () => {
      setError(null);
      setSaved(null);
      const made = await exportBotAction(data.bot.id, parts);
      if ('error' in made) {
        setError(made.error);
        return;
      }
      const name = `${fileName(made.name)}.json`;
      downloadText(name, made.text, 'application/json');
      setWritten(made.written);
      setSaved(name);
    });

  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          setError(null);
          setSaved(null);
          setWritten([]);
          setOpen(true);
        }}
      >
        <Icon name="download" size={14} />
        {t('bots.transfer.export')}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('bots.transfer.exportTitle', { name: data.bot.name })}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              {t(saved ? 'common.close' : 'common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={run}>
              <Icon name={pending ? 'refresh' : 'download'} size={15} className={pending ? 'spin' : undefined} />
              {t('bots.transfer.download')}
            </button>
          </>
        }
      >
        <div className="stack">
          <p className="small muted">{t('bots.transfer.exportBody')}</p>
          <BotParts label={t('bots.transfer.whatExport')} rows={rows} chosen={parts} disabled={pending} onChange={setParts} />
          <p className="hint">{t('bots.transfer.noSecrets')}</p>
          {written.length ? <Notice tone="warn">{t('bots.transfer.written', { steps: written.map((item) => `${item.flow} › ${item.step}`).join(', ') })}</Notice> : null}
          {saved ? <p className="ok-text small">{t('bots.transfer.saved', { file: saved })}</p> : null}
          {error ? <p className="error-text small">{translateDynamic(locale, error, undefined, error)}</p> : null}
        </div>
      </Modal>
    </>
  );
}
