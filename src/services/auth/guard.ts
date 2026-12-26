import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { loginPathFor, RETURN_PATH_HEADER } from '@/core/auth/return-path';
import type { Access, Area, AreaPermission } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import type { Permission } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';
import { accessFor, holdsPermission, projectAccess } from './claims';
import type { SignedInUser } from './session';
import { currentUser } from './session';

export class Forbidden extends Error {
  constructor() {
    super('forbidden');
    this.name = 'Forbidden';
  }
}

type Owner = { projectId: string } | null;

const OWNERS = {
  resource: (id: string): Promise<Owner> => prisma.resource.findUnique({ where: { id }, select: { projectId: true } }),
  incident: (id: string): Promise<Owner> => prisma.incident.findUnique({ where: { id }, select: { projectId: true } }),
  finding: (id: string): Promise<Owner> => prisma.finding.findUnique({ where: { id }, select: { projectId: true } }),
  analysis: (id: string): Promise<Owner> => prisma.analysis.findUnique({ where: { id }, select: { projectId: true } }),
  playbook: (id: string): Promise<Owner> => prisma.playbook.findUnique({ where: { id }, select: { projectId: true } }),
  chat: (id: string): Promise<Owner> => prisma.chatSession.findUnique({ where: { id }, select: { projectId: true } }),
  flow: (id: string): Promise<Owner> => prisma.flow.findUnique({ where: { id }, select: { projectId: true } }),
  channel: (id: string): Promise<Owner> => prisma.notificationChannel.findUnique({ where: { id }, select: { projectId: true } }),
  credential: (id: string): Promise<Owner> => prisma.credential.findUnique({ where: { id }, select: { projectId: true } }),
  backupTarget: (id: string): Promise<Owner> => prisma.backupTarget.findUnique({ where: { id }, select: { projectId: true } }),
  backupPolicy: (id: string): Promise<Owner> => prisma.backupPolicy.findUnique({ where: { id }, select: { projectId: true } }),
  backupRun: (id: string): Promise<Owner> => prisma.backupRun.findUnique({ where: { id }, select: { projectId: true } }),
  silence: (id: string): Promise<Owner> => prisma.silence.findUnique({ where: { id }, select: { projectId: true } }),
  maintenance: (id: string): Promise<Owner> => prisma.maintenanceWindow.findUnique({ where: { id }, select: { projectId: true } }),
  runbook: (id: string): Promise<Owner> => prisma.runbook.findUnique({ where: { id }, select: { projectId: true } }),
  schedule: (id: string): Promise<Owner> => prisma.onCallSchedule.findUnique({ where: { id }, select: { projectId: true } }),
  escalation: (id: string): Promise<Owner> => prisma.escalationPolicy.findUnique({ where: { id }, select: { projectId: true } }),
  relation: (id: string): Promise<Owner> => prisma.relation.findUnique({ where: { id }, select: { projectId: true } }),
  costSource: (id: string): Promise<Owner> => prisma.costSource.findUnique({ where: { id }, select: { projectId: true } }),
  costRate: (id: string): Promise<Owner> => prisma.costRate.findUnique({ where: { id }, select: { projectId: true } }),
  budget: (id: string): Promise<Owner> => prisma.costBudget.findUnique({ where: { id }, select: { projectId: true } }),
  saving: (id: string): Promise<Owner> => prisma.costSaving.findUnique({ where: { id }, select: { projectId: true } }),
  slo: (id: string): Promise<Owner> => prisma.slo.findUnique({ where: { id }, select: { projectId: true } }),
  check: (id: string): Promise<Owner> => prisma.syntheticCheck.findUnique({ where: { id }, select: { projectId: true } }),
  logMetric: (id: string): Promise<Owner> => prisma.logMetric.findUnique({ where: { id }, select: { projectId: true } }),
  deploy: (id: string): Promise<Owner> => prisma.deployMarker.findUnique({ where: { id }, select: { projectId: true } }),
  loadTest: (id: string): Promise<Owner> => prisma.loadTest.findUnique({ where: { id }, select: { projectId: true } }),
  experiment: (id: string): Promise<Owner> => prisma.chaosExperiment.findUnique({ where: { id }, select: { projectId: true } }),
  chaosRun: (id: string): Promise<Owner> => prisma.chaosRun.findUnique({ where: { id }, select: { projectId: true } }),
  ingestToken: (id: string): Promise<Owner> => prisma.ingestToken.findUnique({ where: { id }, select: { projectId: true } }),
  securityItem: (id: string): Promise<Owner> => prisma.securityItem.findUnique({ where: { id }, select: { projectId: true } }),
  dashboard: (id: string): Promise<Owner> => prisma.dashboard.findUnique({ where: { id }, select: { projectId: true } }),
  savedView: (id: string): Promise<Owner> => prisma.savedView.findUnique({ where: { id }, select: { projectId: true } }),
  repository: (id: string): Promise<Owner> => prisma.codeRepository.findUnique({ where: { id }, select: { projectId: true } }),
  repoLink: (id: string): Promise<Owner> => prisma.repoLink.findUnique({ where: { id }, select: { projectId: true } }),
  pipelineRun: (id: string): Promise<Owner> => prisma.pipelineRun.findUnique({ where: { id }, select: { projectId: true } }),
  environment: (id: string): Promise<Owner> => prisma.appEnvironment.findUnique({ where: { id }, select: { projectId: true } }),
  envTarget: (id: string): Promise<Owner> => prisma.envTarget.findUnique({ where: { id }, select: { projectId: true } }),
  envRequest: (id: string): Promise<Owner> => prisma.envRequest.findUnique({ where: { id }, select: { projectId: true } }),
  envToken: (id: string): Promise<Owner> => prisma.envToken.findUnique({ where: { id }, select: { projectId: true } }),
  secretStore: (id: string): Promise<Owner> => prisma.secretStore.findUnique({ where: { id }, select: { projectId: true } }),
  installation: (id: string): Promise<Owner> => prisma.installation.findUnique({ where: { id }, select: { projectId: true } }),
  helpCenter: (id: string): Promise<Owner> => prisma.helpCenter.findUnique({ where: { id }, select: { projectId: true } }),
  helpPage: async (id: string): Promise<Owner> => (await prisma.helpPage.findUnique({ where: { id }, select: { center: { select: { projectId: true } } } }))?.center ?? null,
};

