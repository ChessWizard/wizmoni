import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '@/core/auth/roles';
import { BACKUP_STRATEGIES } from '@/core/backups/types';
import { EFFORTS } from '@/core/claude/prompts';
import { NOTIFICATION_KINDS } from '@/core/notifications/types';
import { RESOURCE_KINDS, WORKER_PLATFORMS } from '@/core/resources/kinds';
import { RULES } from '@/core/rules/catalog';
import { SEVERITIES } from '@/core/rules/types';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const EN = en as Record<string, string>;
const TR = tr as Record<string, string>;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'generated' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe('catalogues', () => {
  it('have the same keys in English and Turkish', () => {
    expect(Object.keys(TR).sort()).toEqual(Object.keys(EN).sort());
  });

  it('keep the same placeholders in both languages', () => {
    for (const key of Object.keys(EN)) {
      expect(placeholders(TR[key]), key).toEqual(placeholders(EN[key]));
    }
  });

  it('have no empty entries', () => {
    for (const [key, value] of [...Object.entries(EN), ...Object.entries(TR)]) {
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });
});

describe('keys chosen at runtime', () => {
  it('cover every rule: title, message, about and each fix', () => {
    for (const rule of RULES) {
      for (const part of ['title', 'message', 'about']) expect(EN, `${rule.key}.${part}`).toHaveProperty([`rule.${rule.key}.${part}`]);
      for (let index = 1; index <= rule.fixes; index++) expect(EN).toHaveProperty([`rule.${rule.key}.fix.${index}`]);
      expect(EN).toHaveProperty([`category.${rule.category}`]);
    }
  });

  it('cover every enumerated value the screens print', () => {
    const families: [string, readonly string[]][] = [
      ['notif.kind.', NOTIFICATION_KINDS],
      ['role.', ROLES],
      ['severity.', SEVERITIES],
      ['status.', ['UP', 'DEGRADED', 'DOWN', 'UNKNOWN']],
      ['kind.', RESOURCE_KINDS],
      ['settings.effort.', EFFORTS],
      ['worker.platform.', WORKER_PLATFORMS],
      ['worker.platformHint.', WORKER_PLATFORMS],
      ['worker.source.', ['platform', 'nats', 'unknown']],
      ['backup.strategy.', BACKUP_STRATEGIES],
      ['backup.strategyHint.', BACKUP_STRATEGIES],
      ['backup.status.', ['RUNNING', 'SUCCEEDED', 'FAILED']],
      ['backup.trigger.', ['schedule', 'manual', 'flow']],
      ['flow.outcome.', ['SKIPPED', 'DRY_RUN', 'ACTED', 'FAILED']],
      ['flow.action.', ['scale_fixed', 'scale_auto', 'notify', 'webhook', 'backup']],
      ['flow.actionHint.', ['scale_fixed', 'scale_auto', 'notify', 'webhook', 'backup']],
      ['capacity.source.', ['measured', 'configured', 'lower-bound', 'unknown']],
      ['credential.kind.', ['gcp-service-account', 'gcp-adc', 'gcp-metadata']],
      ['project.env.', ['CLOUD', 'ONPREM', 'HYBRID']],
      ['analysis.risk.', ['low', 'medium', 'high', 'critical']],
      ['analysis.urgency.', ['now', 'soon', 'later']],
      ['analysis.kind.', ['scale', 'configuration', 'code', 'infrastructure', 'investigate', 'backup', 'other']],
      ['settings.key.source.', ['settings', 'env', 'none']],
    ];
    for (const [prefix, values] of families) {
      for (const value of values) expect(EN, prefix + value).toHaveProperty([prefix + value]);
    }
  });

  it('cover every key the code stores for later: titles, bodies, reasons, errors, test lines', () => {
    const pattern =
      /(?:titleKey|bodyKey|reasonKey|labelKey|error|ok):\s*'([a-z][a-zA-Z]*\.[\w.-]+)'|missing\.push\('([^']+)'\)|record\('[A-Z_]+',\s*'([^']+)'|\bkey:\s*'(test\.[\w.-]+)'/g;
    const names = new Set<string>([...RULES.map((rule) => rule.key), ...NOTIFICATION_KINDS]);
    const used = new Set<string>();
    for (const file of sources('src')) {
      for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
        const key = match[1] ?? match[2] ?? match[3] ?? match[4];
        if (!names.has(key)) used.add(key);
      }
    }
    expect(used.size).toBeGreaterThan(40);
    for (const key of used) expect(EN, key).toHaveProperty([key]);
  });
});
