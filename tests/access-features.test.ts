import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { effectiveRole } from '@/core/auth/access';
import type { ClaimOverrides, Claims } from '@/core/auth/claims';
import {
  AREAS,
  DEFAULT_CLAIMS,
  FULL_CLAIMS,
  allows,
  claimsFrom,
  claimsOf,
  closedFeatures,
  featureChanges,
  featuresAbove,
  givesTooMuch,
  limited,
  openSegments,
  opensSegment,
  overridesOn,
  parseClaims,
  switchedOn,
} from '@/core/auth/claims';
import { areaDiffers, capClaims, exceptionCount, featureAllowed, featureDiffers, resetArea, sameClaims, withFeature } from '@/core/auth/drafts';
import type { Feature } from '@/core/auth/features';
import { FEATURES, FEATURE_KEYS, areaOf, childrenOf, depthOf, featuresOf, parentOf, pathOf } from '@/core/auth/features';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { FULL_ACCESS } from '@/core/claude/access';
import { EXPLORER_QUERIES, explorerFeature } from '@/core/explorer/catalog';
import { projectTabs } from '@/features/settings/project-tabs';
import { envTabs } from '@/features/environments/tabs';

const RANK = { view: 0, operate: 1, configure: 2 } as const;
const VIEWER = DEFAULT_CLAIMS.VIEWER;
const can = (claims: Claims, feature: Feature) => allows({ claims }, feature);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe('the permission tree', () => {
  it('hangs every permission under an existing area and an existing parent', () => {
    for (const feature of FEATURE_KEYS) {
      expect(AREAS, feature).toContain(areaOf(feature));
      const steps = feature.split('.');
      if (steps.length > 2) expect(FEATURES, feature).toHaveProperty([steps.slice(0, -1).join('.')]);
      expect(depthOf(feature)).toBe(steps.length - 1);
    }
  });

  it('never asks a lower level for a child than for its parent', () => {
    for (const feature of FEATURE_KEYS) {
      const above = parentOf(feature);
      if (above) expect(RANK[FEATURES[feature]], feature).toBeGreaterThanOrEqual(RANK[FEATURES[above]]);
    }
  });

  it('gives every area at least one permission and lists children under their parent', () => {
    for (const area of AREAS) expect(featuresOf(area).length, area).toBeGreaterThan(0);
    expect(childrenOf('resources.explorer')).toEqual(['resources.explorer.performance', 'resources.explorer.contents', 'resources.explorer.sql']);
    expect(pathOf('resources.explorer.sql')).toEqual(['resources.explorer', 'resources.explorer.sql']);
    const order = featuresOf('resources');
    for (const feature of order) {
      const above = parentOf(feature);
      if (above) expect(order.indexOf(above)).toBeLessThan(order.indexOf(feature));
    }
  });

  it('checks every permission somewhere in the product', () => {
    const text = [...files('src/features'), ...files('src/services'), ...files('src/app'), 'src/core/explorer/catalog.ts', 'src/core/claude/access.ts', 'src/core/auth/scopes.ts', 'src/core/auth/claims.ts']
      .filter((path) => !path.endsWith('claim-tree.tsx'))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(FEATURE_KEYS.filter((feature) => !text.includes(`'${feature}'`))).toEqual([]);
  });
});

