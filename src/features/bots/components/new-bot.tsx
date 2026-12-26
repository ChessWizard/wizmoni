'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Segmented } from '@/shared/ui/interactive';
import { Notice, PageHead, Trail } from '@/shared/ui/primitives';
import type { DraftProjectOption, DraftStart } from './bot-drafter';
import { BotDrafter } from './bot-drafter';
import { BotImport } from './bot-import';
import { NewBotForm } from './new-bot-form';

type Mode = 'describe' | 'manual' | 'file';

export function NewBot({ projects, canGrant, problem, canSetUp, start = null, fromFile = false }: { projects: DraftProjectOption[]; canGrant: boolean; problem: string | null; canSetUp: boolean; start?: DraftStart | null; fromFile?: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const describes = allowed('bots.claude');
  const brings = allowed('bots.transfer');
  const modes: Mode[] = [...(describes ? (['describe'] as const) : []), 'manual', ...(brings ? (['file'] as const) : [])];
  const [mode, setMode] = useState<Mode>(fromFile && brings ? 'file' : problem || !describes ? 'manual' : 'describe');
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }]} />}
        title={t('bots.new')}
        lede={t(mode === 'describe' ? 'bots.draft.lede' : mode === 'file' ? 'bots.transfer.lede' : 'bots.newLede')}
        actions={
          modes.length > 1 ? <Segmented<Mode> value={mode} onChange={setMode} options={modes.map((value) => ({ value, label: t(`bots.new.${value}`) }))} /> : undefined
        }
      />
      <div hidden={mode !== 'describe'}>
        {problem ? (
          <Notice tone="warn">
            {t(problem as MessageKey)} {canSetUp ? <Link href="/settings?tab=assistant">{t('bots.draft.setUp')}</Link> : null}
          </Notice>
        ) : (
          <BotDrafter projects={projects} canGrant={canGrant} start={start} />
        )}
      </div>
      <div hidden={mode !== 'manual'}>
        <NewBotForm projects={canGrant ? projects : []} canGrant={canGrant} />
      </div>
      {brings ? (
        <div hidden={mode !== 'file'}>
          <BotImport />
        </div>
      ) : null}
    </div>
  );
}
