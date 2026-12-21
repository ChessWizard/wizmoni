import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { traceDetail } from '@/services/traces/read';
import { Icon } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { TraceDetailView } from '@/features/traces/components/trace-detail';
import { loadProjectArea } from '@/features/projects/load';

export default async function TracePage({ params }: { params: Promise<{ slug: string; traceId: string }> }) {
  const { slug, traceId } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), serverTranslator()]);
  const detail = await traceDetail(project.id, traceId.toLowerCase());
  if (!detail) notFound();
  const resources = await prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } });
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.traces')}
        title={t('traces.traceTitle')}
        lede={<span className="mono small">{detail.traceId}</span>}
        actions={
          <Link className="btn btn-ghost" href={`/p/${project.slug}/traces`}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
            {t('traces.back')}
          </Link>
        }
      />
      <TraceDetailView slug={project.slug} detail={detail} resourceNames={Object.fromEntries(resources.map((resource) => [resource.id, resource.name]))} />
    </div>
  );
}
