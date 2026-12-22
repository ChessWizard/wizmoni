'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Segmented } from '@/shared/ui/interactive';
import { Notice, PageHead, Trail } from '@/shared/ui/primitives';
import type { DraftProjectOption } from './bot-drafter';
import { BotDrafter } from './bot-drafter';
import { NewBotForm } from './new-bot-form';

type Mode = 'describe' | 'manual';

export function NewBot({ projects, canGrant, problem, canSetUp }: { projects: DraftProjectOption[]; canGrant: boolean; problem: string | null; canSetUp: boolean }) {
  const t = useTranslator();
  const [mode, setMode] = useState<Mode>(problem ? 'manual' : 'describe');
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }]} />}
        title={t('bots.new')}
        lede={t(mode === 'describe' ? 'bots.draft.lede' : 'bots.newLede')}
        actions={
          <Segmented<Mode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'describe', label: t('bots.new.describe') },
              { value: 'manual', label: t('bots.new.manual') },
            ]}
          />
        }
      />
      <div hidden={mode !== 'describe'}>
        {problem ? (
          <Notice tone="warn">
            {t(problem as MessageKey)} {canSetUp ? <Link href="/settings?tab=assistant">{t('bots.draft.setUp')}</Link> : null}
          </Notice>
        ) : (
          <BotDrafter projects={projects} canGrant={canGrant} />
        )}
      </div>
      <div hidden={mode !== 'manual'}>
        <NewBotForm projects={canGrant ? projects : []} canGrant={canGrant} />
      </div>
    </div>
  );
}
