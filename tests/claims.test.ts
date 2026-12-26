import { describe, expect, it } from 'vitest';
import { adviceContext, cleanAdvice } from '@/core/auth/advisor';
import { AREAS, AREA_GROUPS, DEFAULT_CLAIMS, PROJECT_AREAS, areaOfSegment, areasAbove, claimChanges, claimsOf, overridesAgainst, parseClaims, permits, roleClaims, visibleAreas } from '@/core/auth/claims';
import { isFeature } from '@/core/auth/features';
import { scopesOfAccess } from '@/core/auth/scopes';
import { ROLES, canAssign, canManagePerson } from '@/core/auth/roles';
import { parseRoleMap, ssoNeedsOwner, ssoSettingsSchema } from '@/core/auth/sso';
import { FULL_ACCESS, assistantOf, grantsAbove } from '@/core/claude/access';
import { PROJECT_SECTIONS } from '@/features/shell/nav';

describe('role claims', () => {
  it('gives every role a level for every area', () => {
    for (const claims of Object.values(DEFAULT_CLAIMS)) expect(Object.keys(claims).filter((key) => !isFeature(key)).sort()).toEqual([...AREAS].sort());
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

  it('applies role templates and then personal exceptions, never to an owner', () => {
    const templates = { EDITOR: { resources: 'view' as const } };
    expect(roleClaims('EDITOR', templates).resources).toBe('view');
    expect(claimsOf('EDITOR', templates, { resources: 'none', costs: 'view' })).toMatchObject({ resources: 'none', costs: 'view', help: 'configure' });
    expect(claimsOf('ADMIN', templates, { resources: 'none' }).resources).toBe('none');
    expect(claimsOf('OWNER', templates, { resources: 'none' }).resources).toBe('configure');
    expect(roleClaims('ADMIN', { ADMIN: { resources: 'none' } } as never).resources).toBe('configure');
    expect(roleClaims('OWNER', { OWNER: { resources: 'none' } } as never).resources).toBe('configure');
  });

  it('never lets a raise lower or a reduction raise the role someone has in one project', () => {
    expect(claimsOf('ADMIN', {}, { costs: 'operate' }, 'VIEWER').costs).toBe('configure');
    expect(claimsOf('EDITOR', {}, { resources: 'operate' }, 'VIEWER').resources).toBe('operate');
    expect(claimsOf('ADMIN', {}, { costs: 'none' }, 'VIEWER').costs).toBe('none');
    expect(claimsOf('EDITOR', {}, { resources: 'view' }, 'DEVELOPER').resources).toBe('none');
    expect(claimsOf('VIEWER', {}, { costs: 'configure' }, 'VIEWER').costs).toBe('configure');
  });

  it('refuses to hand out more than the person giving it holds, except what a role already includes', () => {
    const narrowed = claimsOf('ADMIN', {}, { costs: 'view', secrets: 'none' });
    const base = DEFAULT_CLAIMS.DEVELOPER;
    expect(areasAbove(narrowed, { ...base, costs: 'configure' }, [base, base])).toEqual(['costs']);
    expect(areasAbove(narrowed, base, [base, base])).toEqual([]);
    expect(areasAbove(narrowed, { ...base, costs: 'configure' }, [{ ...base, costs: 'configure' }, base])).toEqual([]);
    expect(areasAbove(DEFAULT_CLAIMS.OWNER, DEFAULT_CLAIMS.ADMIN, [])).toEqual([]);
  });

  it('describes what changed between two sets of permissions', () => {
    expect(claimChanges(DEFAULT_CLAIMS.VIEWER, { ...DEFAULT_CLAIMS.VIEWER, help: 'operate', costs: 'none' })).toEqual([
      { area: 'help', from: 'view', to: 'operate', raised: true },
      { area: 'costs', from: 'view', to: 'none', raised: false },
    ]);
  });

  it('puts every area in exactly one group', () => {
    expect(AREA_GROUPS.flatMap((group) => group.areas as readonly string[]).sort()).toEqual([...AREAS].sort());
  });

  it('gives secrets to admins and developers only', () => {
    expect(DEFAULT_CLAIMS.ADMIN).toMatchObject({ environments: 'configure', secrets: 'configure' });
    expect(DEFAULT_CLAIMS.DEVELOPER).toMatchObject({ environments: 'operate', secrets: 'operate' });
    for (const role of ['EDITOR', 'SUPPORT', 'VIEWER'] as const) expect(DEFAULT_CLAIMS[role]).toMatchObject({ environments: 'none', secrets: 'none' });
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

  it('lets an owner manage everyone else and an admin only the roles below', () => {
    for (const role of ['ADMIN', 'DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as const) expect(canAssign('OWNER', role)).toBe(true);
    expect(canAssign('OWNER', 'OWNER')).toBe(false);
    expect(canAssign('ADMIN', 'ADMIN')).toBe(false);
    expect(canManagePerson({ id: 'a', role: 'OWNER' }, { id: 'b', role: 'ADMIN' })).toBe(true);
    expect(canManagePerson({ id: 'a', role: 'OWNER' }, { id: 'a', role: 'OWNER' })).toBe(false);
    expect(canManagePerson({ id: 'a', role: 'ADMIN' }, { id: 'b', role: 'ADMIN' })).toBe(false);
    expect(canManagePerson({ id: 'a', role: 'ADMIN' }, { id: 'b', role: 'DEVELOPER' })).toBe(true);
    expect(canAssign('ADMIN', 'EDITOR')).toBe(true);
    expect(canAssign('ADMIN', 'SUPPORT')).toBe(true);
    expect(canAssign('DEVELOPER', 'EDITOR')).toBe(false);
    expect(canAssign('EDITOR', 'VIEWER')).toBe(false);
  });

  it('lets only an owner trust another identity provider or give Admin through sign-in', () => {
    const current = ssoSettingsSchema.parse({ provider: 'oidc', issuer: 'https://idp.example.com', roleMap: [{ value: 'leads', role: 'ADMIN' }] });
    const input = { provider: 'oidc' as const, issuer: 'https://idp.example.com/', defaultRole: 'VIEWER' as const, roleMap: 'leads=ADMIN' };
    expect(ssoNeedsOwner(current, input)).toBeNull();
    expect(ssoNeedsOwner(current, { ...input, issuer: 'https://mine.example.net' })).toBe('sso.error.ownerProvider');
    expect(ssoNeedsOwner(current, { ...input, provider: 'google', issuer: '' })).toBeNull();
    expect(ssoNeedsOwner(current, { ...input, defaultRole: 'ADMIN' })).toBe('sso.error.ownerAdmin');
    expect(ssoNeedsOwner(current, { ...input, roleMap: 'leads=ADMIN\nops=ADMIN' })).toBe('sso.error.ownerAdmin');
    expect(ssoNeedsOwner(current, { ...input, roleMap: 'ops=DEVELOPER' })).toBeNull();
  });

  it('applies personal assistant exceptions to admins and caps what can be handed out', () => {
    expect(assistantOf('ADMIN', {}, { data: false }).data).toBe(false);
    expect(assistantOf('OWNER', {}, { data: false }).data).toBe(true);
    const narrowed = assistantOf('ADMIN', {}, { data: false });
    const base = assistantOf('SUPPORT', {}, null);
    expect(grantsAbove(narrowed, { ...base, data: true, costs: true }, [base, base])).toEqual(['data']);
    expect(grantsAbove(FULL_ACCESS, { ...base, data: true }, [base])).toEqual([]);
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
        switches: [
          { permission: 'incidents.act.publish', open: false, reason: 'Must not talk to the public' },
          { permission: 'incidents.act', open: true, reason: 'Already open' },
          { permission: 'incidents.fly', open: true, reason: 'Unknown' },
        ],
        allProjects: false,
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
    expect(advice?.switches).toEqual([{ feature: 'incidents.act.publish', open: false, reason: 'Must not talk to the public' }]);
    expect(advice?.claims['incidents.act.publish']).toBe('off');
    expect(cleanAdvice({ summary: '', role: 'ADMIN', claims: [], switches: [], allProjects: false, projects: [] }, { roles, assignable: ['SUPPORT'], projectSlugs: new Set() })).toBeNull();
  });

  it('describes areas, roles and projects to Claude', () => {
    const text = adviceContext({ subject: null, roles, projects: [{ slug: 'shop', name: 'Shop', restricted: true, memberRole: null }], assignable: ['EDITOR'], info: (feature) => `about ${feature}` });
    expect(text).toContain('help:');
    expect(text).toContain('resources.explorer (comes with view): about resources.explorer');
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