type OwnerKind = keyof typeof OWNERS;
export type AccessTarget = string | { [K in OwnerKind]: Record<K, string> }[OwnerKind];

export async function projectOfTarget(target: AccessTarget): Promise<string | null> {
  if (typeof target === 'string') return target;
  const [kind, id] = Object.entries(target)[0] as [OwnerKind, string];
  const lookup = OWNERS[kind];
  if (!lookup || typeof id !== 'string' || !id) return null;
  return (await lookup(id))?.projectId ?? null;
}

type Scoped = SignedInUser & { access: Access };

async function scoped(user: SignedInUser, test: (access: Access) => boolean, target: AccessTarget | undefined, belongs: AccessTarget | null | undefined): Promise<Scoped | null> {
  const projectId = target === undefined ? null : await projectOfTarget(target);
  if (target !== undefined && !projectId) return null;
  if (projectId && belongs) {
    const owner = await projectOfTarget(belongs);
    if (owner && owner !== projectId) return null;
  }
  const access = projectId ? await projectAccess(user, projectId) : await accessFor(user, user.role);
  if (!access || !test(access)) return null;
  return { ...user, role: access.role, access };
}

export async function signInPath(): Promise<string> {
  return loginPathFor((await headers()).get(RETURN_PATH_HEADER) ?? '/');
}

/** For screens: the signed-in user, or a redirect to sign-in. */
export async function requireUser(): Promise<SignedInUser> {
  const user = await currentUser();
  if (!user) redirect(await signInPath());
  return user;
}

/** For server actions and route handlers: the user if they hold the permission, else it throws. */
export async function requirePermission(permission: Permission): Promise<SignedInUser> {
  const user = await currentUser();
  if (!user || !(await holdsPermission(user, permission))) throw new Forbidden();
  return user;
}

async function demanded(test: (access: Access) => boolean, target?: AccessTarget, belongs?: AccessTarget | null): Promise<Scoped> {
  const user = await currentUser();
  const allowed = user ? await scoped(user, test, target, belongs) : null;
  if (!allowed) throw new Forbidden();
  return allowed;
}

export function requireAccess(area: Area, permission: AreaPermission, target?: AccessTarget, belongs?: AccessTarget | null): Promise<Scoped> {
  return demanded((access) => permits(access, area, permission), target, belongs);
}

function opened(wanted: Feature | readonly Feature[]): (access: Access) => boolean {
  const features = typeof wanted === 'string' ? [wanted] : wanted;
  return (access) => features.every((feature) => allows(access, feature));
}

export function requireFeature(feature: Feature | readonly Feature[], target?: AccessTarget, belongs?: AccessTarget | null): Promise<Scoped> {
  return demanded(opened(feature), target, belongs);
}

export function requireAnyFeature(features: readonly Feature[], target?: AccessTarget, belongs?: AccessTarget | null): Promise<Scoped> {
  return demanded((access) => features.some((feature) => allows(access, feature)), target, belongs);
}

export async function apiAccess(area: Area, permission: AreaPermission, target?: AccessTarget): Promise<Scoped | null> {
  const user = await currentUser();
  return user ? scoped(user, (access) => permits(access, area, permission), target, undefined) : null;
}

export async function apiFeature(feature: Feature | readonly Feature[], target?: AccessTarget): Promise<Scoped | null> {
  const user = await currentUser();
  return user ? scoped(user, opened(feature), target, undefined) : null;
}

export async function apiAnyFeature(features: readonly Feature[], target?: AccessTarget): Promise<Scoped | null> {
  const user = await currentUser();
  return user ? scoped(user, (access) => features.some((feature) => allows(access, feature)), target, undefined) : null;
}

export async function apiUser(permission: Permission = 'view'): Promise<SignedInUser | null> {
  const user = await currentUser();
  if (!user || !(await holdsPermission(user, permission))) return null;
  return user;
}
