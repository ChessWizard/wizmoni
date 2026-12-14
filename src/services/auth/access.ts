import type { ProjectRole } from '@/core/auth/access';
import { effectiveRole, isProjectRole } from '@/core/auth/access';
import type { Role } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';

export interface AccessUser {
  id: string;
  role: Role;
}

export async function projectRoleOf(user: AccessUser, projectId: string): Promise<Role | null> {
  if (user.role === 'OWNER') return 'OWNER';
  const [project, member] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: user.id } }, select: { role: true } }),
  ]);
  if (!project) return null;
  return effectiveRole(user.role, member && isProjectRole(member.role) ? member.role : null, project.restricted);
}

export async function projectRoles(user: AccessUser): Promise<Map<string, Role>> {
  const [projects, members] = await Promise.all([
    prisma.project.findMany({ select: { id: true, restricted: true } }),
    user.role === 'OWNER' ? Promise.resolve([]) : prisma.projectMember.findMany({ where: { userId: user.id }, select: { projectId: true, role: true } }),
  ]);
  const own = new Map(members.map((row) => [row.projectId, isProjectRole(row.role) ? row.role : null]));
  const out = new Map<string, Role>();
  for (const project of projects) {
    const role = effectiveRole(user.role, own.get(project.id) ?? null, project.restricted);
    if (role) out.set(project.id, role);
  }
  return out;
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
  projectRole: ProjectRole | null;
  effective: Role | null;
  since: number | null;
  by: string | null;
}

export async function projectMembers(projectId: string): Promise<{ restricted: boolean; members: MemberRow[] }> {
  const [project, users, members] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true } }),
    prisma.user.findMany({ orderBy: [{ name: 'asc' }, { email: 'asc' }], select: { id: true, name: true, email: true, role: true, disabled: true } }),
    prisma.projectMember.findMany({ where: { projectId } }),
  ]);
  const restricted = project?.restricted ?? false;
  const byUser = new Map(members.map((row) => [row.userId, row]));
  return {
    restricted,
    members: users.map((user) => {
      const row = byUser.get(user.id);
      const projectRole = row && isProjectRole(row.role) ? row.role : null;
      return {
        userId: user.id,
        name: user.name,
        email: user.email,
        globalRole: user.role,
        disabled: user.disabled,
        projectRole,
        effective: effectiveRole(user.role, projectRole, restricted),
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

export async function setProjectRestricted(projectId: string, restricted: boolean): Promise<void> {
  await prisma.project.update({ where: { id: projectId }, data: { restricted } });
}
