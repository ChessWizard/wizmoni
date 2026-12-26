import { Prisma } from '@prisma/client';
import type { ProjectRole } from '@/core/auth/access';
import { effectiveRole, isProjectRole } from '@/core/auth/access';
import type { ClaimOverrides } from '@/core/auth/claims';
import { parseClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';

export interface AccessUser {
  id: string;
  role: Role;
}

export interface ProjectStanding {
  role: Role;
  own: ClaimOverrides;
  limits: ClaimOverrides;
}

export async function projectStanding(user: AccessUser, projectId: string): Promise<ProjectStanding | null> {
  if (user.role === 'OWNER') return { role: 'OWNER', own: {}, limits: {} };
  const [project, member, person] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true, claims: true } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: user.id } }, select: { role: true, claims: true } }),
    prisma.user.findUnique({ where: { id: user.id }, select: { allProjects: true } }),
  ]);
  if (!project || !person) return null;
  const role = effectiveRole(user.role, member && isProjectRole(member.role) ? member.role : null, project.restricted, person.allProjects);
  return role ? { role, own: parseClaims(member?.claims), limits: parseClaims(project.claims) } : null;
}

export async function projectStandings(user: AccessUser): Promise<Map<string, ProjectStanding>> {
  const owner = user.role === 'OWNER';
  const [projects, members, person] = await Promise.all([
    prisma.project.findMany({ select: { id: true, restricted: true, claims: true } }),
    owner ? Promise.resolve([]) : prisma.projectMember.findMany({ where: { userId: user.id }, select: { projectId: true, role: true, claims: true } }),
    owner ? Promise.resolve(null) : prisma.user.findUnique({ where: { id: user.id }, select: { allProjects: true } }),
  ]);
  const own = new Map(members.map((row) => [row.projectId, row]));
  const out = new Map<string, ProjectStanding>();
  for (const project of projects) {
    const member = own.get(project.id);
    const role = effectiveRole(user.role, member && isProjectRole(member.role) ? member.role : null, project.restricted, person?.allProjects ?? false);
    if (role) out.set(project.id, { role, own: parseClaims(member?.claims), limits: owner ? {} : parseClaims(project.claims) });
  }
  return out;
}

export async function projectRoleOf(user: AccessUser, projectId: string): Promise<Role | null> {
  return (await projectStanding(user, projectId))?.role ?? null;
}

export async function projectRoles(user: AccessUser): Promise<Map<string, Role>> {
  return new Map([...(await projectStandings(user))].map(([projectId, standing]) => [projectId, standing.role]));
}

export async function visibleProjectIds(user: AccessUser): Promise<string[]> {
  return [...(await projectRoles(user)).keys()];
}

export interface MemberRow {
  userId: string;
  name: string;
  email: string;
  globalRole: Role;
  disabled: boolean;
  allProjects: boolean;
  projectRole: ProjectRole | null;
  effective: Role | null;
  claims: ClaimOverrides;
  own: ClaimOverrides;
  since: number | null;
  by: string | null;
}

export async function projectMembers(projectId: string): Promise<{ restricted: boolean; limits: ClaimOverrides; members: MemberRow[] }> {
  const [project, users, members] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true, claims: true } }),
    prisma.user.findMany({ orderBy: [{ name: 'asc' }, { email: 'asc' }], select: { id: true, name: true, email: true, role: true, claims: true, disabled: true, allProjects: true } }),
    prisma.projectMember.findMany({ where: { projectId } }),
  ]);
  const restricted = project?.restricted ?? false;
  const byUser = new Map(members.map((row) => [row.userId, row]));
  return {
    restricted,
    limits: parseClaims(project?.claims),
    members: users.map((user) => {
      const row = byUser.get(user.id);
      const projectRole = row && isProjectRole(row.role) ? row.role : null;
      return {
        userId: user.id,
        name: user.name,
        email: user.email,
        globalRole: user.role,
        disabled: user.disabled,
        allProjects: user.allProjects,
        projectRole,
        effective: effectiveRole(user.role, projectRole, restricted, user.allProjects),
        claims: parseClaims(user.claims),
        own: parseClaims(row?.claims),
        since: row?.createdAt.getTime() ?? null,
        by: row?.createdBy ?? null,
      };
    }),
  };
}

export async function setProjectRole(projectId: string, userId: string, role: ProjectRole | null, by: string): Promise<void> {
  if (role === null) {
    await prisma.projectMember.deleteMany({ where: { projectId, userId } });
    return;
  }
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role, createdBy: by },
    update: { role, createdBy: by, createdAt: new Date() },
  });
}

function stored(overrides: ClaimOverrides): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return Object.keys(overrides).length ? overrides : Prisma.DbNull;
}

export async function saveMemberClaims(projectId: string, userId: string, overrides: ClaimOverrides): Promise<boolean> {
  const saved = await prisma.projectMember.updateMany({ where: { projectId, userId }, data: { claims: stored(overrides) } });
  return saved.count > 0;
}

export async function saveProjectLimits(projectId: string, limits: ClaimOverrides): Promise<void> {
  await prisma.project.update({ where: { id: projectId }, data: { claims: stored(limits) } });
}

export async function setProjectRestricted(projectId: string, restricted: boolean): Promise<void> {
  await prisma.project.update({ where: { id: projectId }, data: { restricted } });
}
