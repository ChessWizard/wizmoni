import type { WhatsAppNews } from '@/core/whatsapp/events';
import { channelTrouble } from '@/core/whatsapp/hints';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { numberKey } from '@/core/whatsapp/model';
import type { ChannelWithBot } from '@/services/bots/channels';
import { patchChannelConfig, setChannelState } from '@/services/bots/channels';
import { appendMessage, moveContact, recordChange, recordMarketing, recordReaction } from '@/services/bots/conversations';
import type { TemplateAccess } from '@/services/whatsapp/api';
import { changeKnownTemplate, listTemplates } from '@/services/whatsapp/templates';

export function hasNews(news: WhatsAppNews, settings: Pick<WhatsAppStored, 'waba'>): boolean {
  return Boolean(news.account && news.account !== settings.waba) || [news.reactions, news.changes, news.moves, news.choices, news.templates, news.errors].some((list) => list.length > 0);
}

export async function takeNews(channel: ChannelWithBot, settings: WhatsAppStored, access: TemplateAccess | null, news: WhatsAppNews): Promise<void> {
  const number = numberKey(settings);
  if (news.account && news.account !== settings.waba) await patchChannelConfig(channel.id, { waba: news.account });
  for (const { id, emoji } of news.reactions) await recordReaction(channel.id, id, emoji);
  for (const change of news.changes) await recordChange(channel.id, change);
  for (const move of news.moves) {
    const thread = await moveContact(channel.id, number, move);
    if (thread) await appendMessage(thread, { role: 'note', author: channel.bot.name, text: move.phone ? `+${move.phone}` : (move.userId ?? ''), meta: { event: 'moved' }, at: new Date(move.at) });
  }
  for (const choice of news.choices) {
    const thread = await recordMarketing(channel.id, number, choice);
    if (thread) await appendMessage(thread, { role: 'note', author: channel.bot.name, text: choice.stopped ? 'stopped' : 'allowed', meta: { event: 'marketing', to: choice.stopped ? 'stopped' : 'allowed' }, at: new Date(choice.at) });
  }
  const own = settings.wabaId || settings.waba || news.account;
  const templates = news.templates.filter((item) => !own || item.account === own);
  for (const { name, language, status, quality, category, reason } of templates) {
    changeKnownTemplate(channel.id, name, language, { ...(status ? { status } : {}), ...(quality ? { quality } : {}), ...(category ? { category } : {}), ...(reason !== undefined ? { reason } : {}) });
  }
  if (templates.length && access) await listTemplates(access).catch(() => undefined);
  const trouble = news.errors.find((error) => error.code && channelTrouble({ code: error.code, status: 400 }));
  if (trouble) await setChannelState(channel.id, { status: 'error', lastError: trouble.text });
}
