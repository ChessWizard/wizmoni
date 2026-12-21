import { notFound } from 'next/navigation';
import { LOG_LEVEL_FILTERS } from '@/core/logs/query';
import type { LogLevelFilter } from '@/core/logs/query';
import { requireAccess } from '@/services/auth/guard';
import { getResource } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { LogsScreen } from '@/features/logs/components/logs-screen';

export default async function LogsPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, id }, query] = await Promise.all([params, searchParams]);
  const [, project, resource] = await Promise.all([requireAccess('resources', 'operate', { resource: id }), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const text = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');
  const windowMinutes = Number(text(query.window)) || null;
  const level = (LOG_LEVEL_FILTERS as readonly string[]).includes(text(query.level)) ? (text(query.level) as LogLevelFilter) : 'all';
  return (
    <LogsScreen
      resource={{ id: resource.id, name: resource.name }}
      slug={project.slug}
      initial={{ window: windowMinutes, from: text(query.from) || null, to: text(query.to) || null, level, text: text(query.q), source: text(query.source), limit: Number(text(query.limit)) || 200 }}
    />
  );
}
