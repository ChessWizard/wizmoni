'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Amount } from '@/core/bots/amounts';
import { BOT_NAME_MAX } from '@/core/bots/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AdviceView, AdvisorData } from '@/services/bots/advisor';
import type { FlowsDetail } from '@/services/bots/flow-views';
import type { MeetingListItem } from '@/services/bots/meetings';
import type { SourceUseView } from '@/services/bots/source-log';
import type { SourceView } from '@/services/bots/sources';
import type { BotStorageView } from '@/services/bots/storage';
import type { BotDetail } from '@/services/bots/views';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Choices } from '@/shared/ui/choices';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, PageHead, Trail } from '@/shared/ui/primitives';
import type { TabNavItem } from '@/shared/ui/tab-nav';
import { TabNav } from '@/shared/ui/tab-nav';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteBotAction, duplicateBotAction, setBotEnabledAction } from '../actions';
import { AdvisorBoard } from '../advisor/advisor-page';
import { BotFlows } from '../flows/list';
import type { BotTab } from '../tabs';
import { BOT_TABS, BOT_TAB_FEATURE } from '../tabs';
import type { SendingNumber } from '../templates/send-dialog';
import { BotAccess } from './bot-access';
import { BotChannels } from './bot-channels';
import { BotClaude } from './bot-claude';
import type { ConversationsShown } from './bot-conversations';
import { BotConversations } from './bot-conversations';
import { ExportBot } from './bot-export';
import { BotIdentity } from './bot-identity';
import { BotKnowledge } from './bot-knowledge';
import { BotMeetings } from './bot-meetings';
import { BotOverview } from './bot-overview';
import { BotSources } from './bot-sources';
import { BotStorage } from './bot-storage';

const TAB_ICON = { overview: 'overview', identity: 'bot', claude: 'assistant', flows: 'split', access: 'shield', knowledge: 'book', sources: 'globe', channels: 'link', conversations: 'message', meetings: 'video', storage: 'database' } as const;

function sendingNumbers(channels: BotDetail['channels']): SendingNumber[] {
  return channels.flatMap(({ id, provider, enabled, needsKeys, whatsapp }) => (provider === 'whatsapp' && whatsapp && enabled && !needsKeys ? [{ id, label: [whatsapp.verifiedName, whatsapp.displayPhone || (whatsapp.settings.phone ? `+${whatsapp.settings.phone}` : whatsapp.settings.phoneNumberId)].filter(Boolean).join(' · ') }] : []));
}

function DuplicateButton({ botId, name }: { botId: string; name: string }) {
  const t = useTranslator();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      const saved = await duplicateBotAction(botId, value);
      setResult(saved);
      if (saved && 'ok' in saved && saved.id) router.push(`/bots/${saved.id}`);
    });
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          setValue(t('bots.copyName', { name }).slice(0, BOT_NAME_MAX));
          setResult(null);
          setOpen(true);
        }}
      >
        {t('bots.duplicate')}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('bots.duplicateTitle', { name })}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending || !value.trim()} onClick={submit}>
              {t('bots.duplicate')}
            </button>
          </>
        }
      >
        <div className="stack">
          <p className="small muted">{t('bots.duplicateBody')}</p>
          <div className="field">
            <label htmlFor="bot-copy-name">{t('bots.field.name')}</label>
            <input id="bot-copy-name" className="input" value={value} maxLength={BOT_NAME_MAX} onChange={(event) => setValue(event.target.value)} />
          </div>
          <FormResultLine result={result} />
        </div>
      </Modal>
    </>
  );
}

