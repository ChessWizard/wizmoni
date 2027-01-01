import { attackGuide } from './attacks';
import { cloudGuides } from './cloud';
import type { Guide, GuideBuilder, GuideFacts, GuideSubject } from './model';
import { code } from './model';
import { exposureGuide, hostPortsGuide, projectGuides } from './project';
import { runtimeGuides } from './runtime';
import { addressGuide, clickhouseGuides, natsGuides, postgresGuides, redisGuides, transportGuide } from './stores';
import { versionGuide } from './versions';
import { adminGuide, webGuides } from './web';

export type { Guide, GuideCare, GuideCode, GuideFacts, GuideLink, GuidePlace, GuideSubject } from './model';
export { GUIDE_CARES, GUIDE_CHOICES, GUIDE_ENGINES, GUIDE_PLACES, NO_SUBJECT, guideEngine, guideSubject, placeName, unfinished } from './model';

const consoleGuide =
  (page: string): GuideBuilder =>
  (subject) => ({
    change: [code('browser', 'txt', `${(subject.sites[0] ?? 'https://YOUR_DOMAIN').replace(/\/$/, '')}/ui/console/${page}`)],
    care: 'lockout',
    links: [{ name: 'ZITADEL: default settings', url: 'https://zitadel.com/docs/guides/manage/console/default-settings' }],
  });

const GUIDES: Record<string, GuideBuilder> = {
  'security.exposure': exposureGuide,
  'security.address.public': addressGuide,
  'security.admin.open': adminGuide,
  'security.host.ports': hostPortsGuide,
  'security.transport.plain': transportGuide,
  'security.zitadel.login': consoleGuide('instance?id=login'),
  'security.zitadel.admins': consoleGuide('instance/members'),
  'security.zitadel.tokens': consoleGuide('users?type=machine'),
  'security.version.unsupported': versionGuide('unsupported'),
  'security.version.behind': versionGuide('behind'),
  'security.version.vulnerable': versionGuide('vulnerable'),
  'security.attack.exploit': attackGuide('exploit'),
  'security.attack.probe': attackGuide('probe'),
  'security.attack.login': attackGuide('login'),
  'security.attack.flood': attackGuide('flood'),
  'security.attack.bots': attackGuide('bots'),
  'security.attack.identity': attackGuide('identity', 'breach'),
  'security.attack.breach': attackGuide('breach', 'breach'),
  ...projectGuides,
  ...cloudGuides,
  ...postgresGuides,
  ...redisGuides,
  ...clickhouseGuides,
  ...natsGuides,
  ...runtimeGuides,
  ...webGuides,
};

export const hasGuide = (check: string): boolean => Object.hasOwn(GUIDES, check);

/** What to change, how to apply it, how to see that it worked and what to watch out for; null for results of other tools and of the team's own checks. */
export function guideFor(check: string, subject: GuideSubject, facts: Partial<GuideFacts>): Guide | null {
  if (!hasGuide(check)) return null;
  const made = GUIDES[check](subject, { params: facts.params ?? {}, evidence: facts.evidence ?? {} });
  const change = (made.change ?? []).filter((item) => item.code);
  return { change, apply: change.length ? (made.apply ?? []) : [], verify: made.verify ?? [], care: [made.care ?? 'nothing'].flat(), links: made.links ?? [] };
}
