import type { FlowStep } from './model';

export interface NameCatalog {
  links: readonly { id: string; resourceName: string }[];
  scenarios: readonly { id: string; name: string }[];
  resources: readonly { id: string; name: string }[];
}

export function autoName(step: FlowStep, catalog: NameCatalog): string | null {
  if (step.kind === 'deploy') {
    const link = catalog.links.find((item) => item.id === step.linkId);
    return link ? `Deploy ${link.resourceName}` : null;
  }
  if (step.kind === 'test') return catalog.scenarios.find((item) => item.id === step.scenarioId)?.name ?? null;
  if (step.kind === 'gate') {
    const resource = catalog.resources.find((item) => item.id === step.resourceId);
    return resource ? `Verify ${resource.name}` : null;
  }
  return null;
}

export function retarget(step: FlowStep, next: FlowStep, catalog: NameCatalog): FlowStep {
  const before = autoName(step, catalog);
  const after = autoName(next, catalog);
  return after && (!step.name.trim() || step.name === before) ? { ...next, name: after } : next;
}