function DeleteBot({ botId, name, store, disabled, onResult }: { botId: string; name: string; store: string | null; disabled: boolean; onResult: (result: FormResult) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [copies, setCopies] = useState<'leave' | 'delete'>('leave');
  return (
    <ConfirmButton
      small
      variant="danger"
      icon="trash"
      label={t('common.delete')}
      title={t('bots.deleteTitle', { name })}
      body={
        store ? (
          <div className="stack">
            <span>{t('bots.deleteBody')}</span>
            <Choices<'leave' | 'delete'> name="bot-copies" label={t('bots.deleteCopies', { name: store })} value={copies} onChange={setCopies} options={(['leave', 'delete'] as const).map((value) => ({ value, title: t(`bots.deleteCopies.${value}`), about: t(`bots.deleteCopies.${value}Hint`) }))} />
          </div>
        ) : (
          t('bots.deleteBody')
        )
      }
      confirmLabel={t('common.delete')}
      disabled={disabled}
      onConfirm={async () => {
        const done = await deleteBotAction(botId, copies);
        onResult(done);
        if (done && 'ok' in done) router.push('/bots');
      }}
    />
  );
}

export interface SourcesData {
  sources: SourceView[];
  uses: { items: SourceUseView[]; next: string | null };
}

export interface FlowsData {
  detail: FlowsDetail;
  problem: string | null;
  locale: Locale;
}

export interface AdvisorTab {
  data: AdvisorData;
  initial: AdviceView | null;
  locale: Locale;
}

function ClaudeTab({ data, advisor }: { data: BotDetail; advisor: AdvisorTab }) {
  const t = useTranslator();
  const [view, setView] = useState<'talk' | 'form'>('talk');
  return (
    <div className="stack">
      <Segmented<'talk' | 'form'>
        value={view}
        onChange={setView}
        options={[
          { value: 'talk', label: t('bots.advisor.view.talk') },
          { value: 'form', label: t('bots.advisor.view.form') },
        ]}
      />
      <div hidden={view !== 'talk'}>
        <AdvisorBoard {...advisor} />
      </div>
      <div hidden={view !== 'form'}>
        <BotClaude data={data} />
      </div>
    </div>
  );
}

export function BotScreen({ data, tab, conversations, storage = null, meetings, sources = null, flows = null, advisor = null }: { data: BotDetail; tab: BotTab; conversations: (ConversationsShown & { person: string }) | null; storage?: BotStorageView | null; meetings: MeetingListItem[] | null; sources?: SourcesData | null; flows?: FlowsData | null; advisor?: AdvisorTab | null }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const { bot } = data;
  const counts: Partial<Record<BotTab, number | Amount>> = { flows: data.flowCount, access: data.grants.length, knowledge: data.knowledge.length, sources: data.sourceCount, channels: data.channels.length, conversations: data.stats.total, meetings: data.stats.meetings };
  const shown = (count: number | Amount | undefined) => (count === undefined ? '' : ` · ${typeof count === 'number' ? format.number(count) : format.amount(count)}`);
  const items: TabNavItem[] = BOT_TABS.filter((value) => !BOT_TAB_FEATURE[value] || allowed(BOT_TAB_FEATURE[value])).map((value) => ({
    href: value === 'overview' ? `/bots/${bot.id}` : `/bots/${bot.id}?tab=${value}`,
    label: `${t(`bots.tab.${value}`)}${shown(counts[value])}`,
    icon: TAB_ICON[value],
    on: tab === value,
  }));

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }]} />}
        title={
          <span className="row wrap">
            {bot.name}
            <Chip tone={bot.enabled ? 'ok' : 'muted'}>{bot.enabled ? t('bots.on') : t('bots.off')}</Chip>
            <Chip tone="accent">{t(`bots.purpose.${bot.purpose}`)}</Chip>
            <Chip tone={bot.audience === 'external' ? 'warn' : 'info'}>{t(`bots.audience.${bot.audience}`)}</Chip>
          </span>
        }
        lede={bot.description || t(`bots.purpose.${bot.purpose}Hint`)}
        actions={
          allowed('bots.manage') ? (
          <>
            {allowed('bots.transfer') ? <ExportBot data={data} /> : null}
            <button type="button" className={bot.enabled ? 'btn btn-sm' : 'btn btn-sm btn-primary'} disabled={pending} onClick={() => start(async () => setResult(await setBotEnabledAction(bot.id, !bot.enabled)))}>
              {bot.enabled ? t('bots.disable') : t('bots.enable')}
            </button>
            <DuplicateButton botId={bot.id} name={bot.name} />
            <DeleteBot botId={bot.id} name={bot.name} store={data.store} disabled={pending} onResult={setResult} />
          </>
          ) : allowed('bots.transfer') ? (
            <ExportBot data={data} />
          ) : null
        }
      />
      <FormResultLine result={result} />
      {!data.keyReady ? <Notice tone="warn">{t('bots.noKey')}</Notice> : null}
      {!data.jobsOn ? <Notice tone="warn">{t('bots.jobsOff')}</Notice> : null}
      <TabNav label={t('bots.tabs')} items={items} skeleton={tab === 'conversations' || tab === 'meetings' ? 'list' : 'form'} />
      {tab === 'overview' ? <BotOverview data={data} /> : null}
      {tab === 'identity' ? <BotIdentity bot={bot} /> : null}
      {tab === 'claude' && advisor ? <ClaudeTab data={data} advisor={advisor} /> : null}
      {tab === 'flows' && flows ? <BotFlows botId={bot.id} name={bot.name} enabled={bot.enabled} language={bot.config.language} detail={flows.detail} outside={bot.config.outside} flowIntro={bot.config.flowIntro} timeZone={bot.config.timeZone} problem={flows.problem} locale={flows.locale} /> : null}
      {tab === 'access' ? <BotAccess bot={bot} grants={data.grants} projects={data.projects} /> : null}
      {tab === 'knowledge' ? <BotKnowledge bot={bot} entries={data.knowledge} /> : null}
      {tab === 'sources' && sources ? <BotSources botId={bot.id} sources={sources.sources} uses={sources.uses} /> : null}
      {tab === 'channels' ? <BotChannels data={data} /> : null}
      {tab === 'conversations' && conversations ? <BotConversations botId={bot.id} initial={conversations} person={conversations.person} numbers={bot.enabled ? sendingNumbers(data.channels) : []} /> : null}
      {tab === 'meetings' && meetings ? <BotMeetings data={data} meetings={meetings} /> : null}
      {tab === 'storage' && storage ? <BotStorage key={`${storage.storeId}:${JSON.stringify(storage.storage)}`} botId={bot.id} name={bot.name} view={storage} /> : null}
    </div>
  );
}
