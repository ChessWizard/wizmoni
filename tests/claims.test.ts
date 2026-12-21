import { describe, expect, it } from 'vitest';
import { adviceContext, cleanAdvice } from '@/core/auth/advisor';
import { AREAS, DEFAULT_CLAIMS, PROJECT_AREAS, areaOfSegment, claimsOf, overridesAgainst, parseClaims, permits, roleClaims, visibleAreas } from '@/core/auth/claims';
import { scopesOfAccess } from '@/core/auth/scopes';
import { ROLES, canAssign } from '@/core/auth/roles';
import { parseRoleMap, ssoSettingsSchema } from '@/core/auth/sso';
import { PROJECT_SECTIONS } from '@/features/shell/nav';

describe('role claims', () => {
  it('gives every role a level for every area', () => {
    for (const claims of Object.values(DEFAULT_CLAIMS)) expect(Object.keys(claims).sort()).toEqual([...AREAS].sort());
  });

  it('lets an editor work on dashboards and help centers but not see resources', () => {
    const editor = { role: 'EDITOR' as const, claims: claimsOf('EDITOR', {}, null) };
    expect(permits(editor, 'dashboards', 'configure')).toBe(true);
    expect(permits(editor, 'help', 'configure')).toBe(true);
    expect(permits(editor, 'resources', 'view')).toBe(false);
    expect(permits(editor, 'settings', 'view')).toBe(false);
    expect(visibleAreas(editor)).not.toContain('resources');
  });

  it('lets support write help content, respond to incidents and answer bot conversations', () => {
    const support = { role: 'SUPPORT' as const, claims: claimsOf('SUPPORT', {}, null) };
    expect(permits(support, 'help', 'operate')).toBe(true);
    expect(permits(support, 'help', 'configure')).toBe(false);
    expect(permits(support, 'incidents', 'operate')).toBe(true);
    expect(permits(support, 'bots', 'operate')).toBe(true);
    expect(permits(support, 'bots', 'configure')).toBe(false);
    expect(permits(support, 'costs', 'view')).toBe(false);
  });

  it('applies role templates and then personal exceptions, never to owner or admin', () => {
    const templates = { EDITOR: { resources: 'view' as const } };
    expect(roleClaims('EDITOR', templates).resources).toBe('view');
    expect(claimsOf('EDITOR', templates, { resources: 'none', costs: 'view' })).toMatchObject({ resources: 'none', costs: 'view', help: 'configure' });
    expect(claimsOf('ADMIN', templates, { resources: 'none' }).resources).toBe('configure');
    expect(roleClaims('OWNER', { OWNER: { resources: 'none' } } as never).resources).toBe('configure');
  });

  it('stores only what differs from the role', () => {
    const wanted = { ...DEFAULT_CLAIMS.VIEWER, help: 'operate' as const, costs: 'none' as const };
    expect(overridesAgainst('VIEWER', {}, wanted)).toEqual({ help: 'operate', costs: 'none' });
    expect(overridesAgainst('VIEWER', {}, DEFAULT_CLAIMS.VIEWER)).toEqual({});
  });

  it('drops unknown areas and levels when reading stored claims', () => {
    expect(parseClaims({ help: 'operate', nope: 'view', costs: 'admin' })).toEqual({ help: 'operate' });
    expect(parseClaims(null)).toEqual({});
    expect(parseClaims(['help'])).toEqual({});
  });

  it('maps every navigation segment to a project area', () => {
    for (const section of PROJECT_SECTIONS) for (const item of section.items) expect(PROJECT_AREAS).toContain(areaOfSegment(item.segment));
  });

  it('keeps new roles assignable by admins only below themselves', () => {
    expect(canAssign('ADMIN', 'EDITOR')).toBe(true);
    expect(canAssign('ADMIN', 'SUPPORT')).toBe(true);
    expect(canAssign('DEVELOPER', 'EDITOR')).toBe(false);
    expect(canAssign('EDITOR', 'VIEWER')).toBe(false);
  });

  it('limits what the assistant reads to the areas a person can see', () => {
    const editor = scopesOfAccess({ role: 'EDITOR', claims: claimsOf('EDITOR', {}, null) });
    expect(editor.has('dashboards')).toBe(true);
    expect(editor.has('help')).toBe(true);
    expect(editor.has('resources')).toBe(false);
    expect(editor.has('logs')).toBe(false);
    const viewer = scopesOfAccess({ role: 'VIEWER', claims: claimsOf('VIEWER', {}, null) });
    expect(viewer.has('resources')).toBe(true);
    expect(viewer.has('logs')).toBe(false);
  });
});

describe('access advice', () => {
  const roles = Object.fromEntries(Object.entries(DEFAULT_CLAIMS).map(([role]) => [role, roleClaims(role as never, {})])) as typeof DEFAULT_CLAIMS;

  it('keeps only real changes, known projects and assignable roles', () => {
    const advice = cleanAdvice(
      {
        summary: ' Support lead. ',
        role: 'SUPPORT',
        claims: [
          { area: 'help', level: 'configure', reason: 'Owns the help center' },
          { area: 'incidents', level: 'operate', reason: 'Already the default' },
          { area: 'help', level: 'view', reason: 'Duplicate' },
        ],
        projects: [
          { slug: 'shop', role: 'SUPPORT', reason: 'Works on the shop' },
          { slug: 'ghost', role: 'ADMIN', reason: 'Unknown' },
        ],
      },
      { roles, assignable: ['SUPPORT', 'EDITOR'], projectSlugs: new Set(['shop']) },
    );
    expect(advice).toMatchObject({ summary: 'Support lead.', role: 'SUPPORT', changes: [{ area: 'help', level: 'configure' }], projects: [{ slug: 'shop', role: 'SUPPORT' }] });
    expect(advice?.claims.help).toBe('configure');
    expect(advice?.claims.resources).toBe('none');
    expect(cleanAdvice({ summary: '', role: 'ADMIN', claims: [], projects: [] }, { roles, assignable: ['SUPPORT'], projectSlugs: new Set() })).toBeNull();
  });

  it('describes areas, roles and projects to Claude', () => {
    const text = adviceContext({ subject: null, roles, projects: [{ slug: 'shop', name: 'Shop', restricted: true, memberRole: null }], assignable: ['EDITOR'] });
    expect(text).toContain('help:');
    expect(text).toContain('- EDITOR: resources=none');
    expect(text).toContain('shop (Shop) [restricted');
    expect(text).not.toContain('- VIEWER:');
  });

  it('ships Developer instead of Operator and still reads old SSO role maps', () => {
    expect(ROLES).toEqual(['OWNER', 'ADMIN', 'DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER']);
    expect(DEFAULT_CLAIMS.DEVELOPER).toMatchObject({ resources: 'configure', flows: 'configure', tests: 'configure', delivery: 'operate', dashboards: 'operate', incidents: 'operate', help: 'view', costs: 'view', security: 'view', settings: 'view', bots: 'none' });
    expect(parseRoleMap('sre=OPERATOR\ndevs=developer')).toEqual([
      { value: 'sre', role: 'DEVELOPER' },
      { value: 'devs', role: 'DEVELOPER' },
    ]);
    expect(ssoSettingsSchema.parse({ defaultRole: 'OPERATOR', roleMap: [{ value: 'ops', role: 'OPERATOR' }] })).toMatchObject({ defaultRole: 'DEVELOPER', roleMap: [{ value: 'ops', role: 'DEVELOPER' }] });
  });
});
