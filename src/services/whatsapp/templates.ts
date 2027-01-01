import type { OutTemplate } from '@/core/botflow/message';
import { payloadOf } from '@/core/botflow/message';
import { TEMPLATE_CODES } from '@/core/whatsapp/hints';
import type { ListProblem } from '@/core/whatsapp/accounts';
import type { TemplateProblem } from '@/core/whatsapp/template-failure';
import { gapProblem, nearLanguages, problemOfMeta, problemText } from '@/core/whatsapp/template-failure';
import type { TemplateFit } from '@/core/whatsapp/template-fit';
import { fitTemplate } from '@/core/whatsapp/template-fit';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { readTemplates } from '@/core/whatsapp/templates';
import { patchChannelConfig } from '@/services/bots/channels';
import type { SentMessage, TemplateAccess } from './api';
import { WhatsAppError, graphCall, metaDetail } from './api';

const FIELDS = 'id,name,language,status,category,parameter_format,components,quality_score,rejected_reason';
const PAGE = 200;
const MAX_PAGES = 60;
const BUDGET_MS = 25_000;
const MAX_ACCOUNTS = 10;
const MAX_TRIES = 3;
export const LIST_FRESH_MS = 10 * 60_000;
const LIST_KEPT_MS = 24 * 3_600_000;
const JUST_NOW_MS = 5_000;

export interface TemplateList {
  templates: TemplateDefinition[];
  wabaId: string;
  at: number;
  partial: boolean;
}

interface Shelf {
  list: TemplateList | null;
  stale: boolean;
  pending: Promise<TemplateList> | null;
}

const holder = globalThis as unknown as { __wizmoniTemplates?: Map<string, Shelf> };
const shelves = (holder.__wizmoniTemplates ??= new Map<string, Shelf>());

export class TemplateListError extends Error {
  constructor(
    readonly problem: ListProblem,
    readonly detail: string,
  ) {
    super(detail || problem);
    this.name = 'TemplateListError';
  }
}

function listError(error: unknown): TemplateListError {
  if (error instanceof TemplateListError) return error;
  if (!(error instanceof WhatsAppError)) return new TemplateListError('failed', error instanceof Error ? error.message : String(error));
  const { reason, status, detail } = error;
  const number = Number(reason);
  if (reason === '0' || reason === '190' || status === 401) return new TemplateListError('token', detail);
  if (reason === '3' || reason === '10' || (number >= 200 && number <= 299)) return new TemplateListError('permission', detail);
  if (reason === '100' || reason === '33') return new TemplateListError('account', detail);
  return new TemplateListError(status === 0 ? 'unreachable' : 'failed', detail);
}

interface Page {
  data?: unknown[];
  paging?: { cursors?: { after?: string }; next?: string };
}

