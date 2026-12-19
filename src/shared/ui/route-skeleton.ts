import type { SkeletonLayout } from './skeleton';

export type RouteShape = { layout: SkeletonLayout; tabs: number; head: boolean };

const P = '^/p/[^/]+';

const RULES: [RegExp, SkeletonLayout, number?, boolean?][] = [
  [new RegExp(`${P}/resources/new$`), 'form'],
  [new RegExp(`${P}/resources/[^/]+/edit$`), 'form', 0, false],
  [new RegExp(`${P}/resources/[^/]+/explorer$`), 'detail', 0, false],
  [new RegExp(`${P}/resources/[^/]+/costs$`), 'tiles', 0, false],
  [new RegExp(`${P}/resources/[^/]+/(logs|certificates|revisions|executions)$`), 'list', 0, false],
  [new RegExp(`${P}/resources/[^/]+$`), 'chart', 0, false],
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
  [new RegExp(`${P}/help/[^/]+$`), 'form', 0, false],
  [new RegExp(`${P}/help$`), 'list', 3],
  [new RegExp(`${P}/(assistant|topology)$`), 'detail'],
  [new RegExp(`${P}/costs$`), 'chart', 5],
  [new RegExp(`${P}/planning$`), 'chart', 3],
  [new RegExp(`${P}/tests$`), 'tiles', 5],
  [new RegExp(`${P}/(reliability|security)$`), 'tiles', 4],
  [new RegExp(`${P}/incidents$`), 'list', 5],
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
];

export function routeSkeleton(href: string): RouteShape {
  const raw = new URL(href, 'http://wizmoni.local').pathname;
  const path = raw.length > 1 ? raw.replace(/\/$/, '') : raw;
  for (const [pattern, layout, tabs = 0, head = true] of RULES) {
    if (pattern.test(path)) return { layout, tabs, head };
  }
  return { layout: 'tiles', tabs: 0, head: true };
}
