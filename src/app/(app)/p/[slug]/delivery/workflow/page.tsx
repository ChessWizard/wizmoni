import { permits } from '@/core/auth/claims';
import { WORKFLOW_PATH, templatesFor } from '@/core/delivery/workflows';
import { hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import type { WorkflowFileItem } from '@/services/delivery/authoring';
import { repositoryBranches, workflowFiles, workflowSource } from '@/services/delivery/authoring';
import { diagnosisPatch } from '@/services/delivery/diagnosis';
import { DeliveryError } from '@/services/delivery/repos';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import type { MessageKey } from '@/shared/i18n/translate';
import { ButtonLink, Empty, Notice, PageHead, Trail } from '@/shared/ui/primitives';
import type { StudioInitial, StudioResource } from '@/features/delivery/components/workflow-studio';
import { WorkflowStudio } from '@/features/delivery/components/workflow-studio';
import { loadProjectArea } from '@/features/projects/load';

function errorKey(error: unknown): string {
  if (error instanceof DeliveryError) return error.key;
  throw error;
}

export default async function WorkflowPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ repo?: string; path?: string; from?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'delivery'), serverTranslator()]);
  const base = `/p/${project.slug}/delivery`;
  const [repositories, resources] = await Promise.all([
    prisma.codeRepository.findMany({ where: { projectId: project.id, provider: 'github' }, select: { id: true, owner: true, name: true, defaultBranch: true, url: true, links: { select: { resourceId: true } } }, orderBy: [{ owner: 'asc' }, { name: 'asc' }] }),
    prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true, kind: true, config: true }, orderBy: { name: 'asc' } }),
  ]);

  if (!repositories.length) {
    return (
      <div className="page">
        <PageHead eyebrow={<Trail steps={[{ label: t('nav.delivery'), href: `/p/${project.slug}/delivery` }]} />} title={t('delivery.workflow.title')} lede={t('delivery.workflow.lede')} />
        <Empty title={t('delivery.workflow.noRepositories')} body={t('delivery.workflow.noRepositoriesBody')} action={<ButtonLink href={`${base}?tab=repositories`} icon="plus">{t('delivery.workflow.addRepository')}</ButtonLink>} />
      </div>
    );
  }

  let error: string | null = null;
  const patch = query.from ? await diagnosisPatch(project.id, query.from) : null;
  if (query.from && !patch) error = 'delivery.workflow.error.patch';
  const repositoryId = patch?.repositoryId ?? (query.repo && repositories.some((item) => item.id === query.repo) ? query.repo : repositories[0].id);
  const repository = repositories.find((item) => item.id === repositoryId) ?? repositories[0];
  const path = patch?.path ?? (query.path && WORKFLOW_PATH.test(query.path) ? query.path : null);

  let files: WorkflowFileItem[] = [];
  let filesError: string | null = null;
  let branches: string[] = [];
  let current: { text: string; sha: string } | null = null;
  try {
    const [listed, names] = await Promise.all([workflowFiles(project.id, repository.id), repositoryBranches(project.id, repository.id).catch(() => [] as string[])]);
    files = listed.items;
    branches = names;
    if (path) current = await workflowSource(project.id, repository.id, path);
  } catch (caught) {
    filesError = errorKey(caught);
  }
  if (path && !patch && !current && !filesError) error = 'delivery.workflow.error.missing';

  const initial: StudioInitial = patch
    ? { source: 'patch', path: patch.path, content: patch.content, original: current?.text ?? '', note: patch.explanation, runId: patch.runId }
    : path && current
      ? { source: 'file', path, content: current.text, original: current.text, note: null, runId: null }
      : { source: 'new', path: '', content: '', original: null, note: null, runId: null };

  const linked = new Set(repository.links.map((link) => link.resourceId));
  const studioResources: StudioResource[] = resources.map((resource) => {
    const host = hostOf(resource.kind as ResourceKind, resource.config);
    return { id: resource.id, name: resource.name, kind: resource.kind, host, templates: templatesFor(host), linkedHere: linked.has(resource.id) };
  });

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.delivery'), href: `/p/${project.slug}/delivery` }, { label: `${repository.owner}/${repository.name}` }]} />}
        title={initial.source === 'new' ? t('delivery.workflow.title') : initial.path}
        lede={t('delivery.workflow.lede')}
        actions={<ButtonLink href={`${base}?tab=pipelines`} icon="activity">{t('delivery.workflow.backToPipelines')}</ButtonLink>}
      />
      {error ? <Notice tone="warn">{t(error as MessageKey)}</Notice> : null}
      <WorkflowStudio
        key={`${repository.id}:${initial.source}:${initial.path}:${query.from ?? ''}`}
        project={{ id: project.id, slug: project.slug }}
        repositories={repositories.map((item) => ({ id: item.id, fullName: `${item.owner}/${item.name}`, defaultBranch: item.defaultBranch, url: item.url }))}
        repository={{ id: repository.id, fullName: `${repository.owner}/${repository.name}`, defaultBranch: repository.defaultBranch, url: repository.url }}
        files={files}
        filesError={filesError}
        branches={branches}
        resources={studioResources}
        initial={initial}
        canOperate={permits(project.access, 'delivery', 'operate')}
        canConfigure={permits(project.access, 'delivery', 'configure')}
      />
    </div>
  );
}
