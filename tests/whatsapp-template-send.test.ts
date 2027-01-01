import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutTemplate } from '@/core/botflow/message';
import { payloadOf } from '@/core/botflow/message';
import { emptyFlow, templateStepSchema } from '@/core/botflow/model';
import type { TemplateAccount } from '@/core/whatsapp/accounts';
import { choosable, filterTemplates, knownFrom, listedTemplates } from '@/core/whatsapp/accounts';
import { asApproved, templateBrief } from '@/core/whatsapp/brief';
import { measuredLink, newTemplateStep, stepFromTemplate, teamTemplate } from '@/core/whatsapp/template-step';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { readTemplate } from '@/core/whatsapp/templates';
import type { TemplateAccess } from '@/services/whatsapp/api';
import type { WhatsAppError } from '@/services/whatsapp/api';
import { whatsappClient } from '@/services/whatsapp/api';
import type { TemplateListError } from '@/services/whatsapp/templates';
import { TemplateRefused, forgetTemplates, listTemplates, sendTemplate } from '@/services/whatsapp/templates';
import { failureText } from '@/shared/i18n/flow-texts';
import { createTranslator } from '@/shared/i18n/translate';

const patched: [string, object][] = [];
vi.mock('@/services/bots/channels', () => ({ patchChannelConfig: async (id: string, change: object) => void patched.push([id, change]) }));

const t = createTranslator('en');
const raw = (extra: Record<string, unknown> = {}) => ({ id: '1', name: 'order_update', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} is on its way.', example: { body_text: [['Wizard', '1001']] } }], ...extra });
const read = (extra: Record<string, unknown> = {}) => readTemplate(raw(extra)) as TemplateDefinition;

type Answer = { status?: number; json: unknown };
let asked: string[] = [];
let bodies: Record<string, unknown>[] = [];
let answer: (url: URL, body: Record<string, unknown> | null) => Answer;

beforeEach(() => {
  asked = [];
  bodies = [];
  patched.length = 0;
  vi.stubGlobal('fetch', async (target: string, init: RequestInit = {}) => {
    const url = new URL(target);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    asked.push(`${url.pathname.replace(/^\/v[\d.]+\//, '')}${url.searchParams.get('after') ? `>${url.searchParams.get('after')}` : ''}`);
    if (body) bodies.push(body);
    const given = answer(url, body);
    return Response.json(given.json, { status: given.status ?? 200 });
  });
});

afterEach(() => vi.unstubAllGlobals());

let count = 0;
function accessFor(extra: Partial<TemplateAccess> = {}): TemplateAccess {
  const access = { token: 'token', version: 'v24.0', wabaId: '900', phoneNumberId: '55', phone: '', channelId: `channel-${(count += 1)}`, ...extra };
  forgetTemplates(access.channelId);
  return access;
}

const refusal = (code: number, details = ''): Answer => ({ status: 400, json: { error: { message: `(#${code}) no`, code, error_data: { details } } } });
const good: Answer = { json: { messages: [{ id: 'wamid.ok', message_status: 'accepted' }] } };
const lists = (...templates: object[]): Answer => ({ json: { data: templates } });
const client = () => whatsappClient({ token: 'token', version: 'v24.0', phoneNumberId: '55' });
const pass = (out: OutTemplate, access: TemplateAccess | null) => sendTemplate({ out, access, send: (next) => client().send({ to: '15551110022', userId: null }, payloadOf(next)) });
const order = (values: Record<string, string>, extra: Record<string, unknown> = {}) => teamTemplate(templateStepSchema.parse({ id: 'x', kind: 'template', template: 'order_update', language: 'en_US', text: 'Hi {{1}}, order {{2}} is on its way.', values, ...extra }), 0);
const FILLED = { 'body.1': 'Wizard', 'body.2': '#7' };

async function failureOf(work: Promise<unknown>): Promise<WhatsAppError> {
  return work.then(
    () => {
      throw new Error('it was sent');
    },
    (error: unknown) => error as WhatsAppError,
  );
}

describe('sending an approved template', () => {
  it('sends a template that fits in one request', async () => {
    answer = () => good;
    expect(await pass(order(FILLED), accessFor())).toMatchObject({ id: 'wamid.ok', held: false, changes: [] });
    expect(asked).toEqual(['55/messages']);
    expect(bodies[0]).toMatchObject({ to: '+15551110022', type: 'template', template: { name: 'order_update', language: { code: 'en_US' }, components: [{ type: 'body', parameters: [{ text: 'Wizard' }, { text: '#7' }] }] } });
  });

  it('never calls out when a value is missing', async () => {
    answer = () => good;
    const error = await failureOf(pass(order({ 'body.1': 'Wizard' }), accessFor()));
    expect(error).toBeInstanceOf(TemplateRefused);
    expect(failureText(t, error.detail)).toContain('{{2}}');
    expect(asked).toEqual([]);
  });

  it('reads the approved text after a refusal and sends again the way it wants', async () => {
    answer = (url, body) => (url.pathname.endsWith('message_templates') ? lists(raw({ parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'Hi {{name}}, order {{order}} is on its way.' }] })) : JSON.stringify(body).includes('parameter_name') ? good : refusal(132000));
    const sent = await pass(order(FILLED), accessFor());
    expect(sent.changes.map((item) => item.key)).toEqual(['names']);
    expect(asked).toEqual(['55/messages', '900/message_templates', '55/messages']);
    expect(bodies[1]).toMatchObject({ template: { components: [{ parameters: [{ parameter_name: 'name', text: 'Wizard' }, { parameter_name: 'order', text: '#7' }] }] } });
  });

  it('says in words why Meta will not take it', async () => {
    answer = (url) => (url.pathname.endsWith('message_templates') ? lists(raw({ status: 'PAUSED' })) : refusal(132001));
    const paused = await failureOf(pass(order(FILLED), accessFor()));
    expect(paused).toBeInstanceOf(TemplateRefused);
    expect(failureText(t, paused.detail)).toMatch(/order_update/);
    answer = (url) => (url.pathname.endsWith('message_templates') ? refusal(200) : refusal(132000, 'body: number of localizable_params (1) does not match the expected number of params (2)'));
    const count = await failureOf(pass(order(FILLED), accessFor()));
    expect(failureText(t, count.detail)).toContain('#132000');
  });

  it('tries the near language when the list cannot be read', async () => {
    answer = (_url, body) => ((body?.template as { language: { code: string } }).language.code === 'en' ? good : refusal(132001));
    const sent = await pass(order(FILLED), null);
    expect(sent).toMatchObject({ out: { language: 'en' }, changes: [{ key: 'language', params: { from: 'en_US', to: 'en' } }] });
  });

  it('does not try again for an error that has nothing to do with the template', async () => {
    answer = () => refusal(131026);
    const error = await failureOf(pass(order(FILLED), accessFor()));
    expect(error.reason).toBe('131026');
    expect(asked).toEqual(['55/messages']);
  });
});

