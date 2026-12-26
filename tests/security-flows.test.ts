import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { actionSchema, triggerSchema } from '@/core/flows/types';
import { FLOW_TEMPLATES, flowTemplate, isFlowTemplate, isProtective } from '@/core/flows/templates';
import { readLeniently } from '@/core/format/stored';
import { BLOCK_HOURS_MAX } from '@/core/security/blocks';
import { scanNameParam } from '@/core/security/scans';
import { readSecuritySettings } from '@/core/security/settings';
import { translateDynamic } from '@/shared/i18n/translate';

describe('protection flows to start from', () => {
  it('are complete flows a person can save after choosing what is still open', () => {
    for (const key of FLOW_TEMPLATES) {
      const template = flowTemplate(key, 'somebody may be inside');
      expect(triggerSchema.safeParse(template.trigger).success, key).toBe(true);
      expect(actionSchema.safeParse(template.action).success, key).toBe(key !== 'tell');
      expect(isProtective(template.trigger, template.action), key).toBe(true);
    }
    expect(actionSchema.safeParse({ type: 'webhook', url: 'https://siem.example.test/hook' }).success).toBe(true);
  });

  it('have a name and an explanation in both languages', () => {
    for (const key of FLOW_TEMPLATES) {
      for (const locale of ['en', 'tr'] as const) {
        expect(translateDynamic(locale, `flow.template.${key}.name`, undefined, ''), key).not.toBe('');
        expect(translateDynamic(locale, `flow.template.${key}.body`, undefined, ''), key).not.toBe('');
      }
    }
    expect(isFlowTemplate('block')).toBe(true);
    expect(isFlowTemplate('everything')).toBe(false);
  });

  it('are told apart from the other flows', () => {
    expect(isProtective({ type: 'interval', everySec: 60 }, { type: 'webhook', url: 'https://x.example.test' })).toBe(false);
    expect(isProtective({ type: 'interval', everySec: 60 }, { type: 'scan', profileId: '' })).toBe(true);
    expect(isProtective(null, null)).toBe(false);
  });
});

describe('reading stored settings', () => {
  const schema = z.object({ hours: z.number().min(1).default(24), names: z.array(z.string().min(2)).default([]), mode: z.enum(['a', 'b']).default('a') });

  it('keeps every field that is still valid instead of dropping them all', () => {
    expect(readLeniently(schema, { hours: 0, names: ['ok', 'x'], mode: 'b' })).toEqual({ hours: 24, names: ['ok'], mode: 'b' });
    expect(readLeniently(schema, null)).toEqual({ hours: 24, names: [], mode: 'a' });
    expect(readLeniently(schema, 'broken')).toEqual({ hours: 24, names: [], mode: 'a' });
  });

  it('never loses the trusted addresses because another setting went out of range', () => {
    const settings = readSecuritySettings({ watch: { allow: ['203.0.113.0/24'], everyMin: 999_999 }, blocking: { hours: BLOCK_HOURS_MAX + 1, method: 'manual' } });
    expect(settings.watch.allow).toEqual(['203.0.113.0/24']);
    expect(settings.blocking.method).toBe('manual');
    expect(settings.blocking.hours).toBeLessThanOrEqual(BLOCK_HOURS_MAX);
  });
});

describe('the name of a scan plan inside a message', () => {
  it('is translated for the plans wizmoni names itself and kept for the others', () => {
    expect(scanNameParam('security.scan.dailyName')).toBe('msg:security.scan.dailyName');
    expect(scanNameParam('Payments, every hour')).toBe('Payments, every hour');
  });
});