describe('single permissions', () => {
  it('follow the level of their area until someone switches them', () => {
    expect(can(VIEWER, 'resources.explorer')).toBe(true);
    expect(can(VIEWER, 'resources.explorer.sql')).toBe(false);
    expect(can(DEFAULT_CLAIMS.DEVELOPER, 'resources.explorer.sql')).toBe(true);
    expect(can({ ...VIEWER, 'resources.explorer.sql': 'on' }, 'resources.explorer.sql')).toBe(true);
  });

  it('keep resources open while every query is closed', () => {
    const claims: Claims = { ...DEFAULT_CLAIMS.DEVELOPER, 'resources.explorer': 'off' };
    expect(claims.resources).toBe('configure');
    expect(can(claims, 'resources.manage')).toBe(true);
    for (const query of EXPLORER_QUERIES) expect(can(claims, explorerFeature(query)), query.id).toBe(false);
    expect(can(claims, 'resources.logs')).toBe(true);
  });

  it('are closed with the area and with their parent, whatever their own switch says', () => {
    expect(can({ ...VIEWER, resources: 'none', 'resources.explorer': 'on' }, 'resources.explorer')).toBe(false);
    expect(can({ ...FULL_CLAIMS, 'incidents.act': 'off', 'incidents.act.page': 'on' }, 'incidents.act.page')).toBe(false);
  });

  it('store only what differs from the role and fall back when switched back', () => {
    const base = DEFAULT_CLAIMS.DEVELOPER;
    const closed = withFeature(base, base, 'resources.explorer', false);
    expect(overridesOn(base, closed)).toEqual({ 'resources.explorer': 'off' });
    expect(featureDiffers(closed, base, 'resources.explorer')).toBe(true);
    expect(overridesOn(base, withFeature(closed, base, 'resources.explorer', true))).toEqual({});
    const chaos = withFeature(base, base, 'tests.chaos.run', true);
    expect(overridesOn(base, chaos)).toEqual({ 'tests.chaos.run': 'on' });
    expect(sameClaims(withFeature(chaos, base, 'tests.chaos.run', false), base)).toBe(true);
  });

  it('go back to the role one area at a time', () => {
    const base = DEFAULT_CLAIMS.DEVELOPER;
    const draft: Claims = { ...base, resources: 'view', 'resources.logs': 'on', 'costs.budgets': 'off' };
    expect(areaDiffers(draft, base, 'resources')).toBe(2);
    const reset = resetArea(draft, base, 'resources');
    expect(areaDiffers(reset, base, 'resources')).toBe(0);
    expect(reset['costs.budgets']).toBe('off');
    expect(exceptionCount(draft, base, FULL_ACCESS, FULL_ACCESS)).toBe(3);
  });

  it('describe what was opened and closed', () => {
    expect(featureChanges(VIEWER, { ...VIEWER, 'resources.logs': 'on', 'resources.explorer': 'off' })).toEqual([
      { feature: 'resources.explorer', open: false },
      { feature: 'resources.logs', open: true },
    ]);
    expect(featureChanges(VIEWER, { ...VIEWER, 'resources.explorer': 'on' })).toEqual([]);
  });

  it('read stored switches and refuse anything unknown', () => {
    expect(parseClaims({ resources: 'view', 'resources.explorer': 'off', 'resources.fly': 'on', 'resources.logs': 'maybe' })).toEqual({ resources: 'view', 'resources.explorer': 'off' });
    expect(claimsFrom({ resources: 'view' })).toBeNull();
    expect(claimsFrom({ ...VIEWER, 'resources.explorer': 'off' })).toMatchObject({ 'resources.explorer': 'off' });
  });
});

describe('handing out single permissions', () => {
  const narrowed: Claims = { ...FULL_CLAIMS, 'secrets.reveal': 'off' };

  it('stops at what the person giving it holds', () => {
    const base = DEFAULT_CLAIMS.DEVELOPER;
    const wanted: Claims = { ...base, 'secrets.reveal': 'on' };
    expect(featuresAbove(narrowed, wanted, [base])).toEqual(['secrets.reveal']);
    expect(givesTooMuch(narrowed, wanted, [base])).toBe(true);
    expect(givesTooMuch(FULL_CLAIMS, wanted, [base])).toBe(false);
    expect(givesTooMuch(narrowed, wanted, [base, wanted])).toBe(false);
    expect(featureAllowed('secrets.reveal', narrowed, [base])).toBe(false);
  });

  it('closes what a copied person may do but the copier may not', () => {
    const { claims, closed } = capClaims(narrowed, DEFAULT_CLAIMS.ADMIN, [DEFAULT_CLAIMS.VIEWER]);
    expect(closed).toEqual(['secrets.reveal']);
    expect(can(claims, 'secrets.reveal')).toBe(false);
    expect(can(claims, 'secrets.values')).toBe(true);
  });

  it('raises an area level only together with rights the giver has for its permissions', () => {
    const base = DEFAULT_CLAIMS.DEVELOPER;
    expect(givesTooMuch(narrowed, { ...base, secrets: 'configure' }, [base])).toBe(true);
    expect(givesTooMuch(narrowed, { ...base, secrets: 'configure', 'secrets.reveal': 'off' }, [base])).toBe(false);
  });
});

