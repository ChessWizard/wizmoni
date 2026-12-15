import { describe, expect, it } from 'vitest';
import { gceName, isPolicyDue, runsToPrune, timestampSlug } from '@/core/backups/types';
import { describeError } from '@/core/format/errors';
import { formatAgo, formatBytes, formatDuration } from '@/core/format/units';
import { notificationTime, slackPayload } from '@/core/notifications/types';
import { isSlug, slugify } from '@/core/projects/slug';
import { createTranslator, translateDynamic } from '@/shared/i18n/translate';

describe('durations', () => {
  it('reads naturally in both languages', () => {
    expect(formatDuration(272)).toBe('4m 32s');
    expect(formatDuration(272, 'tr-TR')).toBe('4 dk 32 sn');
    expect(formatDuration(90_061)).toBe('1d 1h');
    expect(formatDuration(0.25)).toBe('250ms');
    expect(formatDuration(null)).toBe('—');
  });

  it('measures how long ago', () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0);
    expect(formatAgo(now - 65_000, now, 'tr-TR')).toBe('1 dk 5 sn');
    expect(formatAgo(null, now)).toBe('—');
    expect(formatAgo(now - 519, now, 'tr-TR')).toBe('1 sn');
    expect(formatAgo(now + 5_000, now, 'tr-TR')).toBe('1 sn');
  });

  it('formats bytes', () => {
    expect(formatBytes(1536, 'en-US')).toContain('KB');
  });
});

describe('describeError', () => {
  it('surfaces the cause that fetch hides', () => {
    const failure = new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    expect(describeError(failure)).toBe('fetch failed: ECONNREFUSED');
    expect(describeError(new Error('plain'))).toBe('plain');
    expect(describeError('text')).toBe('text');
  });
});

describe('translations', () => {
  it('fill numbers in the reader’s locale', () => {
    const params = { resource: 'nats', stream: 'DLQ', messages: 1539, perHour: 1539.6 };
    expect(createTranslator('en')('rule.stream.dlq.activity.message', params)).toContain('1,539.6');
    expect(createTranslator('tr')('rule.stream.dlq.activity.message', params)).toContain('1.539,6');
  });

  it('fall back for unknown runtime keys instead of printing them', () => {
    expect(translateDynamic('tr', 'no.such.key', undefined, 'fallback')).toBe('fallback');
    expect(translateDynamic('tr', 'flow.reason.cooldown')).toContain('Atlandı');
  });
});

describe('Slack payloads', () => {
  const input = {
    severity: 'CRIT' as const,
    severityLabel: 'Critical',
    kindLabel: 'Finding opened',
    project: 'Payments',
    title: 'Consumer stalled',
    body: 'ORDERS/billing has messages waiting (40) & acknowledged none.',
    facts: [
      { label: 'Resource', value: 'nats-prod · NATS server' },
      { label: 'Empty', value: '' },
    ],
    sections: [
      { heading: 'What to do', lines: ['Check that the worker is running.', 'Peek the next message.'], numbered: true },
      { heading: 'Nothing', lines: [] },
    ],
    link: 'https://wizmoni.example.com/p/payments/insights?f=1',
    linkLabel: 'Open in wizmoni',
    footer: 'Sent by wizmoni · finding.opened',
  };

  it('carry a one-line summary for the banner', () => {
    const payload = slackPayload(input);
    expect(payload.text).toContain('*Consumer stalled* · _Payments_');
    expect(payload.text).toContain('<https://wizmoni.example.com/p/payments/insights?f=1|Open in wizmoni>');
    expect(payload.text).toContain('&amp;');
  });

  it('lay the details out as blocks: header, context, body, facts, numbered steps, button, footer', () => {
    const blocks = slackPayload(input).blocks as { type: string; text?: { text: string }; fields?: { text: string }[]; elements?: { url?: string; style?: string }[] }[];
    expect(blocks.map((block) => block.type)).toEqual(['header', 'context', 'section', 'section', 'section', 'actions', 'context']);
    expect(blocks[0].text?.text).toBe(':rotating_light: Consumer stalled');
    expect(blocks[3].fields?.map((field) => field.text)).toEqual(['*Resource*\nnats-prod · NATS server']);
    expect(blocks[4].text?.text).toBe('*What to do*\n1. Check that the worker is running.\n2. Peek the next message.');
    expect(blocks[5].elements?.[0]).toMatchObject({ url: input.link, style: 'danger' });
  });

  it('write the time in the channel language with its time zone', () => {
    const at = new Date(Date.UTC(2026, 11, 2, 9, 5));
    expect(() => notificationTime(at, 'en-US')).not.toThrow();
    expect(notificationTime(at, 'tr-TR')).toMatch(/2026/);
    expect(notificationTime(at, 'en-US')).toMatch(/Dec/);
  });

  it('leave the button out when the link is not an address Slack can open', () => {
    const blocks = slackPayload({ ...input, link: '/p/payments/insights' }).blocks as { type: string }[];
    expect(blocks.some((block) => block.type === 'actions')).toBe(false);
  });
});

describe('projects', () => {
  it('turn names into addresses, Turkish letters included', () => {
    expect(slugify('Ödeme Servisi Üretim')).toBe('odeme-servisi-uretim');
    expect(slugify('  Payments / Prod  ')).toBe('payments-prod');
    expect(isSlug('payments-prod')).toBe(true);
    expect(isSlug('Payments Prod')).toBe(false);
  });
});

describe('backup helpers', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);

  it('know when a policy is due', () => {
    expect(isPolicyDue(null, 60, now)).toBe(true);
    expect(isPolicyDue(now - 59 * 60_000, 60, now)).toBe(false);
    expect(isPolicyDue(now - 60 * 60_000, 60, now)).toBe(true);
  });

  it('prune only succeeded runs beyond the newest ones', () => {
    const runs = [
      { id: 'a', startedAt: 1, status: 'SUCCEEDED' },
      { id: 'b', startedAt: 2, status: 'FAILED' },
      { id: 'c', startedAt: 3, status: 'SUCCEEDED' },
      { id: 'd', startedAt: 4, status: 'SUCCEEDED' },
    ];
    expect(runsToPrune(runs, 2).map((run) => run.id)).toEqual(['a']);
    expect(runsToPrune(runs, 0).map((run) => run.id)).toEqual(['c', 'a']);
  });

  it('name snapshots the way Compute Engine accepts', () => {
    const name = gceName('Wizmoni', 'NATS_Dev', timestampSlug(now));
    expect(name).toMatch(/^[a-z][a-z0-9-]{0,62}$/);
    expect(gceName('1abc')).toBe('w-1abc');
    expect(timestampSlug(now)).toBe('20261201t120000z');
  });
});
