import type { CustomerMail, Licence, ProductRelease, Upgrade } from '@prisma/client';
import { accessOf } from '@/core/onprem/access';
import type { UpgradeMode } from '@/core/onprem/access';
import { daysUntil } from '@/core/onprem/dates';
import type { CustomerMessage, MailKind } from '@/core/onprem/mail';
import { htmlMessage, installWay, licenceWay, plainMessage } from '@/core/onprem/mail';
import type { Contact } from '@/core/onprem/model';
import { contactsOf } from '@/core/onprem/model';
import { coversRelease } from '@/core/onprem/release';
import type { ServerPlace } from '@/core/onprem/tool';
import { toolCommand } from '@/core/onprem/tool';
import { notificationTime } from '@/core/notifications/types';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import { mailConfigured, sendConsoleMail } from '@/services/mail/settings';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE, NUMBER_LOCALE, isLocale } from '@/shared/i18n/config';
import type { Params } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { OnpremError } from './errors';
import type { InstallationWithProduct } from './installations';
import { currentLicence, entitlementFor } from './licences';
import { noteFor } from './releases';

export function localeOf(language: string): Locale {
  return isLocale(language) ? language : DEFAULT_LOCALE;
}

export function customerDay(at: Date | null, locale: Locale): string | null {
  return at ? new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(at) : null;
}

export function customerWindow(upgrade: Pick<Upgrade, 'startsAt' | 'endsAt'>, locale: Locale): string {
  const at = (date: Date | null) => (date ? notificationTime(date, NUMBER_LOCALE[locale]) : '');
  return upgrade.endsAt ? `${at(upgrade.startsAt)} – ${at(upgrade.endsAt)}` : at(upgrade.startsAt);
}

type Text = (key: string, params?: Params) => string;

function writer(installation: InstallationWithProduct): { locale: Locale; t: Text; close: Pick<CustomerMessage, 'footer'> } {
  const locale = localeOf(installation.language);
  const names = { product: installation.product.name, customer: installation.customer };
  const t: Text = (key, params) => translateDynamic(locale, `customerMail.${key}`, { ...names, ...params }, key);
  return { locale, t, close: { footer: t('footer') } };
}

const EMPTY = { paragraphs: [], facts: [], notes: null, code: [], link: null } satisfies Partial<CustomerMessage>;

function licenceFacts(licence: Licence, locale: Locale, t: Text): CustomerMessage['facts'] {
  const never = t('never');
  return [
    { label: t('fact.serial'), value: licence.serial },
    ...(licence.planName ? [{ label: t('fact.plan'), value: licence.planName }] : []),
    { label: t('fact.starts'), value: customerDay(licence.startsAt, locale) ?? '' },
    { label: t('fact.expires'), value: customerDay(licence.expiresAt, locale) ?? never },
    { label: t('fact.updates'), value: customerDay(licence.updatesUntil, locale) ?? never },
    ...(licence.servers ? [{ label: t('fact.servers'), value: String(licence.servers) }] : []),
  ];
}

function commandsFor(places: readonly ServerPlace[], words: string, t: Text): CustomerMessage['code'] {
  return places.map((place) => ({ heading: places.length > 1 ? t('commandOn', { servers: place.servers.join(', ') }) : t('command'), text: toolCommand(place, words) }));
}

export function licenceMessage(installation: InstallationWithProduct, licence: Licence, places: readonly ServerPlace[]): CustomerMessage {
  const { locale, t, close } = writer(installation);
  const file = licenceWay(accessOf(installation.access)) === 'file';
  return {
    ...EMPTY,
    ...close,
    tone: 'ok',
    subject: t('licence.subject'),
    title: t('licence.title'),
    paragraphs: [t(file ? 'licence.file' : 'licence.self')],
    facts: licenceFacts(licence, locale, t),
    code: file
      ? [
          ...commandsFor(places, 'licence install licence.jwt', t),
          { heading: 'licence.jwt', text: licence.token },
        ]
      : [],
  };
}

export function endingMessage(installation: InstallationWithProduct, licence: Licence, kind: 'expiry' | 'updates', now = Date.now()): CustomerMessage {
  const { locale, t, close } = writer(installation);
  const ends = kind === 'expiry' ? licence.expiresAt : licence.updatesUntil;
  const days = ends ? daysUntil(ends.getTime(), now) : 0;
  const over = !ends || days <= 0;
  const params = { days, date: customerDay(ends, locale) ?? '' };
  const name = over ? `${kind}.over` : `${kind}.soon`;
  return { ...EMPTY, ...close, tone: over || days <= 7 ? 'crit' : 'warn', subject: t(`${name}.subject`, params), title: t(`${name}.title`, params), paragraphs: [t(`${name}.body`, params), t(`${kind}.next`)], facts: licenceFacts(licence, locale, t) };
}

