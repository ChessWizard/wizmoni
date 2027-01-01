import { afterEach, describe, expect, it, vi } from 'vitest';
import { readsShared, sharedFiles, sharedKind, sharedName, spokenFiles, wordsBeside } from '@/core/bots/files';
import { DEFAULT_BOT_LIMITS, sharedLimits } from '@/core/bots/limits';
import { readEnvelope, slackFileUrl } from '@/core/slack/events';
import { incomingMessages } from '@/core/whatsapp/events';
import { forgetSharedFiles, readShared, sharedFileOf, withSharedFiles } from '@/services/bots/shared-files';
import { FileRefused } from '@/services/files/store';
import { slackClient } from '@/services/slack/api';
import { whatsappClient } from '@/services/whatsapp/api';
import { gatewayClient } from '@/services/whatsapp/gateway';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const LIMITS = sharedLimits(DEFAULT_BOT_LIMITS);
const file = (change: object = {}) => ({ id: 'm1', name: '', mediaType: 'image/jpeg', size: null, ...change });

afterEach(() => {
  vi.unstubAllGlobals();
  forgetSharedFiles();
});

describe('files people send to a bot', () => {
  it('knows what it can read and how to name it', () => {
    expect(sharedKind(file())).toBe('image');
    expect(sharedKind(file({ mediaType: 'audio/ogg; codecs=opus' }))).toBe('audio');
    expect(sharedKind(file({ mediaType: 'video/mp4' }))).toBe('video');
    expect(sharedKind(file({ mediaType: 'application/pdf' }))).toBe('document');
    expect(sharedKind(file({ mediaType: 'application/octet-stream', name: 'notes.md' }))).toBe('document');
    expect(sharedKind(file({ mediaType: 'application/zip', name: 'all.zip' }))).toBe('other');
    expect(readsShared(file({ mediaType: 'audio/ogg' }))).toBe(false);
    expect(sharedName(file())).toBe('photo.jpg');
    expect(sharedName(file({ mediaType: 'audio/ogg; codecs=opus' }))).toBe('audio');
    expect(sharedName(file({ name: ' price list.pdf ', mediaType: 'application/pdf' }))).toBe('price list.pdf');
  });

  it('keeps the words of the person apart from the names of the files', () => {
    const files = [file(), file({ id: 'm2', name: 'a.pdf', mediaType: 'application/pdf' })];
    const said = spokenFiles(files, ' how much is this? ');
    expect(said).toBe('[photo.jpg] [a.pdf] how much is this?');
    expect(wordsBeside(said, files)).toBe('how much is this?');
    expect(wordsBeside('hello', files)).toBe('hello');
    expect(sharedFiles({ files })).toHaveLength(2);
    expect(sharedFiles({ files: [{ name: 'no id' }] })).toEqual([]);
    expect(sharedFiles(null)).toEqual([]);
  });

  it('reads name, type and number of a WhatsApp file', () => {
    const value = {
      metadata: { phone_number_id: '106', display_phone_number: '905550000000' },
      contacts: [{ wa_id: '16505551234', profile: { name: 'Sheena' } }],
      messages: [{ id: 'wamid.1', type: 'document', from: '16505551234', timestamp: '1739321024', document: { id: '900', filename: 'offer.pdf', mime_type: 'application/pdf', caption: 'What does it say?' } }],
    };
    const [message] = incomingMessages({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] }, '106');
    expect(message).toMatchObject({ kind: 'media', number: '106', reply: { type: 'media', id: '900', name: 'offer.pdf', mediaType: 'application/pdf', caption: 'What does it say?' } });
  });

  it('takes files of a Slack message and never sends the token to another host', async () => {
    const event = {
      type: 'message',
      subtype: 'file_share',
      channel_type: 'im',
      channel: 'D1',
      user: 'U1',
      ts: '1.1',
      text: 'see this',
      files: [
        { id: 'F1', name: 'log.txt', mimetype: 'text/plain', size: 12, url_private_download: 'https://files.slack.com/files-pri/T1-F1/download/log.txt' },
        { id: 'F2', name: 'far.pdf', mimetype: 'application/pdf', size: 12, mode: 'external', is_external: true, url_private: 'https://files.slack.com.example.com/far.pdf' },
        { id: 'F3', mode: 'tombstone' },
      ],
    };
    const { incoming } = readEnvelope({ type: 'events_api', envelope_id: 'e', payload: { event_id: 'E1', event } }, 'UBOT');
    expect(incoming).toMatchObject({ kind: 'message', text: 'see this', files: [{ id: 'F1', url: 'https://files.slack.com/files-pri/T1-F1/download/log.txt' }, { id: 'F2' }] });
    expect(incoming && 'files' in incoming ? incoming.files?.[1].url : null).toBeUndefined();
    expect(slackFileUrl('https://files.slack.com.example.com/a')).toBe(false);
    expect(slackFileUrl('http://files.slack.com/a')).toBe(false);

    const asked = vi.fn(async () => new Response('hello'));
    vi.stubGlobal('fetch', asked);
    const client = slackClient('xoxb-test');
    await expect(client.file('https://example.com/a.txt', 100)).rejects.toThrow('outside_file');
    expect(asked).not.toHaveBeenCalled();
    expect((await client.file('https://files.slack.com/a.txt', 100)).toString()).toBe('hello');
    asked.mockResolvedValueOnce(new Response('<!DOCTYPE html><html>sign in</html>'));
    await expect(client.file('https://files.slack.com/a.txt', 100)).rejects.toThrow('missing_scope');
    asked.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://example.com' } }));
    await expect(client.file('https://files.slack.com/a.txt', 100)).rejects.toThrow('missing_scope');
    asked.mockResolvedValueOnce(new Response('0123456789'));
    await expect(client.file('https://files.slack.com/a.txt', 5)).rejects.toThrow('too_large');
  });

  it('gets a WhatsApp file through Meta and through the Gateway', async () => {
    const calls: { url: string; token: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: RequestInit = {}) => {
        calls.push({ url: String(target), token: new Headers(init.headers).get('authorization') });
        if (String(target).includes('/900?')) return Response.json({ url: 'https://lookaside.example.test/f?mid=900', file_size: 70 });
        if (String(target).includes('/901?')) return Response.json({ url: 'https://lookaside.example.test/f?mid=901', file_size: 9_000 });
        return new Response(new Uint8Array(PNG));
      }),
    );
    const meta = whatsappClient({ token: 'EAAG', version: 'v24.0', phoneNumberId: '106' });
    expect((await meta.media({ id: '900', number: '106', limit: 1_000 })).equals(PNG)).toBe(true);
    expect(calls.map((call) => call.url)).toEqual(['https://graph.facebook.com/v24.0/900?phone_number_id=106', 'https://lookaside.example.test/f?mid=900']);
    expect(calls.every((call) => call.token === 'Bearer EAAG')).toBe(true);
    await expect(meta.media({ id: '901', number: '106', limit: 1_000 })).rejects.toMatchObject({ code: 'too_large' });
    calls.length = 0;
    const gateway = gatewayClient({ apiKey: 'sk_test' });
    expect((await gateway.media({ id: '900/1', number: '106', limit: 1_000 })).equals(PNG)).toBe(true);
    expect(calls).toEqual([{ url: 'https://api.gateway.connexease.com/v1/wa/media/900%2F1?phone_number_id=106', token: 'Bearer sk_test' }]);
  });

  it('turns bytes into files Claude can read and refuses the rest', () => {
    expect(sharedFileOf(file({ mediaType: 'image/png' }), PNG)).toMatchObject({ name: 'photo.png', kind: 'image', mediaType: 'image/png', width: 1, height: 1, text: null });
    expect(sharedFileOf(file({ name: 'notes.md', mediaType: 'text/markdown' }), Buffer.from('# Hi'))).toMatchObject({ kind: 'text', text: '# Hi', data: '' });
    const moving = Buffer.alloc(40);
    moving.write('RIFF', 0, 'latin1');
    moving.write('WEBPVP8X', 8, 'latin1');
    moving[20] = 0x02;
    expect(() => sharedFileOf(file({ mediaType: 'image/webp' }), moving)).toThrow(FileRefused);
  });

  it('reads each file once, says why it could not read one and gives earlier files back to the conversation', async () => {
    const read = vi.fn(async (item: { id: string }) => {
      if (item.id === 'gone') throw new Error('no such file');
      return PNG;
    });
    const source = { place: 'c1', read };
    const first = await readShared([file({ id: 'a', mediaType: 'image/png' }), file({ id: 'gone', mediaType: 'image/png' }), file({ id: 'voice', mediaType: 'audio/ogg' }), file({ id: 'big', size: LIMITS.image + 1 })], source, LIMITS);
    expect(first.files.map((item) => item.name)).toEqual(['photo.png']);
    expect(first.refused.map((item) => item.problem)).toEqual(['failed', 'type', 'size']);
    expect(read).toHaveBeenCalledTimes(2);

    const turns = [
      { role: 'user' as const, content: 'one', shared: [file({ id: 'old', mediaType: 'image/png' })] },
      { role: 'user' as const, content: 'two', shared: [file({ id: 'a', mediaType: 'image/png' })] },
      { role: 'assistant' as const, content: 'ok' },
      { role: 'user' as const, content: 'three', shared: [file({ id: 'c', mediaType: 'image/png' })] },
    ];
    const history = await withSharedFiles(turns, source, { ...LIMITS, again: 2 });
    expect(history.map((turn) => turn.files?.length ?? 0)).toEqual([0, 1, 0, 1]);
    expect(history.every((turn) => !('shared' in turn))).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
    expect((await withSharedFiles(turns, null, LIMITS)).every((turn) => !turn.files)).toBe(true);
  });
});
