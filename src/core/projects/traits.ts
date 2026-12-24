import type { Environment } from '@/core/providers/registry';

export interface ProjectTraits {
  installation: boolean;
}
export type ProjectTrait = keyof ProjectTraits;

export const PROJECT_TRAITS: Record<Environment, ProjectTraits> = {
  CLOUD: { installation: false },
  ONPREM: { installation: true },
  HYBRID: { installation: true },
};

export function projectHas(environment: string | null | undefined, trait: ProjectTrait): boolean {
  return environment ? (PROJECT_TRAITS[environment as Environment]?.[trait] ?? false) : false;
}