async function findAccount(access: TemplateAccess): Promise<string> {
  const { token, version } = access;
  const given = await graphCall<Page>(token, version, 'me/assigned_whatsapp_business_accounts?fields=id,name&limit=100');
  const accounts = (given.data ?? []).flatMap((item) => (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' ? [(item as { id: string }).id] : []));
  for (const account of accounts.slice(0, MAX_ACCOUNTS)) {
    const numbers = await graphCall<Page>(token, version, `${encodeURIComponent(account)}/phone_numbers?fields=id,display_phone_number&limit=100`).catch(() => ({ data: [] }) as Page);
    const own = (numbers.data ?? []).some((item) => {
      const { id, display_phone_number: shown } = (item ?? {}) as { id?: unknown; display_phone_number?: unknown };
      return access.phoneNumberId ? id === access.phoneNumberId : typeof shown === 'string' && shown.replace(/\D/g, '') === access.phone;
    });
    if (!own) continue;
    await patchChannelConfig(access.channelId, { waba: account }).catch(() => undefined);
    return account;
  }
  throw new TemplateListError('account', '');
}

async function readList(access: TemplateAccess): Promise<TemplateList> {
  const started = Date.now();
  const wabaId = access.wabaId || (await findAccount(access));
  const found: unknown[] = [];
  let after = '';
  let partial = false;
  for (let page = 0; ; page += 1) {
    partial = page >= MAX_PAGES || Date.now() - started >= BUDGET_MS;
    if (partial) break;
    const answer = await graphCall<Page>(access.token, access.version, `${encodeURIComponent(wabaId)}/message_templates?fields=${FIELDS}&limit=${PAGE}${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    const data = Array.isArray(answer.data) ? answer.data : [];
    found.push(...data);
    after = answer.paging?.next || data.length >= PAGE ? (answer.paging?.cursors?.after ?? '') : '';
    if (!after || !data.length) break;
  }
  return { templates: readTemplates(found), wabaId, at: Date.now(), partial };
}

export async function listTemplates(access: TemplateAccess, { maxAge = LIST_FRESH_MS }: { maxAge?: number } = {}): Promise<TemplateList> {
  const shelf = shelves.get(access.channelId) ?? { list: null, stale: false, pending: null };
  shelves.set(access.channelId, shelf);
  if (shelf.list && !shelf.stale && Date.now() - shelf.list.at <= maxAge && (!access.wabaId || access.wabaId === shelf.list.wabaId)) return shelf.list;
  shelf.pending ??= readList(access)
    .then((list) => {
      shelf.stale = false;
      return (shelf.list = list);
    })
    .finally(() => {
      shelf.pending = null;
    });
  try {
    return await shelf.pending;
  } catch (error) {
    throw listError(error);
  }
}

export function knownTemplates(channelId: string): TemplateList | null {
  const list = shelves.get(channelId)?.list ?? null;
  return list && Date.now() - list.at <= LIST_KEPT_MS ? list : null;
}

export function forgetTemplates(channelId: string): void {
  shelves.delete(channelId);
}

export function changeKnownTemplate(channelId: string, name: string, language: string, change: Partial<Pick<TemplateDefinition, 'status' | 'quality' | 'category' | 'reason'>>): void {
  const shelf = shelves.get(channelId);
  if (!shelf?.list) return;
  shelf.stale = true;
  shelf.list = { ...shelf.list, templates: shelf.list.templates.map((item) => (item.name === name && item.language === language ? { ...item, ...change } : item)) };
}

export class TemplateRefused extends WhatsAppError {
  constructor(
    readonly problem: TemplateProblem,
    readonly from: WhatsAppError | null = null,
  ) {
    super(from?.code ?? 'template', from?.status || 400, from?.message ?? problem.key, from?.meta ?? null);
    this.name = 'TemplateRefused';
  }

  override get detail(): string {
    return problemText(this.problem, this.meta ? metaDetail(this.meta) : (this.from?.message ?? ''));
  }
}

export interface TemplateSend {
  out: OutTemplate;
  access: TemplateAccess | null;
  send: (out: OutTemplate) => Promise<SentMessage>;
}

type Attempt = Pick<TemplateFit, 'out' | 'changes'>;

export type SentTemplate = SentMessage & Attempt;

export async function sendTemplate({ out, access, send }: TemplateSend): Promise<SentTemplate> {
  const gap = gapProblem(out);
  if (gap) throw new TemplateRefused(gap);
  const asked: Attempt = { out, changes: [] };
  const tried = new Set<string>();
  const failures: WhatsAppError[] = [];
  const attempt = async (next: Attempt): Promise<SentTemplate | null> => {
    const request = JSON.stringify(payloadOf(next.out));
    if (tried.has(request) || tried.size >= MAX_TRIES) return null;
    tried.add(request);
    try {
      return { ...(await send(next.out)), out: next.out, changes: next.changes };
    } catch (error) {
      if (!(error instanceof WhatsAppError) || !TEMPLATE_CODES.has(error.reason)) throw error;
      failures.push(error);
      return null;
    }
  };
  const known = access ? knownTemplates(access.channelId) : null;
  const early = known ? fitTemplate(known.templates, out) : null;
  const first = await attempt(early && !early.problems.length ? early : asked);
  if (first) return first;
  const fresh = access ? await listTemplates(access, { maxAge: JUST_NOW_MS }).catch(() => null) : null;
  if (fresh && (!fresh.partial || fresh.templates.some((template) => template.name === out.name))) {
    const fit = fitTemplate(fresh.templates, out);
    const [problem] = fit.problems;
    if (problem) throw new TemplateRefused({ key: `fit.${problem.key}`, params: problem.params }, failures[0]);
    const again = (await attempt(fit)) ?? (await attempt(asked));
    if (again) return again;
  } else {
    for (const language of nearLanguages(out.language)) {
      if (failures.at(-1)?.reason !== '132001') break;
      const again = await attempt({ out: { ...out, language }, changes: [{ key: 'language', params: { from: out.language, to: language } }] });
      if (again) return again;
    }
  }
  const failure = failures.find((item) => item.reason !== '132001') ?? failures[0];
  const problem = problemOfMeta(out, failure.reason, failure.meta?.details || failure.meta?.text || failure.message);
  throw problem ? new TemplateRefused(problem, failure) : failure;
}
