import type { ConsumesConfig } from '@/core/resources/kinds';
import { isCodeHost, workflowFile } from '@/core/delivery/model';
import { allRuleKeys } from '@/core/rules/catalog';
import { readIndicator } from '@/core/slo/model';
import { prisma } from '@/services/db/client';
import { latestKeys } from '@/services/metrics/store';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import type { FlowEditorOptions } from './components/flow-editor';

/** What the flow editor offers in its pickers: resources and their metric keys, the services it can scale and the relations it can scale on. */
export async function flowEditorOptions(projectId: string): Promise<FlowEditorOptions> {
  const [resources, relations, policies, repositories, links, slos] = await Promise.all([
    listResources(projectId),
    listRelations(projectId),
    prisma.backupPolicy.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.codeRepository.findMany({ where: { projectId }, select: { id: true, owner: true, name: true, provider: true }, orderBy: [{ owner: 'asc' }, { name: 'asc' }] }),
    prisma.repoLink.findMany({ where: { projectId }, select: { id: true, workflow: true, resource: { select: { name: true } }, repository: { select: { owner: true, name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, name: true, indicator: true }, orderBy: { name: 'asc' } }),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));
  return {
    resources: await Promise.all(
      resources.map(async (resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, keys: await latestKeys(resource.id) })),
    ),
    workers: resources
      .filter((resource) => resource.kind === 'worker' || resource.kind === 'api')
      .map((resource) => ({
        id: resource.id,
        name: resource.name,
        kind: resource.kind as 'worker' | 'api',
        relations: relations
          .filter((relation) => relation.fromId === resource.id && relation.kind === 'consumes')
          .map((relation) => {
            const config = relation.config as ConsumesConfig;
            return { id: relation.id, label: `${nameOf.get(relation.toId) ?? '?'} · ${config.stream}/${config.consumer || config.subject}` };
          }),
      })),
    policies,
    ruleKeys: allRuleKeys(),
    repositories: repositories.map((repository) => ({ id: repository.id, fullName: `${repository.owner}/${repository.name}`, provider: isCodeHost(repository.provider) ? repository.provider : 'github' })),
    slos: slos.map((slo) => {
      const indicator = readIndicator(slo.indicator);
      return indicator?.kind === 'threshold'
        ? { id: slo.id, name: slo.name, threshold: { sourceId: indicator.sourceId, key: indicator.key, op: indicator.op, value: indicator.value } }
        : { id: slo.id, name: slo.name, threshold: null };
    }),
    links: links.map((link) => ({ id: link.id, label: `${link.resource.name} · ${link.repository.owner}/${link.repository.name}${link.workflow ? ` · ${workflowFile(link.workflow)}` : ''}` })),
  };
}
