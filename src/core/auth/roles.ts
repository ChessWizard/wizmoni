export const ROLES = ['OWNER', 'ADMIN', 'DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

/**
 * - view: read every screen.
 * - operate: act on what exists — acknowledge a finding, run a backup or a flow, scale,
 *   ask the assistant.
 * - configure: change what exists — projects, resources, relations, rules, flows,
 *   backups, channels, credentials, settings.
 * - admin: people and their roles.
 */
export type Permission = 'view' | 'operate' | 'configure' | 'admin';

const RANK: Record<Role, number> = { VIEWER: 0, EDITOR: 0, SUPPORT: 0, DEVELOPER: 1, ADMIN: 2, OWNER: 3 };
const NEEDS: Record<Permission, number> = { view: 0, operate: 1, configure: 2, admin: 2 };

export function can(role: Role, permission: Permission): boolean {
  return RANK[role] >= NEEDS[permission];
}

/** Who may give whom which role: only below your own, and the owner stays the owner. */
export function canAssign(actor: Role, target: Role): boolean {
  if (target === 'OWNER') return false;
  if (actor === 'OWNER') return true;
  return can(actor, 'admin') && RANK[actor] > RANK[target];
}

export function canManagePerson(actor: { id: string; role: Role }, target: { id: string; role: Role }): boolean {
  return actor.id !== target.id && canAssign(actor.role, target.role);
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export const PASSWORD_MIN = 10;

export function passwordProblem(password: string): 'short' | null {
  return password.length < PASSWORD_MIN ? 'short' : null;
}
