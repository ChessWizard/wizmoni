import { describe, expect, it, vi } from 'vitest';
import type { Licence, ProductRelease, Upgrade } from '@prisma/client';
import type { CustomerMessage } from '@/core/onprem/mail';
import { htmlMessage, plainMessage } from '@/core/onprem/mail';
import type { ServerPlace } from '@/core/onprem/tool';
import { UPGRADE_STATES } from '@/core/onprem/upgrade';
import type { InstallationWithProduct } from '@/services/onprem/installations';
import type { Approval } from '@/services/onprem/upgrades';

vi.mock('@/services/db/client', () => ({ prisma: {} }));

const NOW = Date.parse('2026-12-23T10:00:00Z');
const at = (text: string) => new Date(text);

const installation = (over: Partial<InstallationWithProduct> = {}) =>
  ({ id: 'i1', customer: 'Acme <Ops>', language: 'en', access: 'connected', mode: 'customer', channel: 'stable', version: '1.5.0', contacts: [], product: { name: 'Orders Suite', slug: 'orders-suite' }, ...over }) as InstallationWithProduct;
const licence = (over: Partial<Licence> = {}) =>
  ({ serial: 'LIC-AAAA-BBBB-CCCC', planName: 'Standard', state: 'active', startsAt: at('2026-01-01T00:00:00Z'), expiresAt: at('2026-12-31T23:59:59Z'), updatesUntil: at('2026-12-31T23:59:59Z'), servers: 3, token: 'aaa.bbb.ccc', ...over }) as Licence;
const release = (over: Partial<ProductRelease> = {}) =>
  ({ version: '1.6.0', kind: 'feature', reversible: true, downtimeMin: 10, deadline: at('2027-01-15T23:59:59Z'), releasedAt: at('2026-12-01T00:00:00Z'), notes: { en: 'Faster <search>', tr: 'Daha hızlı <arama>' }, ...over }) as unknown as ProductRelease;
const upgrade = (over: Partial<Upgrade> = {}) =>
  ({ id: 'u1', kind: 'upgrade', state: 'planned', fromVersion: '1.5.0', toVersion: '1.6.0', note: 'After the stock count', startsAt: at('2026-12-24T19:00:00Z'), endsAt: at('2026-12-24T21:00:00Z'), approvedBy: 'Wizard', approvedAt: at('2026-12-23T12:00:00Z'), ...over }) as Upgrade;

const PLACES: ServerPlace[] = [{ folder: '/opt/orders-suite', script: 'orders.sh', servers: [] }];

const RAW = /\{\w+\}|customer(?:Mail|Page|Package)\.|(?:^|[\s>])(?:licence|expiry|updates|release|approval|result|fact|state)\.(?!jwt)[a-z]/m;

function clean(message: CustomerMessage) {
  const text = plainMessage(message);
  expect(text, text).not.toMatch(RAW);
  expect(message.subject).not.toMatch(RAW);
  expect(message.subject.length).toBeGreaterThan(5);
  const html = htmlMessage(message);
  expect(html).not.toContain('<Ops>');
  expect(html).not.toContain('<search>');
  return text;
}

