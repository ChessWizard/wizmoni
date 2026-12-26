import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { traceDetail } from '@/services/traces/read';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { TraceDetailView } from '@/features/traces/components/trace-detail';
import { loadProjectFeature } from '@/features/projects/load';

export default async function TracePage({ params }: { params: Promise<{ slug: string; traceId: string }> }) {
  const { slug, traceId } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.traces'), serverTranslator()]);
  const detail = await traceDetail(project.id, traceId.toLowerCase());
  if (!detail) notFound();
  const resources = await prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } });
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.traces'), href: `/p/${project.slug}/traces` }]} />}
        title={t('traces.traceTitle')}
        lede={<span className="mono small">{detail.traceId}</span>}
      />
      <TraceDetailView slug={project.slug} detail={detail} resourceNames={Object.fromEntries(resources.map((resource) => [resource.id, resource.name]))} />
    </div>
  );
}
