import { describe, expect, it } from 'vitest';
import { incomingMessages, whatsappNews } from '@/core/whatsapp/events';
import { recipientOf } from '@/core/whatsapp/model';
import type { SaidKey } from '@/core/whatsapp/said';
import { aboutLines, saidText } from '@/core/whatsapp/said';

const NUMBER = '106540352242922';
const PERSON = '15551110022';

function change(value: object, field = 'messages') {
  return { object: 'whatsapp_business_account', entry: [{ id: '1020', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550783881', phone_number_id: NUMBER }, ...value } }] }] };
}

const one = (message: object) => incomingMessages(change({ contacts: [{ profile: { name: 'Sam' }, wa_id: PERSON }], messages: [{ from: PERSON, id: 'wamid.1', timestamp: '1766000000', ...message }] }), NUMBER)[0];
const say = (key: SaidKey, params: Record<string, string> = {}) => [key, ...Object.values(params)].join(' ');

describe('news WhatsApp sends about a conversation', () => {
  it('reads reactions, edits and deletions without taking them for messages', () => {
    const payload = change({
      messages: [
        { from: PERSON, id: 'r1', timestamp: '1', type: 'reaction', reaction: { message_id: 'wamid.out', emoji: '👍' } },
        { from: PERSON, id: 'r2', timestamp: '2', type: 'reaction', reaction: { message_id: 'wamid.other' } },
        { from: PERSON, id: 'e1', timestamp: '3', type: 'edit', edit: { original_message_id: 'wamid.in', message: { type: 'text', text: { body: ' Two mugs ' } } } },
        { from: PERSON, id: 'e2', timestamp: '3', type: 'edit', edit: { original_message_id: 'wamid.photo', message: { type: 'image', image: { caption: 'The blue one' } } } },
        { from: PERSON, id: 'd1', timestamp: '4', type: 'revoke', revoke: { original_message_id: 'wamid.gone' } },
      ],
    });
    expect(incomingMessages(payload, NUMBER)).toEqual([]);
    expect(whatsappNews(payload, NUMBER)).toMatchObject({
      account: '1020',
      reactions: [{ id: 'wamid.out', emoji: '👍' }, { id: 'wamid.other', emoji: '' }],
      changes: [{ id: 'wamid.in', text: 'Two mugs' }, { id: 'wamid.photo', text: 'The blue one' }, { id: 'wamid.gone', text: null }],
    });
  });

  it('reads a new number and the choice about marketing messages', () => {
    const moved = change({ messages: [{ from: PERSON, id: 's1', timestamp: '10', type: 'system', system: { type: 'user_changed_number', body: 'Sam changed', wa_id: '15559990000', user_id: 'US.2', previous_user_id: 'US.1' } }] });
    expect(whatsappNews(moved, NUMBER).moves).toEqual([{ from: ['US.1', PERSON], phone: '15559990000', userId: 'US.2', at: 10_000 }]);
    const choice = change({ user_preferences: [{ wa_id: PERSON, category: 'marketing_messages', value: 'stop', detail: 'x', timestamp: 20 }, { wa_id: PERSON, category: 'other', value: 'stop', timestamp: 21 }] }, 'user_preferences');
    expect(whatsappNews(choice, NUMBER).choices).toEqual([{ keys: [PERSON], stopped: true, at: 20_000 }]);
  });

  it('reads what happened to a template of the account', () => {
    const template = (field: string, value: object) => whatsappNews({ object: 'whatsapp_business_account', entry: [{ id: '1020', changes: [{ field, value: { message_template_id: 7, message_template_name: 'order_update', message_template_language: 'en-US', ...value } }] }] }, NUMBER).templates[0];
    expect(template('message_template_status_update', { event: 'PAUSED', reason: 'NONE' })).toEqual({ account: '1020', name: 'order_update', language: 'en_US', status: 'PAUSED', reason: '' });
    expect(template('message_template_status_update', { event: 'REINSTATED' })).toMatchObject({ status: 'APPROVED' });
    expect(template('message_template_quality_update', { previous_quality_score: 'GREEN', new_quality_score: 'RED' })).toMatchObject({ quality: 'red' });
    expect(template('template_category_update', { new_category: 'MARKETING' })).toMatchObject({ category: 'marketing' });
  });

  it('keeps the good parts of a payload with a broken one', () => {
    const payload = change({ contacts: null, messages: [{ id: null }, { from: PERSON, id: 'ok', timestamp: '5', type: 'text', text: { body: 'Hi' }, context: null, referral: null }, { from: PERSON, id: 'place', timestamp: '6', type: 'location', location: { latitude: 'x', longitude: 1 } }], errors: [{ code: 131031, title: 'Business Account locked' }] });
    expect(incomingMessages(payload, NUMBER).map((message) => [message.id, message.kind])).toEqual([['ok', 'text'], ['place', 'media']]);
    expect(whatsappNews(payload, NUMBER).errors).toEqual([{ code: '131031', text: '#131031 Business Account locked' }]);
  });
});

describe('what a message is about', () => {
  it('reads the quoted message, the product and the ad', () => {
    const message = one({ type: 'text', text: { body: 'Is it available?' }, context: { from: '15550783881', id: 'wamid.quoted', referred_product: { catalog_id: '1', product_retailer_id: 'MUG-1' } }, referral: { source_url: 'https://fb.me/x', source_type: 'ad', headline: 'Chat with us', body: 'Summer mugs' } });
    expect(message).toMatchObject({ kind: 'text', quoted: 'wamid.quoted', product: { id: 'MUG-1' }, ad: { headline: 'Chat with us', text: 'Summer mugs', url: 'https://fb.me/x' } });
    expect(aboutLines(message, { role: 'bot', text: 'Our mugs\nare here' })).toEqual([
      'The person is replying to this earlier message of yours: "Our mugs are here"',
      'The person is asking about this product of the catalog: "MUG-1"',
      'The person came here from this ad: "Chat with us: Summer mugs"',
    ]);
    expect(aboutLines(one({ type: 'text', text: { body: 'Hi' } }), null)).toEqual([]);
  });

  it('puts what has no words of its own into words', () => {
    expect(saidText(one({ type: 'location', location: { latitude: 41.01, longitude: 28.97, name: 'Acme Store', address: '1 Main St' } }), say)).toBe('location Acme Store, 1 Main St (41.01, 28.97)');
    expect(saidText(one({ type: 'contacts', contacts: [{ name: { formatted_name: 'Kim Lee' }, phones: [{ phone: '+1 555 111 0033' }] }] }), say)).toBe('contact Kim Lee, +1 555 111 0033');
    expect(saidText(one({ type: 'order', order: { catalog_id: '1', text: 'Gift wrap', product_items: [{ product_retailer_id: 'MUG-1', quantity: '2', item_price: '10', currency: 'USD' }] } }), say)).toBe('order 2 × MUG-1\norderTotal 20 USD\nGift wrap');
    expect(saidText(one({ type: 'interactive', interactive: { type: 'product', product: { retailer_id: 'TEE-1', title: 'Classic T-Shirt', currency_code: 'USD', price_amount: 1000, sale_price_amount: 800 } } }), say)).toBe('product Classic T-Shirt, 0.8 USD');
    expect(saidText(one({ type: 'audio', audio: { id: 'a' } }), say)).toBeNull();
  });

  it('names the answers of a form as the form does', () => {
    const form = one({ type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', response_json: '{"flow_token":"wz:f:s:form","size":"l","colors":["b","r"],"terms":true,"note":""}' } } });
    const option = (id: string, label: string) => ({ id, label, text: '', value: '', to: '' });
    expect(
      saidText(form, say, [
        { id: 'size', label: 'Size', type: 'choice', options: [option('l', 'Large')] },
        { id: 'colors', label: 'Colours', type: 'choice', options: [option('b', 'Blue'), option('r', 'Red')] },
        { id: 'terms', label: 'Terms accepted', type: 'consent', options: [] },
      ]),
    ).toBe('form\n- Size: Large\n- Colours: Blue, Red\n- Terms accepted: yes');
  });
});

describe('where a team message goes', () => {
  it('prefers the number and keeps the user id when only that is known', () => {
    expect(recipientOf({ phone: '905551112233', contactKey: 'TR.1' }, null)).toEqual({ to: '905551112233', userId: 'TR.1' });
    expect(recipientOf({ phone: '', contactKey: 'TR.1' }, { from: null, userId: 'TR.1' })).toEqual({ to: null, userId: 'TR.1' });
    expect(recipientOf({ phone: '', contactKey: '905551112233' }, null)).toEqual({ to: '905551112233', userId: null });
  });
});