describe('limits of a project', () => {
  const within = (claims: Claims, limits: ClaimOverrides) => limited(claims, limits);

  it('close a feature for everyone without raising anyone', () => {
    const limits: ClaimOverrides = { 'resources.explorer': 'off', costs: 'view' };
    const admin = within(DEFAULT_CLAIMS.ADMIN, limits);
    expect(can(admin, 'resources.explorer')).toBe(false);
    expect(can(admin, 'resources.manage')).toBe(true);
    expect(admin.costs).toBe('view');
    expect(can(admin, 'costs.rates')).toBe(false);
    expect(within(DEFAULT_CLAIMS.EDITOR, limits).costs).toBe('none');
  });

  it('can leave one permission open below a capped area, only for those who already had it', () => {
    const limits: ClaimOverrides = { resources: 'view', 'resources.logs': 'on' };
    expect(can(within(DEFAULT_CLAIMS.DEVELOPER, limits), 'resources.logs')).toBe(true);
    expect(can(within(DEFAULT_CLAIMS.DEVELOPER, limits), 'resources.scale')).toBe(false);
    expect(can(within(VIEWER, limits), 'resources.logs')).toBe(false);
  });

  it('also stop permissions that were switched on for one person', () => {
    const person: Claims = { ...VIEWER, 'resources.explorer.sql': 'on' };
    expect(can(within(person, { resources: 'view' }), 'resources.explorer.sql')).toBe(false);
    expect(can(within(person, { 'resources.explorer.sql': 'off' }), 'resources.explorer.sql')).toBe(false);
  });
});

describe('projects a person can open', () => {
  it('are none until someone adds them', () => {
    expect(effectiveRole('DEVELOPER', null, false, false)).toBeNull();
    expect(effectiveRole('DEVELOPER', 'VIEWER', false, false)).toBe('VIEWER');
    expect(effectiveRole('DEVELOPER', null, false, true)).toBe('DEVELOPER');
    expect(effectiveRole('DEVELOPER', null, true, true)).toBeNull();
    expect(effectiveRole('DEVELOPER', 'NONE', false, true)).toBeNull();
    expect(effectiveRole('OWNER', null, true, false)).toBe('OWNER');
  });
});

describe('screens', () => {
  it('leave the menu when their permission is closed', () => {
    expect(opensSegment({ claims: VIEWER }, 'topology')).toBe(true);
    const closed = { claims: { ...VIEWER, 'resources.topology': 'off' as const } };
    expect(opensSegment(closed, 'topology')).toBe(false);
    expect(openSegments(closed)).toContain('resources');
    expect(openSegments(closed)).not.toContain('topology');
    expect(openSegments({ claims: { ...VIEWER, environments: 'none', secrets: 'view' } })).toContain('environments');
  });

  it('show only the tabs that are open and never one that was only asked for', () => {
    const doors = { runs: 'tests.runs', chaos: 'tests.chaos' } as const;
    const tabs = openTabs({ claims: { ...VIEWER, 'tests.chaos': 'off' } }, ['overview', 'runs', 'chaos'] as const, doors);
    expect(tabs).toEqual(['overview', 'runs']);
    expect(tabOf('chaos', tabs)).toBe('overview');
    expect(tabOf('runs', tabs)).toBe('runs');
    expect(tabOf('runs', [])).toBeNull();
  });

  it('hide settings tabs that belong to a closed area', () => {
    expect(projectTabs({ claims: FULL_CLAIMS })).toEqual(['general', 'providers', 'incidents', 'ingest', 'status', 'claude', 'danger']);
    expect(projectTabs({ claims: { ...FULL_CLAIMS, incidents: 'none', 'reliability.statusPage': 'off', 'settings.project.delete': 'off' } })).toEqual(['general', 'providers', 'ingest', 'claude']);
    expect(envTabs({ secretsView: false, history: false })).toEqual(['values', 'targets', 'approvals']);
  });

  it('get the list of closed permissions, never of open ones', () => {
    const closed = closedFeatures({ claims: claimsOf('SUPPORT', {}, { 'help.publish': 'off' }) });
    expect(closed).toContain('help.publish');
    expect(closed).not.toContain('help.write');
    expect(closed.every((feature) => !switchedOn(DEFAULT_CLAIMS.SUPPORT, feature) || feature === 'help.publish' || DEFAULT_CLAIMS.SUPPORT[areaOf(feature)] === 'none')).toBe(true);
  });
});
