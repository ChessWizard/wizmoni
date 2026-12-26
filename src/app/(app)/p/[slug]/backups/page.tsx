import { requireUser } from '@/services/auth/guard';
import { BackupsScreen } from '@/features/backups/components/backups-screen';
import { backupsData } from '@/features/backups/load';
import { loadProjectArea } from '@/features/projects/load';

export default async function BackupsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ policy?: string; resource?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'backups')]);
  const data = await backupsData(project.id, { policyId: query.policy, resourceId: query.resource });
  return <BackupsScreen key={`${data.resourceFilter?.id ?? 'all'}:${data.runFilter ?? 'all'}`} project={{ id: project.id, slug: project.slug }} data={data} />;
}
