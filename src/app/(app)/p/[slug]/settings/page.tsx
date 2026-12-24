import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { prisma } from '@/services/db/client';
import { loadProjectArea } from '@/features/projects/load';
import { ProjectSettingsScreen } from '@/features/settings/components/project-settings-screen';
import type { ProjectTab } from '@/features/settings/project-tabs';
import { PROJECT_TABS } from '@/features/settings/project-tabs';
import { incidentSettings } from '@/services/incidents/settings';
import type { ClaudeProcess } from '@/core/claude/processes';
import { CLAUDE_PROCESSES, baseScope, processEngine } from '@/core/claude/processes';
import { modelOptions } from '@/services/claude/models';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { ingestTokenRows } from '@/services/ingest/tokens';
import { publicUrl } from '@/services/paths';
import { statusBoard } from '@/services/status/incidents';
import { statusSettings, statusSources } from '@/services/status/page';
import { traceServices } from '@/services/traces/read';
import { traceSettings } from '@/services/traces/settings';

export default async function ProjectSettingsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const requested = (await searchParams).tab;
  const tab: ProjectTab = (PROJECT_TABS as readonly string[]).includes(requested ?? '') ? (requested as ProjectTab) : 'general';
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'settings')]);
  const [credentials, resourceUse, targetUse, resources, flows, policies, installation] = await Promise.all([
    listCredentials(project.id),
    prisma.resource.groupBy({ by: ['credentialId'], where: { projectId: project.id, credentialId: { not: null } }, _count: true }),
    prisma.backupTarget.groupBy({ by: ['credentialId'], where: { projectId: project.id, credentialId: { not: null } }, _count: true }),
    prisma.resource.count({ where: { projectId: project.id } }),
    prisma.flow.count({ where: { projectId: project.id } }),
    prisma.backupPolicy.count({ where: { projectId: project.id } }),
    prisma.installation.findUnique({ where: { projectId: project.id }, select: { customer: true, _count: { select: { licences: true, upgrades: true } } } }),
  ]);
  const incidents = tab === 'incidents' ? { settings: await incidentSettings(project.id), apiReady: Boolean((await anthropicKey()).key) } : null;
  const ingest =
    tab === 'ingest'
      ? await Promise.all([
          ingestTokenRows(project.id),
          traceSettings(project.id),
          prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
          traceServices(project.id).catch(() => []),
        ]).then(([tokens, settings, list, services]) => ({
          tokens,
          settings,
          resources: list,
          services: services.map((service) => service.service),
          endpoints: { traces: publicUrl('/api/otlp/v1/traces') ?? null, deploys: publicUrl('/api/ingest/deploys') ?? null },
        }))
      : null;
  const status =
    tab === 'status'
      ? await Promise.all([statusSettings(project), statusSources(project.id), statusBoard(project.id)]).then(([settings, sources, board]) => ({
          settings,
          sources,
          board,
          canOperate: permits(project.access, 'settings', 'operate'),
        }))
      : null;
  const claude =
    tab === 'claude'
      ? await Promise.all([projectClaude(project.id), assistantSettings(), modelOptions()]).then(([saved, settings, models]) => ({
          saved: saved.processes,
          defaults: Object.fromEntries(CLAUDE_PROCESSES.map((process) => [process, { ...baseScope(settings, process), engine: processEngine(settings, process) }])) as Record<ClaudeProcess, { model: string; effort: (typeof settings.analysis)['effort']; engine: ReturnType<typeof processEngine> }>,
          models: models.models,
        }))
      : null;
  const usedBy = new Map<string, number>();
  for (const row of [...resourceUse, ...targetUse]) {
    if (row.credentialId) usedBy.set(row.credentialId, (usedBy.get(row.credentialId) ?? 0) + row._count);
  }
  return (
    <ProjectSettingsScreen
      project={{ id: project.id, slug: project.slug, name: project.name, description: project.description, environment: project.environment }}
      credentials={credentials.map((credential) => ({ ...credential, createdAt: credential.createdAt.getTime(), usedBy: usedBy.get(credential.id) ?? 0 }))}
      counts={{ resources, flows, policies }}
      installation={installation ? { customer: installation.customer, licences: installation._count.licences, upgrades: installation._count.upgrades } : null}
      canConfigure={permits(project.access, 'settings', 'configure')}
      tab={tab}
      incidents={incidents}
      ingest={ingest}
      status={status}
      claude={claude}
    />
  );
}
