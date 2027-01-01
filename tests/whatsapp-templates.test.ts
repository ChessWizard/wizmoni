import { describe, expect, it } from 'vitest';
import { PLAIN_VOICE, plainTemplate, templateOut, templateSpots } from '@/core/botflow/compose-template';
import type { OutTemplate } from '@/core/botflow/message';
import { payloadOf } from '@/core/botflow/message';
import type { StepOf } from '@/core/botflow/model';
import { stepSchema } from '@/core/botflow/model';
import { templateSheet } from '@/core/botflow/templates';
import { strayPlaces, templateText, urlTail } from '@/core/botflow/text';
import { fitTemplate, pickDefinition } from '@/core/whatsapp/template-fit';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { languageCode, pastedTemplates, readTemplate, readTemplates } from '@/core/whatsapp/templates';

const step = (extra: Record<string, unknown> = {}) => stepSchema.parse({ id: 'tell', kind: 'template', template: 'order_update', language: 'tr', category: 'utility', text: 'Merhaba {{1}}, siparişiniz {{2}} yolda.', ...extra }) as StepOf<'template'>;

const known: Record<string, string> = { first_name: 'Deniz', order: '1042', city: 'İzmir' };
const spoken = (text: string) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => (/^\d/.test(name) ? whole : (known[name] ?? ''))).trim();
const compose = (extra: Record<string, unknown> = {}): OutTemplate => templateOut(step(extra), { ...PLAIN_VOICE, say: spoken, url: spoken, reply: (id) => `wz:${id}`, tracked: (id) => `https://panel.acme.test/r/${id}`, token: 'token' });
const sent = (out: OutTemplate) => (payloadOf(out) as unknown as { template: { name: string; language: { code: string }; components?: { type: string; sub_type?: string; index?: string; parameters: Record<string, unknown>[] }[] } }).template;

const approved = (extra: Record<string, unknown> = {}): TemplateDefinition =>
  readTemplate({ id: '1', name: 'order_update', language: 'tr', status: 'APPROVED', category: 'UTILITY', parameter_format: 'POSITIONAL', components: [{ type: 'BODY', text: 'Merhaba {{1}}, siparişiniz {{2}} yolda.', example: { body_text: [['Wizard', '1001']] } }], ...extra }) as TemplateDefinition;

describe('the places of a template', () => {
  it('reads numbers as WhatsApp writes them', () => {
    expect(templateText('{{2}} ve {{ 1 }}, sonra yine {{2}}', false)).toMatchObject({ places: [{ key: '1' }, { key: '2' }], spots: ['2', '1', '2'] });
  });

  it('gives own values the free numbers in order', () => {
    expect(templateText('{{first_name}}, {{2}}, {{order}}', false).places.map((place) => [place.key, place.name])).toEqual([
      ['1', 'first_name'],
      ['2', ''],
      ['3', 'order'],
    ]);
  });

  it('finds what is no place at all', () => {
    expect(strayPlaces('{{müşteri}} {{ad soyad}} {{}} {{1}} {{first_name}}')).toEqual(['{{müşteri}}', '{{ad soyad}}', '{{}}']);
  });

  it('keeps the path of a link and encodes the rest', () => {
    expect(urlTail('orders/12 3?x=1', 'https://acme.test/')).toBe('orders/12%203?x=1');
    expect(urlTail('a/b=ç', 'https://acme.test/?q=')).toBe('a%2Fb%3D%C3%A7');
    expect(urlTail('Gon%C3%A7alves', 'https://acme.test/')).toBe('Gon%C3%A7alves');
  });
});