describe('reading the templates of an account', () => {
  it('follows the pages, keeps the list and reads it again when asked', async () => {
    const access = accessFor();
    answer = (url) => (url.searchParams.get('after') ? lists(raw({ id: '2', name: 'welcome' })) : { json: { data: [raw()], paging: { cursors: { after: 'c1' }, next: 'https://graph.facebook.com/next' } } });
    expect((await listTemplates(access)).templates.map((item) => item.name)).toEqual(['order_update', 'welcome']);
    await listTemplates(access);
    expect(asked).toEqual(['900/message_templates', '900/message_templates>c1']);
    await listTemplates(access, { maxAge: -1 });
    expect(asked).toHaveLength(4);
  });

  it('stops in an endless list and does not call a template missing that it may not have seen', async () => {
    const access = accessFor();
    let page = 0;
    const endless = () => {
      page += 1;
      return { json: { data: [raw({ id: String(page), name: `other_${page}` })], paging: { cursors: { after: `c${page}` }, next: 'https://graph.facebook.com/next' } } };
    };
    answer = (url) => (url.pathname.endsWith('message_templates') ? endless() : refusal(132001, 'template name does not exist in the translation'));
    const list = await listTemplates(access);
    expect(list).toMatchObject({ partial: true, wabaId: '900' });
    expect(list.templates).toHaveLength(60);
    const unsure = await failureOf(pass(order(FILLED), access));
    expect(unsure.reason).toBe('132001');
    expect(failureText(t, unsure.detail)).toContain('#132001');
    answer = (url) => (url.pathname.endsWith('message_templates') ? lists(raw({ name: 'welcome' })) : refusal(132001));
    const sure = await failureOf(pass(order(FILLED), accessFor()));
    expect(failureText(t, sure.detail)).toContain(t('botflow.fit.missing', { name: 'order_update' }));
  });

  it('finds the account of the number by itself and remembers it', async () => {
    const access = accessFor({ wabaId: '' });
    answer = (url) => {
      if (url.pathname.endsWith('assigned_whatsapp_business_accounts')) return { json: { data: [{ id: '800' }, { id: '900' }] } };
      if (url.pathname.endsWith('800/phone_numbers')) return refusal(100);
      if (url.pathname.endsWith('900/phone_numbers')) return { json: { data: [{ id: '55', display_phone_number: '+1 555' }] } };
      return lists(raw());
    };
    expect(await listTemplates(access)).toMatchObject({ wabaId: '900', partial: false });
    expect(patched).toEqual([[access.channelId, { waba: '900' }]]);
  });

  it('tells a missing permission from a wrong token and a missing account', async () => {
    const problemOf = async (given: Answer, access = accessFor()) => {
      answer = () => given;
      return listTemplates(access).then(() => null, (error: unknown) => (error as TemplateListError).problem);
    };
    expect(await problemOf(refusal(200))).toBe('permission');
    expect(await problemOf(refusal(190))).toBe('token');
    expect(await problemOf(refusal(100))).toBe('account');
    expect(await problemOf({ json: { data: [] } }, accessFor({ wabaId: '' }))).toBe('account');
  });
});