describe('messages to a customer', () => {
  it('are complete in both languages, for every kind of access', async () => {
    const mails = await import('@/services/onprem/mails');
    for (const language of ['en', 'tr']) {
      for (const access of ['connected', 'limited', 'offline']) {
        for (const mode of ['customer', 'managed', 'bundle']) {
          const row = installation({ language, access, mode });
          clean(mails.licenceMessage(row, licence(), PLACES));
          clean(mails.licenceMessage(row, licence({ expiresAt: null, updatesUntil: null, planName: '', servers: null }), PLACES));
          for (const kind of ['expiry', 'updates'] as const) {
            clean(mails.endingMessage(row, licence(), kind, NOW));
            clean(mails.endingMessage(row, licence(), kind, NOW + 30 * 86_400_000));
          }
          for (const covered of [licence(), null]) {
            clean(mails.releaseMessage(row, release(), covered, PLACES, NOW));
            clean(mails.releaseMessage(row, release({ kind: 'security', reversible: false, downtimeMin: null, deadline: null }), covered, PLACES, NOW));
          }
          clean(mails.approvalMessage(row, upgrade(), release(), 'https://updates.example.com/api/onprem/approvals/abc'));
          clean(mails.approvalMessage(row, upgrade({ kind: 'rollback', fromVersion: null }), null, 'https://updates.example.com/api/onprem/approvals/abc'));
          for (const state of ['done', 'failed', 'rolledback']) clean(mails.resultMessage(row, upgrade({ state })));
        }
      }
    }
  });

  it('carry the licence file only when the servers cannot fetch it', async () => {
    const { licenceMessage } = await import('@/services/onprem/mails');
    expect(plainMessage(licenceMessage(installation(), licence(), PLACES))).not.toContain('aaa.bbb.ccc');
    const file = plainMessage(licenceMessage(installation({ access: 'offline', mode: 'bundle' }), licence(), PLACES));
    expect(file).toContain('aaa.bbb.ccc');
    expect(file).toContain('sudo sh /opt/orders-suite/orders.sh licence install licence.jwt');
  });

  it('name the script and its folder as they are on each server', async () => {
    const { releaseMessage } = await import('@/services/onprem/mails');
    const places: ServerPlace[] = [
      { folder: '/opt/orders-suite', script: 'orders.sh', servers: ['app-1', 'app-2'] },
      { folder: '/srv/orders', script: 'tools/orders.sh', servers: ['db-1'] },
      { folder: null, script: 'former.sh', servers: ['old-1'] },
    ];
    for (const language of ['en', 'tr']) {
      const message = releaseMessage(installation({ language }), release(), licence(), places, NOW);
      const text = clean(message);
      expect(text).toMatch(/app-1, app-2[\s\S]*sudo sh \/opt\/orders-suite\/orders\.sh upgrade[\s\S]*db-1[\s\S]*sudo sh \/srv\/orders\/tools\/orders\.sh upgrade[\s\S]*old-1[\s\S]*sudo sh former\.sh upgrade/);
      expect(clean(releaseMessage(installation({ language }), release(), licence(), PLACES, NOW))).not.toContain('app-1');
    }
  });

  it('give the command only to a customer who may run it now', async () => {
    const { releaseMessage } = await import('@/services/onprem/mails');
    const command = /sudo sh \/opt\/orders-suite\/orders\.sh upgrade/;
    expect(plainMessage(releaseMessage(installation(), release(), licence(), PLACES, NOW))).toMatch(command);
    expect(plainMessage(releaseMessage(installation({ mode: 'managed' }), release(), licence(), PLACES, NOW))).not.toMatch(command);
    expect(plainMessage(releaseMessage(installation({ access: 'offline', mode: 'bundle' }), release(), licence(), PLACES, NOW))).not.toMatch(command);
    expect(plainMessage(releaseMessage(installation(), release(), licence({ updatesUntil: at('2026-06-30T23:59:59Z') }), PLACES, NOW))).not.toMatch(command);
  });
});

describe('the approval page', () => {
  const approval = (over: Partial<Upgrade> = {}, language = 'en') => ({ ...upgrade(over), installation: installation({ language }), release: release() }) as unknown as Approval;

  it('has a text for every state in both languages and never shows raw markup', async () => {
    const { approvalPage, closedPage } = await import('@/services/onprem/approval-page');
    for (const language of ['en', 'tr']) {
      for (const state of UPGRADE_STATES) {
        for (const kind of ['upgrade', 'rollback']) {
          const page = approvalPage(approval({ state, kind }, language), new Date(NOW));
          expect(page.replace(/<style>[\s\S]*<\/style>/, ''), `${language} ${state}`).not.toMatch(RAW);
          expect(page).toContain(`lang="${language}"`);
          expect(page).not.toContain('<Ops>');
        }
      }
      expect(closedPage(language as 'en' | 'tr')).not.toMatch(/customerPage\./);
    }
  });

  it('asks only while the window has not passed', async () => {
    const { PAGE_HEADERS, approvalPage } = await import('@/services/onprem/approval-page');
    expect(approvalPage(approval(), new Date(NOW))).toContain('value="approve"');
    expect(approvalPage(approval(), new Date('2026-12-25T00:00:00Z'))).not.toContain('value="approve"');
    expect(approvalPage(approval({ state: 'done' }), new Date(NOW))).not.toContain('<button');
    expect(PAGE_HEADERS['content-security-policy']).toContain("default-src 'none'");
    expect(PAGE_HEADERS['content-security-policy']).toContain("form-action 'self'");
    expect(PAGE_HEADERS['referrer-policy']).toBe('no-referrer');
  });
});
