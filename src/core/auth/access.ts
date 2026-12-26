import type { Role } from './roles';
import { can } from './roles';

export const PROJECT_ROLES = ['NONE', 'VIEWER', 'EDITOR', 'SUPPORT', 'DEVELOPER', 'ADMIN'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

const RANK: Record<ProjectRole | 'OWNER', number> = { NONE: -1, VIEWER: 0, EDITOR: 0, SUPPORT: 0, DEVELOPER: 1, ADMIN: 2, OWNER: 3 };

export function isProjectRole(value: unknown): value is ProjectRole {
  return typeof value === 'string' && (PROJECT_ROLES as readonly string[]).includes(value);
}

export function effectiveRole(global: Role, member: ProjectRole | null, restricted: boolean, allProjects: boolean): Role | null {
  if (global === 'OWNER') return 'OWNER';
  if (member === 'NONE') return null;
  if (member) return member;
  return restricted || !allProjects ? null : global;
}

export function canGrant(actor: Role | null, target: ProjectRole): boolean {
  if (!actor || !can(actor, 'configure')) return false;
  return actor === 'OWNER' || RANK[target] < RANK[actor];
}

export function canChangeMember(actor: Role | null, actorId: string, member: { userId: string; globalRole: Role; effective: Role | null }): boolean {
  if (!actor || actorId === member.userId || member.globalRole === 'OWNER') return false;
  if (!can(actor, 'configure')) return false;
  if (actor === 'OWNER') return true;
  return RANK[member.globalRole] < RANK[actor] && RANK[member.effective ?? 'NONE'] < RANK[actor];
}
