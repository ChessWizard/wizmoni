import type { AdvisableRole, CleanAdvice } from '@/core/auth/advisor';
import { ACCESS_ADVICE_JSON_SCHEMA, ACCESS_ADVICE_JSON_SHAPE, ADVISABLE_ROLES, accessAdviceSchema, adviceContext, adviceInstruction, cleanAdvice } from '@/core/auth/advisor';
import { isProjectRole } from '@/core/auth/access';
import { claimsOf, parseClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { canAssign } from '@/core/auth/roles';
import { saidInstead } from '@/core/claude/attempts';
import { translateDynamic } from '@/shared/i18n/translate';
import { structuredCall } from '@/services/claude/engines';
import { analysisTarget } from '@/services/claude/target';
import type { EngineFile } from '@/core/files/claude';
import { prisma } from '@/services/db/client';
import { assistantSettings } from '@/services/settings/settings';
import { roleTemplates, templateClaims } from './claims';

export async function adviseAccess(request: { actorId: string; actorRole: Role; userId: string | null; prompt: string; language: string; files?: readonly EngineFile[] }): Promise<{ advice: CleanAdvice; model: string } | { error: string }> {
  const target = await analysisTarget(request.actorId, { noAgent: 'claims.advice.error.noAgent', noKey: 'claims.advice.error.noKey' });
  if ('error' in target) return target;
  const person = request.userId ? await prisma.user.findUnique({ where: { id: request.userId }, include: { memberships: true } }) : null;
  if (request.userId && !person) return { error: 'users.error.missing' };
  const [roles, templates, projects] = await Promise.all([templateClaims(), roleTemplates(), prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, restricted: true } })]);
  const memberOf = new Map((person?.memberships ?? []).map((row) => [row.projectId, isProjectRole(row.role) ? row.role : null]));
  const assignable = ADVISABLE_ROLES.filter((role) => canAssign(request.actorRole, role));
  if (!assignable.length) return { error: 'users.error.role' };
  const context = adviceContext({
    subject: person ? { name: person.name, email: person.email, role: person.role, claims: claimsOf(person.role, templates, parseClaims(person.claims)), allProjects: person.allProjects } : null,
    roles,
    projects: projects.map((project) => ({ slug: project.slug, name: project.name, restricted: project.restricted, memberRole: memberOf.get(project.id) ?? null })),
    assignable,
    info: (feature) => translateDynamic('en', `claims.featureHint.${feature}`, undefined, feature),
  });
  const settings = await assistantSettings();
  const scope = settings.analysis;
  const outcome = await structuredCall({
    target: target.target,
    files: request.files,
    schema: accessAdviceSchema,
    jsonSchema: ACCESS_ADVICE_JSON_SCHEMA,
    jsonShape: ACCESS_ADVICE_JSON_SHAPE,
    context: `${context}\n\n<request>\n${request.prompt}\n</request>`,
    instruction: adviceInstruction(request.language),
    model: scope.model,
    effort: scope.effort,
  });
  if (!outcome.result) return { error: saidInstead(outcome.text) || 'claims.advice.error.empty' };
  const advice = cleanAdvice(outcome.result, { roles, assignable: assignable as readonly AdvisableRole[], projectSlugs: new Set(projects.map((project) => project.slug)) });
  if (!advice) return { error: 'users.error.role' };
  return { advice, model: outcome.model ?? scope.model };
}
