import type { SkeletonLayout } from './skeleton';

export type RouteShape = { layout: SkeletonLayout; tabs: number };

const P = '^/p/[^/]+';

const RULES: [RegExp, SkeletonLayout, number?][] = [
  [new RegExp(`${P}/resources/new$`), 'form'],
  [new RegExp(`${P}/resources/[^/]+/edit$`), 'form', 5],
  [new RegExp(`${P}/resources/[^/]+/explorer$`), 'detail', 5],
  [new RegExp(`${P}/resources/[^/]+/(costs|security)$`), 'tiles', 5],
  [new RegExp(`${P}/resources/[^/]+/backups$`), 'list'],
  [new RegExp(`${P}/resources/[^/]+/(logs|certificates|revisions|executions)$`), 'list', 5],
  [new RegExp(`${P}/resources/[^/]+$`), 'chart', 5],
  [new RegExp(`${P}/resources$`), 'list'],
  [new RegExp(`${P}/delivery/workflow$`), 'form'],
  [new RegExp(`${P}/delivery/pull/`), 'detail'],
  [new RegExp(`${P}/delivery$`), 'tiles', 3],
  [new RegExp(`${P}/flows/new$`), 'form'],
  [new RegExp(`${P}/(flows|incidents|traces)/[^/]+$`), 'detail'],
  [new RegExp(`${P}/(planning|tests)/chaos/`), 'detail'],
  [new RegExp(`${P}/tests/(scenarios|runs)/`), 'detail'],
  [new RegExp(`${P}/((planning|tests)/loadtests|reliability/check|reliability/slo)/`), 'chart'],
  [new RegExp(`${P}/dashboards(/|$)`), 'cards'],
  [new RegExp(`${P}/help/[^/]+$`), 'form', 5],
  [new RegExp(`${P}/help$`), 'cards'],
  [new RegExp(`${P}/(assistant|topology)$`), 'detail'],
  [new RegExp(`${P}/costs$`), 'chart', 5],
  [new RegExp(`${P}/planning$`), 'chart', 3],
  [new RegExp(`${P}/tests$`), 'tiles', 5],
  [new RegExp(`${P}/security/(scans|attacks)/[^/]+$`), 'detail'],
  [new RegExp(`${P}/reliability$`), 'tiles', 4],
  [new RegExp(`${P}/security$`), 'tiles', 8],
  [new RegExp(`${P}/(incidents|environments)$`), 'list', 5],
  [new RegExp(`${P}/onprem$`), 'tiles', 5],
  [new RegExp(`${P}/insights$`), 'list', 4],
  [new RegExp(`${P}/settings$`), 'form', 7],
  [new RegExp(`${P}/(backups|flows|notifications|traces)$`), 'list'],
  [new RegExp(`${P}$`), 'chart'],
  [/^\/projects\/new$/, 'form'],
  [/^\/projects$/, 'cards'],
  [/^\/settings$/, 'form', 6],
  [/^\/bots\/new$/, 'form'],
  [/^\/bots\/[^/]+\/conversations\/[^/]+$/, 'detail'],
  [/^\/bots\/[^/]+$/, 'tiles', 6],
  [/^\/bots$/, 'cards'],
  [/^\/products\/new$/, 'form'],
  [/^\/products\/[^/]+\/releases\/[^/]+$/, 'detail'],
  [/^\/products\/[^/]+$/, 'list', 5],
  [/^\/products$/, 'cards'],
  [/^\/sdk$/, 'cards', 2],
  [/^\/sdk\/versions$/, 'list', 2],
  [/^\/sdk\/[^/]+\/[^/]+$/, 'detail', 6],
];

export function routeSkeleton(href: string): RouteShape {
  const raw = new URL(href, 'http://wizmoni.local').pathname;
  const path = raw.length > 1 ? raw.replace(/\/$/, '') : raw;
  for (const [pattern, layout, tabs = 0] of RULES) {
    if (pattern.test(path)) return { layout, tabs };
  }
  return { layout: 'tiles', tabs: 0 };
}
