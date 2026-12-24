import { z } from 'zod';
import type { Area, Claims, Level } from './claims';
import { AREAS, LEVELS } from './claims';
import type { ProjectRole } from './access';
import { PROJECT_ROLES } from './access';
import type { Role } from './roles';

export const ADVISABLE_ROLES = ['ADMIN', 'DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as const;
export type AdvisableRole = (typeof ADVISABLE_ROLES)[number];

export const ADVICE_PROMPT_MAX = 4000;

export const AREA_INFO: Record<Area, string> = {
  resources: 'The project overview, resources and their metrics, the live map, traces, revisions, certificates, jobs and the query and log explorers.',
  dashboards: 'Dashboards, saved views, scheduled reports and shared dashboard links.',
  insights: 'Findings, system analysis, capacity analysis and Claude analyses.',
  reliability: 'SLOs, synthetic checks and the public status page.',
  incidents: 'Incidents, on-call schedules, escalation, runbooks, silences, maintenance windows and postmortems.',
  notifications: 'Notification channels and the notification history.',
  assistant: 'Asking Claude in the project assistant and acting on its proposals.',
  help: 'Help centers: content, translations, design, domains and publishing.',
  delivery: 'CI/CD pipelines, pull requests, deploys, deploy flows and release reviews.',
  planning: 'Capacity planning, load profiles and load tests.',
  costs: 'Costs, budgets and savings.',
  flows: 'Automation flows that scale, resize, back up and notify.',
  backups: 'Backup targets, policies and runs.',
  environments: 'Environments and where they deliver: GitHub and GitLab environments, Cloud Run, Kubernetes, Docker, secret managers; plain variables, sync, drift and history.',
  secrets: 'Secret values: adding, rotating, revealing and delivering them to environments.',
  onprem: 'On-premises installations: the customer, licences, servers, versions and upgrades, and messages to the customer.',
  tests: 'Smoke, API, contract, load and protocol tests and chaos experiments.',
  security: 'Security posture and who can access the project.',
  settings: 'Project settings: credentials, ingest tokens, Claude settings and the project itself.',
  bots: 'Console bots on Slack, WhatsApp and Google Meet: their conversations, meetings and configuration.',
  products: 'Products delivered to customers: releases and their rollout, licence plans, signing keys and the image registry.',
};

export const LEVEL_INFO: Record<Level, string> = {
  none: 'Cannot see the area at all.',
  view: 'Can read it.',
  operate: 'Can act on what exists: acknowledge, run, reply, write and publish content.',
  configure: 'Can also change how it is set up: create, delete, connect, configure.',
};

export const accessAdviceSchema = z.object({
  summary: z.string().max(2000),
  role: z.enum(ADVISABLE_ROLES),
  claims: z.array(z.object({ area: z.enum(AREAS), level: z.enum(LEVELS), reason: z.string().max(400) })).max(AREAS.length),
  projects: z.array(z.object({ slug: z.string().max(120), role: z.enum(PROJECT_ROLES), reason: z.string().max(400) })).max(100),
});
export type AccessAdvice = z.infer<typeof accessAdviceSchema>;

export const ACCESS_ADVICE_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(accessAdviceSchema));

export const ACCESS_ADVICE_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "role": ${ADVISABLE_ROLES.map((role) => `"${role}"`).join(' | ')}, "claims": [{"area": ${AREAS.map((area) => `"${area}"`).join(' | ')}, "level": ${LEVELS.map((level) => `"${level}"`).join(' | ')}, "reason": string}], "projects": [{"slug": string, "role": ${PROJECT_ROLES.map((role) => `"${role}"`).join(' | ')}, "reason": string}]}`;

export interface AdviceSubject {
  name: string;
  email: string;
  role: Role;
  claims: Claims;
}

export interface AdviceProject {
  slug: string;
  name: string;
  restricted: boolean;
  memberRole: ProjectRole | null;
}

export function adviceContext(input: { subject: AdviceSubject | null; roles: Record<Role, Claims>; projects: readonly AdviceProject[]; assignable: readonly AdvisableRole[] }): string {
  const areas = AREAS.map((area) => `- ${area}: ${AREA_INFO[area]}`).join('\n');
  const levels = LEVELS.map((level) => `- ${level}: ${LEVEL_INFO[level]}`).join('\n');
  const roles = input.assignable.map((role) => `- ${role}: ${AREAS.map((area) => `${area}=${input.roles[role][area]}`).join(', ')}`).join('\n');
  const projects = input.projects.length
    ? input.projects.map((project) => `- ${project.slug} (${project.name})${project.restricted ? ' [restricted: only listed members can see it]' : ''}; current project role: ${project.memberRole ?? 'default (the console role)'}`).join('\n')
    : '- none';
  const subject = input.subject
    ? `<person>\nname: ${input.subject.name}\nemail: ${input.subject.email}\nconsole role: ${input.subject.role}\ncurrent access: ${AREAS.map((area) => `${area}=${input.subject?.claims[area]}`).join(', ')}\n</person>`
    : '<person>\nA person who is not in the console yet.\n</person>';
  return [`<areas>\n${areas}\n</areas>`, `<levels>\n${levels}\n</levels>`, `<roles_you_may_choose>\n${roles}\n</roles_you_may_choose>`, `<projects>\n${projects}\n</projects>`, subject].join('\n\n');
}

export function adviceInstruction(language: string): string {
  return [
    'You set up access for one person in an infrastructure operations console. Read the request describing who they are and what they should and should not do.',
    'Choose the closest console role from <roles_you_may_choose>. Then list in "claims" only the areas whose level must differ from that role, each with a short reason. Never list an area that already has the right level.',
    'Grant the least access that lets the person do what the request says. When the request says they must not see or touch something, set that area to "none" or "view" as it says.',
    'In "projects" list only projects the request names or clearly implies. Use "NONE" to hide a project from the person, another project role to give them that role in it. Leave other projects out.',
    'Use only area names, levels, roles and project slugs that appear in the context.',
    `Write "summary" and every "reason" in the language with this code: ${language}. Keep the summary to two or three sentences.`,
  ].join('\n');
}

export interface CleanAdvice {
  summary: string;
  role: AdvisableRole;
  claims: Claims;
  changes: { area: Area; level: Level; reason: string }[];
  projects: { slug: string; role: ProjectRole; reason: string }[];
}

export function cleanAdvice(advice: AccessAdvice, input: { roles: Record<Role, Claims>; assignable: readonly AdvisableRole[]; projectSlugs: ReadonlySet<string> }): CleanAdvice | null {
  if (!input.assignable.includes(advice.role)) return null;
  const base = input.roles[advice.role];
  const claims: Claims = { ...base };
  const changes: CleanAdvice['changes'] = [];
  const seen = new Set<Area>();
  for (const entry of advice.claims) {
    if (seen.has(entry.area) || base[entry.area] === entry.level) continue;
    seen.add(entry.area);
    claims[entry.area] = entry.level;
    changes.push({ area: entry.area, level: entry.level, reason: entry.reason.trim() });
  }
  const projects: CleanAdvice['projects'] = [];
  const slugs = new Set<string>();
  for (const entry of advice.projects) {
    if (!input.projectSlugs.has(entry.slug) || slugs.has(entry.slug)) continue;
    slugs.add(entry.slug);
    projects.push({ slug: entry.slug, role: entry.role, reason: entry.reason.trim() });
  }
  return { summary: advice.summary.trim(), role: advice.role, claims, changes, projects };
}
