import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { prisma } from '@/services/db/client';
import { loadProject } from '@/features/projects/load';
import { ProjectSettingsScreen } from '@/features/settings/components/project-settings-screen';
import type { ProjectTab } from '@/features/settings/project-tabs';
import { PROJECT_TABS } from '@/features/settings/project-tabs';

export default async function ProjectSettingsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const requested = (await searchParams).tab;
  const tab: ProjectTab = (PROJECT_TABS as readonly string[]).includes(requested ?? '') ? (requested as ProjectTab) : 'general';
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const [credentials, resourceUse, targetUse, resources, flows, policies] = await Promise.all([
    listCredentials(project.id),
    prisma.resource.groupBy({ by: ['credentialId'], where: { projectId: project.id, credentialId: { not: null } }, _count: true }),
    prisma.backupTarget.groupBy({ by: ['credentialId'], where: { projectId: project.id, credentialId: { not: null } }, _count: true }),
    prisma.resource.count({ where: { projectId: project.id } }),
    prisma.flow.count({ where: { projectId: project.id } }),
    prisma.backupPolicy.count({ where: { projectId: project.id } }),
  ]);
  const usedBy = new Map<string, number>();
  for (const row of [...resourceUse, ...targetUse]) {
    if (row.credentialId) usedBy.set(row.credentialId, (usedBy.get(row.credentialId) ?? 0) + row._count);
  }
  return (
    <ProjectSettingsScreen
      project={{ id: project.id, slug: project.slug, name: project.name, description: project.description, environment: project.environment }}
      credentials={credentials.map((credential) => ({ ...credential, createdAt: credential.createdAt.getTime(), usedBy: usedBy.get(credential.id) ?? 0 }))}
      counts={{ resources, flows, policies }}
      canConfigure={can(user.role, 'configure')}
      tab={tab}
    />
  );
}
