import type { FlowDefinition, FlowStep } from './model';
import { ancestorsOf, graphIssues } from './model';
import { selectionClosure } from './run';

export interface LinkFact {
  id: string;
  resourceId: string;
  resourceName: string;
  repositoryId: string;
  repository: string;
  workflow: string | null;
  ref: string | null;
  tagPattern: string | null;
  environment: string | null;
}

export interface ResourceFact {
  id: string;
  name: string;
  kind: string;
  openIncidents: number;
  criticalFindings: number;
  recentRegression: boolean;
}

export interface PreflightFacts {
  links: LinkFact[];
  scenarios: { id: string; name: string; resourceId: string | null }[];
  resources: ResourceFact[];
  uses: { from: string; to: string }[];
  busyRepositories: string[];
}

export type IssueLevel = 'error' | 'warn' | 'info';

export interface PreflightIssue {
  level: IssueLevel;
  key: string;
  step: string | null;
  params: Record<string, string | number>;
}

export interface Preflight {
  ok: boolean;
  issues: PreflightIssue[];
  deploys: { step: string; resource: string; repository: string }[];
}

function deployTarget(step: FlowStep, links: Map<string, LinkFact>): LinkFact | null {
  return step.kind === 'deploy' ? (links.get(step.linkId) ?? null) : null;
}

export function reachable(uses: readonly { from: string; to: string }[], from: string, to: string): boolean {
  const next = new Map<string, string[]>();
  for (const edge of uses) (next.get(edge.from) ?? next.set(edge.from, []).get(edge.from))?.push(edge.to);
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const node = stack.pop() as string;
    if (node === to && node !== from) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const item of next.get(node) ?? []) {
      if (item === to) return true;
      stack.push(item);
    }
  }
  return false;
}

export function preflight(definition: FlowDefinition, facts: PreflightFacts, selection: readonly string[] = []): Preflight {
  const issues: PreflightIssue[] = [];
  const add = (level: IssueLevel, key: string, step: string | null, params: Record<string, string | number> = {}) => issues.push({ level, key, step, params });
  for (const issue of graphIssues(definition.steps)) add('error', issue.key, issue.step, issue.other ? { other: issue.other } : {});

  const links = new Map(facts.links.map((link) => [link.id, link]));
  const scenarios = new Map(facts.scenarios.map((scenario) => [scenario.id, scenario]));
  const resources = new Map(facts.resources.map((resource) => [resource.id, resource]));
  const chosen = selection.length ? new Set(selection) : null;
  const active = definition.steps.filter((step) => !chosen || chosen.has(step.id));
  const known = new Set(definition.steps.map((step) => step.id));
  for (const id of selection) if (!known.has(id)) add('error', 'deployflow.preflight.unknownSelection', id);
  if (!active.length) add('error', 'deployflow.preflight.nothingSelected', null);

  const deploys: { step: FlowStep; link: LinkFact }[] = [];
  for (const step of active) {
    if (step.kind === 'deploy') {
      const link = links.get(step.linkId);
      if (!link) {
        add('error', 'deployflow.preflight.missingLink', step.id);
        continue;
      }
      if (!link.workflow) add('error', 'deployflow.preflight.noWorkflow', step.id, { resource: link.resourceName, repository: link.repository });
      if (!step.ref && !link.ref && link.tagPattern) add('error', 'deployflow.preflight.tagRequired', step.id, { resource: link.resourceName, pattern: link.tagPattern });
      deploys.push({ step, link });
    } else if (step.kind === 'test') {
      if (!scenarios.has(step.scenarioId)) add('error', 'deployflow.preflight.missingScenario', step.id);
    } else if (step.kind === 'gate') {
      if (!resources.has(step.resourceId)) add('error', 'deployflow.preflight.missingResource', step.id);
      else if (step.check === 'regression' && !deploys.some((item) => item.link.resourceId === step.resourceId) && !definition.steps.some((other) => other.kind === 'deploy' && links.get(other.linkId)?.resourceId === step.resourceId))
        add('warn', 'deployflow.preflight.gateWithoutDeploy', step.id, { resource: resources.get(step.resourceId)?.name ?? '' });
    }
  }

  const seenResource = new Map<string, string>();
  for (const { step, link } of deploys) {
    const earlier = seenResource.get(link.resourceId);
    if (earlier) add('warn', 'deployflow.preflight.sameResourceTwice', step.id, { resource: link.resourceName, other: earlier });
    else seenResource.set(link.resourceId, step.id);
  }

  for (const a of deploys) {
    const aAncestors = ancestorsOf(definition.steps, a.step.id);
    for (const b of deploys) {
      if (a === b) continue;
      const bAncestors = ancestorsOf(definition.steps, b.step.id);
      const ordered = aAncestors.has(b.step.id) || bAncestors.has(a.step.id);
      if (a.link.resourceId !== b.link.resourceId && reachable(facts.uses, a.link.resourceId, b.link.resourceId) && !aAncestors.has(b.step.id)) {
        add('warn', 'deployflow.preflight.dependencyOrder', a.step.id, { resource: a.link.resourceName, dependency: b.link.resourceName, other: b.step.id });
      }
      if (!ordered && a.link.repositoryId === b.link.repositoryId && a.step.id < b.step.id) {
        add('warn', 'deployflow.preflight.sameRepositoryParallel', a.step.id, { repository: a.link.repository, other: b.step.id });
      }
    }
  }

  const busy = new Set(facts.busyRepositories);
  const warnedRepo = new Set<string>();
  for (const { step, link } of deploys) {
    const resource = resources.get(link.resourceId);
    if (resource?.openIncidents) add('warn', 'deployflow.preflight.openIncident', step.id, { resource: resource.name, count: resource.openIncidents });
    if (resource?.criticalFindings) add('warn', 'deployflow.preflight.criticalFindings', step.id, { resource: resource.name, count: resource.criticalFindings });
    if (resource?.recentRegression) add('warn', 'deployflow.preflight.recentRegression', step.id, { resource: resource.name });
    if (busy.has(link.repositoryId) && !warnedRepo.has(link.repositoryId)) {
      warnedRepo.add(link.repositoryId);
      add('warn', 'deployflow.preflight.busyRepository', step.id, { repository: link.repository });
    }
    const verified = definition.steps.some((other) => (other.kind === 'test' || other.kind === 'gate') && (!chosen || chosen.has(other.id)) && ancestorsOf(definition.steps, other.id).has(step.id));
    if (!verified) add('info', 'deployflow.preflight.unverified', step.id, { resource: link.resourceName });
  }

  for (const item of selectionClosure(definition, selection).missing) add('warn', 'deployflow.preflight.skippedNeed', item.step, { need: item.need });

  const order: Record<IssueLevel, number> = { error: 0, warn: 1, info: 2 };
  issues.sort((x, y) => order[x.level] - order[y.level]);
  return {
    ok: !issues.some((issue) => issue.level === 'error'),
    issues,
    deploys: deploys.map(({ step, link }) => ({ step: step.id, resource: link.resourceName, repository: link.repository })),
  };
}