describe('sending a template', () => {
  it('sends the values of numbered places', () => {
    const out = compose({ values: { 'body.1': '{{first_name}}', 'body.2': '#{{order}}' } });
    expect(out.gaps).toBeUndefined();
    expect(out.text).toBe('Merhaba Deniz, siparişiniz #1042 yolda.');
    expect(sent(out).components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Deniz' }, { type: 'text', text: '#1042' }] },
    ]);
  });

  it('says which place has no value instead of sending a broken message', () => {
    expect(compose({ values: { 'body.1': '{{first_name}}' } }).gaps).toEqual([{ part: 'body', name: '{{2}}' }]);
  });

  it('sends a repeated number once', () => {
    const out = compose({ text: '{{1}} merhaba! Görüşürüz {{1}}.', values: { 'body.1': '{{first_name}}' } });
    expect(sent(out).components).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'Deniz' }] }]);
  });

  it('names the parameters of a named template, also in its title and link', () => {
    const out = compose({
      named: true,
      header: { kind: 'text', text: 'Sipariş {{order_id}}' },
      text: 'Merhaba {{customer}}',
      values: { 'header.order_id': '{{order}}', 'body.customer': '{{first_name}}', 'button.open': '{{order}}' },
      buttons: [{ id: 'open', type: 'link', label: 'Aç', url: 'https://acme.test/orders/{{order_id}}' }],
    });
    expect(sent(out).components).toEqual([
      { type: 'header', parameters: [{ type: 'text', parameter_name: 'order_id', text: '1042' }] },
      { type: 'body', parameters: [{ type: 'text', parameter_name: 'customer', text: 'Deniz' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', parameter_name: 'order_id', text: '1042' }] },
    ]);
  });

  it('takes a value of the same name when nothing else is chosen', () => {
    expect(compose({ named: true, text: 'Merhaba {{first_name}}' }).values).toEqual([{ name: 'first_name', value: 'Deniz' }]);
  });

  it('sends a file whose address is a value', () => {
    known.photo = 'https://cdn.acme.test/a b.jpg';
    expect(compose({ text: 'Fotoğraf', header: { kind: 'image', url: '{{photo}}' } }).header).toMatchObject({ kind: 'image', url: 'https://cdn.acme.test/a b.jpg' });
    delete known.photo;
    expect(compose({ text: 'Fotoğraf', header: { kind: 'image', url: '{{photo}}' } }).gaps).toEqual([{ part: 'media', name: 'image' }]);
  });

  it('sends a place, a product and product lists', () => {
    const place = compose({ text: 'Geldik', header: { kind: 'location', lat: '38,42', lng: '27.14', place: 'Acme', address: '{{city}}' } });
    expect(sent(place).components).toEqual([{ type: 'header', parameters: [{ type: 'location', location: { latitude: 38.42, longitude: 27.14, name: 'Acme', address: 'İzmir' } }] }]);
    const product = compose({ text: 'Yeni', header: { kind: 'product', catalog: '123456', product: 'SKU-1' } });
    expect(sent(product).components).toEqual([{ type: 'header', parameters: [{ type: 'product', product: { product_retailer_id: 'SKU-1', catalog_id: '123456' } }] }]);
    const list = compose({ text: 'Seçtiklerimiz', buttons: [{ id: 'items', type: 'products', label: 'View items' }], products: [{ section: 'Çay', id: 'SKU-1', name: '' }, { section: 'Çay', id: 'SKU-2', name: '' }, { section: 'Kahve', id: 'SKU-3', name: '' }] });
    expect(sent(list).components).toEqual([
      { type: 'button', sub_type: 'mpm', index: '0', parameters: [{ type: 'action', action: { thumbnail_product_retailer_id: 'SKU-1', sections: [{ title: 'Çay', product_items: [{ product_retailer_id: 'SKU-1' }, { product_retailer_id: 'SKU-2' }] }, { title: 'Kahve', product_items: [{ product_retailer_id: 'SKU-3' }] }] } }] },
    ]);
  });

  it('lists every place that takes a value', () => {
    const spots = templateSpots(step({ buttons: [{ id: 'open', type: 'link', label: 'Aç', url: 'https://acme.test/{{1}}' }], cards: [{ id: 'one', text: '{{1}} ₺', linkUrl: 'https://acme.test/{{first_name}}' }] }));
    expect(spots.map((spot) => [spot.key, spot.own])).toEqual([
      ['body.1', false],
      ['body.2', false],
      ['button.open', false],
      ['card.one.1', false],
      ['card.one.link', true],
    ]);
  });
});

describe('what is approved in WhatsApp', () => {
  it('reads the list of the Graph API', () => {
    const [read] = readTemplates({
      data: [
        {
          id: '99',
          name: 'summer',
          language: 'en-us',
          status: 'PAUSED',
          category: 'MARKETING',
          parameter_format: 'NAMED',
          quality_score: { score: 'YELLOW' },
          rejected_reason: 'NONE',
          components: [
            { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://x'] } },
            { type: 'BODY', text: 'Hi {{name}}, {{percent}} off', example: { body_text_named_params: [{ param_name: 'name', example: 'Wizard' }, { param_name: 'percent', example: '15%' }] } },
            { type: 'FOOTER', text: 'Acme' },
            { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop', url: 'https://acme.test/s/{{1}}', example: ['https://acme.test/s/sale'] }, { type: 'QUICK_REPLY', text: 'Stop' }, { type: 'COPY_CODE', text: 'Copy', example: ['SAVE15'] }, { type: 'SPM', text: 'View' }] },
          ],
        },
        { broken: true },
      ],
      paging: {},
    });
    expect(read).toMatchObject({ name: 'summer', language: 'en_US', status: 'PAUSED', category: 'marketing', named: true, header: { kind: 'image' }, footer: 'Acme', quality: 'yellow', reason: '' });
    expect(read.body.places).toEqual([{ key: 'name', example: 'Wizard' }, { key: 'percent', example: '15%' }]);
    expect(read.buttons.map((button) => [button.type, button.place?.example ?? button.example])).toEqual([['link', 'sale'], ['reply', ''], ['copy', 'SAVE15'], ['other', '']]);
  });

  it('reads what someone pastes', () => {
    expect(pastedTemplates(JSON.stringify({ name: 'a', language: { code: 'tr' }, category: 'utility', components: [{ type: 'body', text: 'x' }] })).map((item) => item.name)).toEqual(['a']);
    expect(pastedTemplates('not json')).toEqual([]);
  });

  it('writes language codes the way WhatsApp does', () => {
    expect(['EN-us', 'tr', 'pt_br'].map(languageCode)).toEqual(['en_US', 'tr', 'pt_BR']);
  });
});

describe('fitting a message to the approved template', () => {
  const values = { 'body.1': '{{first_name}}', 'body.2': '{{order}}' };

  it('leaves a message that fits as it is', () => {
    const fit = fitTemplate([approved()], compose({ values }));
    expect([fit.changes, fit.problems]).toEqual([[], []]);
    expect(payloadOf(fit.out)).toEqual(payloadOf(compose({ values })));
  });

  it('turns numbers into names when the template has names', () => {
    const named = approved({ parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'Merhaba {{customer}}, siparişiniz {{order_id}} yolda.' }] });
    const fit = fitTemplate([named], compose({ values }));
    expect(fit.problems).toEqual([]);
    expect(sent(fit.out).components).toEqual([{ type: 'body', parameters: [{ type: 'text', parameter_name: 'customer', text: 'Deniz' }, { type: 'text', parameter_name: 'order_id', text: '1042' }] }]);
  });

  it('follows the text when the numbers are in another order', () => {
    const turned = approved({ components: [{ type: 'BODY', text: 'Merhaba {{2}}, siparişiniz {{1}} yolda.' }] });
    const fit = fitTemplate([turned], compose({ text: 'Merhaba {{first_name}}, siparişiniz {{order}} yolda.' }));
    expect(fit.out.values.map((item) => item.value)).toEqual(['1042', 'Deniz']);
    expect(fit.out.text).toBe('Merhaba Deniz, siparişiniz 1042 yolda.');
  });

  it('does not guess when names and text both differ', () => {
    const other = approved({ parameter_format: 'NAMED', components: [{ type: 'BODY', text: '{{order_id}} numaralı sipariş {{customer}} için hazır.' }] });
    expect(fitTemplate([other], compose({ values })).problems).toEqual([{ key: 'names', params: { part: 'msg:botflow.part.body', names: 'order_id, customer' } }]);
  });

  it('says how many values are missing', () => {
    expect(fitTemplate([approved()], compose({ text: 'Merhaba {{first_name}}' })).problems).toEqual([{ key: 'values', params: { part: 'msg:botflow.part.body', needs: 2, given: 1 } }]);
  });

  it('takes the only approved version of the same language', () => {
    const fit = fitTemplate([approved({ language: 'en_US' }), approved({ language: 'de' })], compose({ language: 'en', values }));
    expect([fit.out.language, fit.problems, fit.changes[0]]).toEqual(['en_US', [], { key: 'language', params: { from: 'en', to: 'en_US' } }]);
    expect(pickDefinition([approved({ language: 'en_US' }), approved({ language: 'en_GB' })], 'order_update', 'en').problem).toMatchObject({ key: 'language', params: { languages: 'en_US, en_GB' } });
  });

  it('names a template that cannot be sent', () => {
    expect(pickDefinition([approved({ status: 'PAUSED' })], 'order_update', 'tr').problem).toEqual({ key: 'status', params: { name: 'order_update', status: 'msg:whatsapp.template.status.PAUSED' } });
    expect(pickDefinition([approved()], 'other', 'tr').problem).toEqual({ key: 'missing', params: { name: 'other' } });
  });

  it('puts the buttons where the template has them', () => {
    const definition = approved({
      components: [
        { type: 'BODY', text: 'Seçin' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Takip et', url: 'https://acme.test/orders/{{1}}' }, { type: 'QUICK_REPLY', text: 'Evet' }, { type: 'QUICK_REPLY', text: 'Hayır' }] },
      ],
    });
    const fit = fitTemplate(
      [definition],
      compose({ text: 'Seçin', buttons: [{ id: 'no', type: 'reply', label: 'Hayır' }, { id: 'yes', type: 'reply', label: 'Evet' }, { id: 'open', type: 'link', label: 'Takip', url: 'https://www.acme.test/orders/{{order}}' }] }),
    );
    expect(fit.problems).toEqual([]);
    expect(sent(fit.out).components).toEqual([
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '1042' }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'wz:yes' }] },
      { type: 'button', sub_type: 'quick_reply', index: '2', parameters: [{ type: 'payload', payload: 'wz:no' }] },
    ]);
  });

  it('drops the value of a link that never changes, and gives a full address its last part', () => {
    const button = (url: string) => approved({ components: [{ type: 'BODY', text: 'Bak' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Aç', url }] }] });
    const own = (extra: object) => compose({ text: 'Bak', buttons: [{ id: 'open', type: 'link', label: 'Aç', ...extra }] });
    expect(sent(fitTemplate([button('https://acme.test/sale')], own({ url: 'https://acme.test/{{order}}' })).out).components).toBeUndefined();
    expect(sent(fitTemplate([button('https://acme.test/{{1}}')], own({ url: 'https://acme.test/sale/1' })).out).components).toEqual([{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'sale/1' }] }]);
    const tracked = own({ url: 'https://acme.test/{{order}}', track: true });
    expect(sent(fitTemplate([button('https://panel.acme.test/r/{{1}}')], tracked).out).components).toEqual([{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'open' }] }]);
    expect(sent(fitTemplate([button('https://acme.test/{{1}}')], tracked).out).components).toEqual([{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '1042' }] }]);
  });

  it('asks for the picture a template needs and leaves out one it does not have', () => {
    const picture = approved({ components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Bak' }] });
    expect(fitTemplate([picture], compose({ text: 'Bak' })).problems).toEqual([{ key: 'media', params: { what: 'msg:botflow.what.image' } }]);
    const plain = approved({ components: [{ type: 'BODY', text: 'Bak' }] });
    const fit = fitTemplate([plain], compose({ text: 'Bak', header: { kind: 'image', url: 'https://cdn.acme.test/a.jpg' } }));
    expect([fit.out.header, fit.changes.map((note) => note.key)]).toEqual([null, ['header']]);
  });

  it('fits a carousel card by card', () => {
    const card = (buttons: object[]) => ({ components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: '{{1}} ₺' }, { type: 'BUTTONS', buttons }] });
    const link = { type: 'URL', text: 'Al', url: 'https://acme.test/{{1}}' };
    const reply = { type: 'QUICK_REPLY', text: 'Sor' };
    const definition = approved({ category: 'MARKETING', components: [{ type: 'BODY', text: 'Seçtiklerimiz' }, { type: 'CAROUSEL', cards: [card([link, reply]), card([link, reply])] }] });
    const cards = ['a', 'b', 'c'].map((id) => ({ id, title: id, url: `https://cdn.acme.test/${id}.jpg`, text: '{{order}} ₺', options: [{ id: `ask-${id}`, label: 'Sor' }], linkLabel: 'Al', linkUrl: `https://acme.test/{{order}}` }));
    const fit = fitTemplate([definition], compose({ category: 'marketing', text: 'Seçtiklerimiz', cards }));
    expect(fit.problems).toEqual([]);
    const carousel = (sent(fit.out).components ?? []).find((part) => part.type === 'carousel') as unknown as { cards: { card_index: number; components: object[] }[] };
    expect(carousel.cards).toHaveLength(2);
    expect(carousel.cards[0].components.slice(1)).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '1042' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '1042' }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'wz:ask-a' }] },
    ]);
    expect(fitTemplate([definition], compose({ category: 'marketing', text: 'Seçtiklerimiz', cards: cards.slice(0, 1) })).problems).toEqual([{ key: 'cards', params: { needs: 2, given: 1 } }]);
  });

  it('sends a login code the way its template wants it', () => {
    const login = approved({ category: 'AUTHENTICATION', components: [{ type: 'BODY', text: '*{{1}}* doğrulama kodunuzdur.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Kodu kopyala', url: 'https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code=otp{{1}}' }] }] });
    const fit = fitTemplate([login], { ...compose({ text: 'x {{order}}' }), buttons: [] });
    expect(sent(fit.out).components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '1042' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '1042' }] },
    ]);
    expect(fitTemplate([approved()], compose({ category: 'authentication', code: '123456' })).problems.map((note) => note.key)).toEqual(['category']);
  });
});

describe('the sheet for WhatsApp Manager', () => {
  it('writes numbers and the values as examples', () => {
    const sheet = templateSheet(step({ values: { 'body.1': '{{first_name}}', 'body.2': 'A-{{order}}' } }), { first_name: 'Deniz', order: '1042' }, 'https://panel.acme.test/r/');
    expect(sheet?.components).toEqual([{ type: 'BODY', text: 'Merhaba {{1}}, siparişiniz {{2}} yolda.', example: { body_text: [['Deniz', 'A-1042']] } }]);
  });

  it('shows the request without values as it would be checked', () => {
    expect(plainTemplate(step()).gaps).toHaveLength(2);
  });
});