describe('a template sent by hand', () => {
  const promo = () =>
    read({
      name: 'promo',
      category: 'MARKETING',
      parameter_format: 'NAMED',
      components: [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Hi {{first_name}}, {{discount}} off.', example: { body_text_named_params: [{ param_name: 'first_name', example: 'Wizard' }, { param_name: 'discount', example: '20%' }] } },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Tell me more' }, { type: 'URL', text: 'Open', url: 'https://shop.acme.test/{{1}}', example: ['https://shop.acme.test/x'] }, { type: 'COPY_CODE', example: 'SAVE20' }] },
      ],
    });

  it('starts from what was approved and asks for what is still empty', () => {
    const step = newTemplateStep(promo());
    expect(step).toMatchObject({ template: 'promo', category: 'marketing', named: true, header: { kind: 'image', url: '' } });
    expect(step.buttons.map((button) => button.type)).toEqual(['reply', 'link', 'copy']);
    expect(teamTemplate(step, 0).gaps?.map((gap) => gap.part)).toEqual(['media', 'link', 'copy', 'body', 'body']);
  });

  it('never sends the name of a value as its text', () => {
    const step = newTemplateStep(promo());
    const link = step.buttons.find((button) => button.type === 'link');
    const filled = { ...step, header: { ...step.header, url: 'https://shop.acme.test/a.png' }, values: { 'body.first_name': 'Kim', 'body.discount': '30%', [`button.${link?.id}`]: 'sale' }, buttons: step.buttons.map((button) => (button.type === 'copy' ? { ...button, value: 'SAVE30' } : button)) };
    const out = teamTemplate(filled, 0);
    expect(out.gaps).toBeUndefined();
    expect(JSON.stringify(payloadOf(out))).not.toContain('{{');
    expect(payloadOf(out)).toMatchObject({ template: { components: [{ type: 'header' }, { type: 'body', parameters: [{ parameter_name: 'first_name', text: 'Kim' }, { parameter_name: 'discount', text: '30%' }] }, { sub_type: 'url', index: '1' }, { sub_type: 'copy_code', index: '2' }] } });
    expect(teamTemplate({ ...filled, values: { ...filled.values, 'body.discount': '' } }, 0).gaps).toEqual([{ part: 'body', name: '{{discount}}' }]);
  });

  it('keeps the values of a step when the approved text is taken over', () => {
    const step = templateStepSchema.parse({ id: 'x', kind: 'template', template: 'promo', text: 'Hello {{first_name}}, {{2}}', values: { 'body.2': '{{offer}}' }, buttons: [{ id: 'more', type: 'reply', label: 'Tell me more', to: 'next' }] });
    const taken = stepFromTemplate(promo(), step);
    expect(taken.values).toMatchObject({ 'body.discount': '{{offer}}' });
    expect(taken.buttons[0]).toMatchObject({ id: 'more', to: 'next' });
  });

  it('knows a link only a flow can fill in', () => {
    const link = (url: string) => read({ components: [{ type: 'BODY', text: 'Hi' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url }] }] });
    expect(measuredLink(link('https://console.acme.test/api/bots/go/{{1}}'))).toBe(true);
    expect(measuredLink(link('https://shop.acme.test/{{1}}'))).toBe(false);
  });
});

