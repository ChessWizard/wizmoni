import type { BotChannel } from '@prisma/client';
import type { KnownTemplates } from '@/core/botflow/check';
import { trackingBase } from '@/core/botflow/templates';
import type { TemplateAccount } from '@/core/whatsapp/accounts';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { templatesOfFlows } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { publicUrl } from '@/services/paths';
import { whatsappLink } from '@/services/whatsapp/link';
import { TemplateListError, knownTemplates, listTemplates } from '@/services/whatsapp/templates';
import { botChannels, channelSettings } from './channels';
import { liveFlows } from './flows';

async function accountOf(row: BotChannel, maxAge: number | undefined): Promise<TemplateAccount | null> {
  const settings = row.provider === 'whatsapp' ? channelSettings(row, whatsappStoredSchema) : null;
  if (!settings) return null;
  const known = knownTemplates(row.id);
  const base: TemplateAccount = { id: row.id, number: numberLabel(settings) || settings.phoneNumberId, via: settings.via, enabled: row.enabled, templates: known?.templates ?? null, partial: known?.partial ?? false, at: known?.at ?? null, problem: null, detail: '' };
  const access = whatsappLink(row)?.client.templates;
  if (!access) return { ...base, problem: 'off' };
  try {
    const { templates, partial, at } = await listTemplates(access, maxAge === undefined ? {} : { maxAge });
    return { ...base, templates, partial, at };
  } catch (error) {
    return { ...base, problem: error instanceof TemplateListError ? error.problem : 'failed', detail: error instanceof TemplateListError ? error.detail : '' };
  }
}

export async function templateAccounts(botId: string, maxAge?: number): Promise<TemplateAccount[]> {
  const accounts = await Promise.all((await botChannels(botId)).map((row) => accountOf(row, maxAge)));
  return accounts.filter((account): account is TemplateAccount => account !== null);
}

const LIST_WAIT_MS = 8_000;

export async function refreshLists(botId: string, maxAge?: number): Promise<void> {
  await Promise.race([templateAccounts(botId, maxAge).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LIST_WAIT_MS).unref?.())]);
}

export async function flowTemplates(botId: string): Promise<TemplateDefinition[]> {
  return templatesOfFlows([...(await liveFlows(botId)).values()].map((flow) => flow.definition), trackingBase(publicUrl('') ?? ''));
}

export async function channelTemplates(row: BotChannel, maxAge?: number): Promise<TemplateAccount | null> {
  return accountOf(row, maxAge);
}

export function knownLists(numbers: readonly { id: string; phone: string; enabled: boolean }[]): KnownTemplates[] {
  const live = numbers.filter((number) => number.enabled);
  return (live.length ? live : numbers).flatMap((number) => {
    const list = knownTemplates(number.id);
    return list ? [{ number: number.phone ? `+${number.phone}` : '', templates: list.templates, partial: list.partial }] : [];
  });
}