export function deployTargets(definition: FlowDefinition, links: readonly LinkFact[]): Map<string, LinkFact> {
  const map = new Map(links.map((link) => [link.id, link]));
  const out = new Map<string, LinkFact>();
  for (const step of definition.steps) {
    const target = deployTarget(step, map);
    if (target) out.set(step.id, target);
  }
  return out;
}

export interface ReleaseNames {
  deploy: (resource: string) => string;
  verify: (resource: string) => string;
}

const ENGLISH_NAMES: ReleaseNames = { deploy: (resource) => `Deploy ${resource}`, verify: (resource) => `Verify ${resource}` };

export function orderedDeploySteps(links: readonly LinkFact[], uses: readonly { from: string; to: string }[], verify: boolean, names: ReleaseNames = ENGLISH_NAMES): FlowStep[] {
  const steps: FlowStep[] = [];
  const ids = new Map<string, string>();
  const slug = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/^[^a-z]+/, '')
      .slice(0, 28) || 'service';
  for (const link of links) {
    let candidate = `deploy-${slug(link.resourceName)}`;
    for (let index = 2; [...ids.values()].includes(candidate); index += 1) candidate = `deploy-${slug(link.resourceName)}-${index}`;
    ids.set(link.id, candidate);
  }
  for (const link of links) {
    const needs = links.filter((other) => other.id !== link.id && other.resourceId !== link.resourceId && reachable(uses, link.resourceId, other.resourceId)).map((other) => ids.get(other.id) as string);
    const id = ids.get(link.id) as string;
    steps.push({ id, name: names.deploy(link.resourceName).slice(0, 80), kind: 'deploy', linkId: link.id, ref: null, inputs: {}, needs: [...new Set(needs)], onFailure: 'stop', timeoutMin: 60 });
    if (verify) steps.push({ id: `verify-${id.slice(7)}`.slice(0, 40), name: names.verify(link.resourceName).slice(0, 80), kind: 'gate', resourceId: link.resourceId, check: 'regression', minutes: 10, severity: 'CRIT', needs: [id], onFailure: 'stop', timeoutMin: 60 });
  }
  if (verify) {
    const verifyOf = new Map(links.map((link) => [ids.get(link.id) as string, `verify-${(ids.get(link.id) as string).slice(7)}`.slice(0, 40)]));
    for (const step of steps) if (step.kind === 'deploy') step.needs = step.needs.map((need) => verifyOf.get(need) ?? need);
  }
  return steps;
}
