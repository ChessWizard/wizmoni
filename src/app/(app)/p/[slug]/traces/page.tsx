import { allows, permits } from '@/core/auth/claims';
import Link from 'next/link';
import { traceSearchSchema } from '@/core/traces/model';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { publicUrl } from '@/services/paths';
import { searchTraces, traceServices } from '@/services/traces/read';
import { traceSettings } from '@/services/traces/settings';
import { Icon } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { TracesView } from '@/features/traces/components/traces-view';
import { loadProjectFeature } from '@/features/projects/load';

type Query = { service?: string; op?: string; minMs?: string; errors?: string; attr?: string; trace?: string; window?: string };

function numberOr(value: string | undefined, fallback: number | null): number | null {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default async function TracesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Query> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.traces'), serverTranslator()]);
  const parsed = traceSearchSchema.safeParse({
    service: query.service ?? '',
    operation: query.op ?? '',
    minMs: numberOr(query.minMs, null),
    errorsOnly: query.errors === '1',
    attribute: query.attr ?? '',
    traceId: query.trace ?? '',
    windowMin: numberOr(query.window, 60) ?? 60,
  });
  const search = parsed.success ? parsed.data : traceSearchSchema.parse({});
  const [services, hits, settings, resources] = await Promise.all([
    traceServices(project.id),
    searchTraces(project.id, search),
    traceSettings(project.id),
    prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
  ]);
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.observe')}
        title={t('traces.title')}
        lede={t('traces.lede')}
        actions={
          allows(project.access, 'settings.ingest') && permits(project.access, 'settings', 'view') ? (
            <Link className="btn btn-ghost" href={`/p/${project.slug}/settings?tab=ingest`}>
              <Icon name="settings" size={14} />
              {t('traces.settings')}
            </Link>
          ) : null
        }
      />
      <TracesView
        slug={project.slug}
        services={services}
        hits={hits}
        search={search}
        resources={Object.fromEntries(resources.map((resource) => [resource.id, resource.name]))}
        endpoint={publicUrl('/api/otlp/v1/traces') ?? null}
        enabled={settings.enabled}
      />
    </div>
  );
}
