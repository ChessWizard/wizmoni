import type { ConsumesConfig } from '@/core/resources/kinds';
import { canResize, canScale, runsOnPlatform } from '@/core/resources/kinds';
import { isCodeHost, workflowFile } from '@/core/delivery/model';
import { allRuleKeys } from '@/core/rules/catalog';
import { readIndicator } from '@/core/slo/model';
import { prisma } from '@/services/db/client';
import { latestKeys } from '@/services/metrics/store';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import type { PlaceName } from '@/core/security/block-places';
import { placeTitle } from '@/core/security/block-places';
import { watchedList } from '@/services/security/attacks';
import { blockPlaces } from '@/services/security/block-places';
import { securitySettings } from '@/services/security/scan';
import { scanProfiles } from '@/services/security/scans';
import { isProtective } from '@/core/flows/templates';
import { actionSchema, triggerSchema } from '@/core/flows/types';
import type { ProtectionFlow } from '@/features/security/components/automation-part';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import type { FlowEditorOptions } from './components/flow-editor';

function titleIn(locale: Locale, place: PlaceName): string {
  return placeTitle(place, (key) => translateDynamic(locale, key, undefined, key));
}

export async function flowNames(projectId: string, locale: Locale): Promise<Record<string, string>> {
  const [places, resources, policies, repositories, links, slos, scans] = await Promise.all([
    blockPlaces(projectId),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.backupPolicy.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.codeRepository.findMany({ where: { projectId }, select: { id: true, owner: true, name: true } }),
    prisma.repoLink.findMany({ where: { projectId }, select: { id: true, resource: { select: { name: true } } } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.securityScanProfile.findMany({ where: { projectId }, select: { id: true, name: true } }),
  ]);
  return Object.fromEntries([
    ...places.map((item) => [item.id, titleIn(locale, item)]),
    ...resources.map((item) => [item.id, item.name]),
    ...policies.map((item) => [item.id, item.name]),
    ...repositories.map((item) => [item.id, `${item.owner}/${item.name}`]),
    ...links.map((item) => [item.id, item.resource.name]),
    ...slos.map((item) => [item.id, item.name]),
    ...scans.map((item) => [item.id, translateDynamic(locale, item.name, undefined, item.name)]),
  ]);
}

export async function protectionFlows(projectId: string): Promise<ProtectionFlow[]> {
  const flows = await prisma.flow.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  return flows.flatMap((flow) => {
    const trigger = triggerSchema.safeParse(flow.trigger).data ?? null;
    const action = actionSchema.safeParse(flow.action).data ?? null;
    return isProtective(trigger, action) ? [{ id: flow.id, name: flow.name, enabled: flow.enabled, dryRun: flow.dryRun, trigger, action, lastActedAt: flow.lastActedAt?.getTime() ?? null }] : [];
  });
}

/** What the flow editor offers in its pickers: resources and their metric keys, the services it can scale and the relations it can scale on. */
export async function flowEditorOptions(projectId: string, locale: Locale): Promise<FlowEditorOptions> {
  const places = await blockPlaces(projectId);
  const [resources, relations, policies, repositories, links, slos, scans, watched, security] = await Promise.all([
    listResources(projectId),
    listRelations(projectId),
    prisma.backupPolicy.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.codeRepository.findMany({ where: { projectId }, select: { id: true, owner: true, name: true, provider: true }, orderBy: [{ owner: 'asc' }, { name: 'asc' }] }),
    prisma.repoLink.findMany({ where: { projectId }, select: { id: true, workflow: true, resource: { select: { name: true } }, repository: { select: { owner: true, name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, name: true, indicator: true }, orderBy: { name: 'asc' } }),
    scanProfiles(projectId),
    watchedList(projectId),
    securitySettings(projectId),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));
  return {
    resources: await Promise.all(
      resources.map(async (resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, keys: await latestKeys(resource.id) })),
    ),
    workers: resources
      .filter((resource) => runsOnPlatform(resource.kind))
      .map((resource) => ({
        id: resource.id,
        name: resource.name,
        kind: resource.kind as 'worker' | 'api' | 'webapp',
        scale: canScale((resource.config as { platform?: string }).platform),
        resize: canResize((resource.config as { platform?: string }).platform),
        relations: relations
          .filter((relation) => relation.fromId === resource.id && relation.kind === 'consumes')
          .map((relation) => {
            const config = relation.config as ConsumesConfig;
            return { id: relation.id, label: `${nameOf.get(relation.toId) ?? '?'} · ${config.stream}/${config.consumer || config.subject}` };
          }),
      })),
    policies,
    scans: scans.map((scan) => ({ id: scan.id, name: translateDynamic(locale, scan.name, undefined, scan.name) })),
    watched: watched.map((resource) => ({ id: resource.id, name: resource.name })),
    watching: security.watch.enabled,
    blocking: { hours: security.blocking.hours, places: places.map((place) => ({ id: place.id, title: titleIn(locale, place), byDefault: place.byDefault })) },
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
