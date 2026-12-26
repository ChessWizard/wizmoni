import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { getResource } from '@/services/resources/repo';
import { BackupsScreen } from '@/features/backups/components/backups-screen';
import { backupsData } from '@/features/backups/load';
import { loadProjectArea } from '@/features/projects/load';

export default async function ResourceBackupsPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ policy?: string }> }) {
  const [{ slug, id }, query] = await Promise.all([params, searchParams]);
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'backups'), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const data = await backupsData(project.id, { policyId: query.policy, resourceId: resource.id });
  return <BackupsScreen key={data.runFilter ?? 'all'} project={{ id: project.id, slug: project.slug }} data={data} inside />;
}