export function releaseMessage(installation: InstallationWithProduct, release: ProductRelease, licence: Licence | null, places: readonly ServerPlace[], now = Date.now()): CustomerMessage {
  const { locale, t, close } = writer(installation);
  const security = release.kind === 'security';
  const params = { version: release.version };
  const covered = coversRelease(entitlementFor(licence, now), release.releasedAt.getTime());
  const way = installWay(accessOf(installation.access), installation.mode as UpgradeMode, covered);
  const notes = noteFor(release.notes, locale);
  return {
    ...EMPTY,
    ...close,
    tone: security ? 'crit' : 'info',
    subject: t(security ? 'release.security.subject' : 'release.subject', params),
    title: t(security ? 'release.security.title' : 'release.title', params),
    paragraphs: [...(security ? [t('release.security.body')] : []), t(`release.way.${way}`, params), ...(release.reversible ? [] : [t('release.oneWay')])],
    facts: [
      ...(installation.version ? [{ label: t('fact.installed'), value: installation.version }] : []),
      { label: t('fact.version'), value: release.version },
      ...(release.downtimeMin === null ? [] : [{ label: t('fact.downtime'), value: t('minutes', { count: release.downtimeMin }) }]),
      ...(release.deadline ? [{ label: t('fact.deadline'), value: customerDay(release.deadline, locale) ?? '' }] : []),
    ],
    notes: notes ? { heading: t('release.notes'), text: notes } : null,
    code: way === 'command' ? commandsFor(places, 'upgrade', t) : [],
  };
}

export function approvalMessage(installation: InstallationWithProduct, upgrade: Upgrade, release: ProductRelease | null, url: string): CustomerMessage {
  const { locale, t, close } = writer(installation);
  const params = { version: upgrade.toVersion, from: upgrade.fromVersion ?? '' };
  const back = upgrade.kind === 'rollback';
  const notes = release ? noteFor(release.notes, locale) : '';
  return {
    ...EMPTY,
    ...close,
    tone: release?.kind === 'security' ? 'crit' : 'info',
    subject: t(back ? 'approval.back.subject' : 'approval.subject', params),
    title: t(back ? 'approval.back.title' : 'approval.title', params),
    paragraphs: [t('approval.body'), ...(upgrade.note ? [upgrade.note] : [])],
    facts: [
      ...(upgrade.fromVersion ? [{ label: t('fact.installed'), value: upgrade.fromVersion }] : []),
      { label: t('fact.version'), value: upgrade.toVersion },
      { label: t('fact.window'), value: customerWindow(upgrade, locale) },
      ...(release && release.downtimeMin !== null ? [{ label: t('fact.downtime'), value: t('minutes', { count: release.downtimeMin }) }] : []),
    ],
    notes: notes ? { heading: t('release.notes'), text: notes } : null,
    link: { url, label: t('approval.link') },
  };
}

export function resultMessage(installation: InstallationWithProduct, upgrade: Upgrade): CustomerMessage {
  const { t, close } = writer(installation);
  const outcome = upgrade.state === 'done' ? 'done' : upgrade.state === 'rolledback' ? 'rolledback' : 'failed';
  const params = { version: upgrade.toVersion, from: upgrade.fromVersion ?? '' };
  return {
    ...EMPTY,
    ...close,
    tone: outcome === 'done' ? 'ok' : outcome === 'rolledback' ? 'warn' : 'crit',
    subject: t(`result.${outcome}.subject`, params),
    title: t(`result.${outcome}.title`, params),
    paragraphs: [t(`result.${outcome}.body`, params)],
    facts: [...(upgrade.fromVersion ? [{ label: t('fact.before'), value: upgrade.fromVersion }] : []), { label: t('fact.version'), value: upgrade.toVersion }],
  };
}

export function recipientsOf(contacts: unknown): string[] {
  return [...new Set(contactsOf(contacts).map((contact: Contact) => contact.email.toLowerCase()))];
}

export async function sendCustomerMail(installation: InstallationWithProduct, kind: MailKind, about: string, message: CustomerMessage, sentBy: string | null): Promise<CustomerMail> {
  const recipients = recipientsOf(installation.contacts);
  if (!recipients.length) throw new OnpremError('onprem.error.noContacts', installation.customer);
  if (!(await mailConfigured())) throw new OnpremError('onprem.error.noMail');
  let error: string | null = null;
  try {
    await sendConsoleMail({ to: recipients, subject: message.subject, text: plainMessage(message), html: htmlMessage(message) });
  } catch (failure) {
    error = describeError(failure).slice(0, 500);
  }
  return prisma.customerMail.create({ data: { installationId: installation.id, kind, about: about.slice(0, 120), subject: message.subject.slice(0, 300), recipients, error, sentBy } });
}

export async function canMail(installation: Pick<InstallationWithProduct, 'contacts'>): Promise<boolean> {
  return recipientsOf(installation.contacts).length > 0 && (await mailConfigured());
}

export async function alreadyMailed(installationId: string, kind: MailKind, about: string): Promise<boolean> {
  return (await prisma.customerMail.count({ where: { installationId, kind, about, error: null } })) > 0;
}

export async function licenceForMail(installation: InstallationWithProduct): Promise<Licence> {
  const licence = await currentLicence(installation.id);
  if (!licence) throw new OnpremError('onprem.error.licenceMissing');
  return licence;
}