describe('the list people pick from', () => {
  const account = (number: string, templates: TemplateDefinition[] | null, extra: Partial<TemplateAccount> = {}): TemplateAccount => ({ id: number, number, via: 'meta', enabled: true, templates, partial: false, at: 0, problem: null, detail: '', ...extra });

  it('joins the numbers of a bot and puts what can be sent first', () => {
    const listed = listedTemplates(knownFrom([account('+1', [read({ name: 'b_paused', status: 'PAUSED' }), read()]), account('+2', [read()]), account('+3', null), account('+4', [read({ name: 'other' })], { enabled: false })]));
    expect(listed.map(({ definition, numbers }) => [definition.name, numbers])).toEqual([['order_update', ['+1', '+2']], ['b_paused', ['+1']]]);
  });

  it('finds a template by its words, language and category', () => {
    const listed = listedTemplates([{ number: '', templates: [read(), read({ name: 'kargo_bilgisi', language: 'tr', category: 'MARKETING' }), read({ name: 'rejected_one', status: 'REJECTED' })] }]);
    const find = (filter: Partial<Parameters<typeof filterTemplates>[1]>) => filterTemplates(listed, { text: '', language: '', category: '', sendable: false, ...filter }).map(({ definition }) => definition.name);
    expect(find({ text: 'order way' })).toEqual(['kargo_bilgisi', 'order_update', 'rejected_one']);
    expect(find({ text: 'KARGO BİLGİSİ' })).toEqual(['kargo_bilgisi']);
    expect(find({ language: 'tr' })).toEqual(['kargo_bilgisi']);
    expect(find({ sendable: true })).not.toContain('rejected_one');
    expect(choosable({ status: 'PENDING' }, false)).toBe(true);
    expect(choosable({ status: 'PENDING' }, true)).toBe(false);
  });
});

describe('what Claude knows of the approved templates when it builds a flow', () => {
  const lists = [{ number: '+1', templates: [read(), read({ name: 'spring_sale', category: 'MARKETING', components: [{ type: 'BODY', text: 'Spring sale' }] }), read({ name: 'gone', status: 'REJECTED' })] }];

  it('describes what fits the request first and leaves out what cannot be sent', () => {
    const brief = templateBrief(lists, 'Tell people when their order is on the way');
    expect(brief.split('\n').filter((line) => line.startsWith('- '))).toEqual(['- order_update | en_US | utility | places: numbers', '- spring_sale | en_US | marketing | places: numbers']);
    expect(templateBrief(lists, 'anything', ['spring_sale'])).toMatch(/^- spring_sale/);
    const many = Array.from({ length: 400 }, (_, index) => read({ name: `news_${index}`, components: [{ type: 'BODY', text: 'x'.repeat(400) }] }));
    const long = templateBrief([{ number: '', templates: many }], 'news');
    expect(long.length).toBeLessThan(70_000);
    expect(long).toMatch(/by name only: .* and \d+ more\.$/s);
  });

  it('takes the approved words for a step that names an approved template, and leaves the untouched ones alone', () => {
    const flow = (text: string) => ({ ...emptyFlow(), start: 'tell', steps: [templateStepSchema.parse({ id: 'tell', kind: 'template', template: 'order_update', language: 'en_US', text })] });
    const [step] = asApproved(flow('Hello {{first_name}}, your order {{order}} is coming.'), lists, null).steps;
    expect(step).toMatchObject({ text: 'Hi {{1}}, order {{2}} is on its way.', values: { 'body.1': '{{first_name}}', 'body.2': '{{order}}' } });
    const own = flow('My own words');
    expect(asApproved(own, lists, own)).toEqual(own);
  });
});
