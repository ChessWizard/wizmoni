import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { incidentDetail, incidentDirectory, mergeTargets } from '@/services/incidents/read';
import { IncidentDetailScreen } from '@/features/incidents/components/incident-detail';
import { loadProjectArea } from '@/features/projects/load';

export default async function IncidentPage({ params }: { params: Promise<{ slug: string; number: string }> }) {
  const { slug, number } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'incidents')]);
  if (!/^[1-9]\d{0,8}$/.test(number)) notFound();
  const detail = await incidentDetail(project.id, Number(number));
  if (!detail) notFound();
  const [directory, targets] = await Promise.all([incidentDirectory(project.id), detail.status === 'RESOLVED' ? Promise.resolve([]) : mergeTargets(project.id, detail.id)]);
  return <IncidentDetailScreen project={{ id: project.id, slug: project.slug }} detail={detail} directory={directory} mergeTargets={targets} />;
}
