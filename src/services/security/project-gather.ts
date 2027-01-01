import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Prisma } from '@prisma/client';
import { ciConfigPath } from '@/core/delivery/providers/gitlab';
import type { GitLabMeta } from '@/core/delivery/providers/gitlab';
import { WORKFLOW_DIR } from '@/core/delivery/workflows';
import { describeError } from '@/core/format/errors';
import type { CheckOutcome } from '@/core/security/checks';
import { skipped } from '@/core/security/checks';
import { CLOUD_SCAN_CHECKS, cloudOutcome } from '@/core/security/cloud';
import type { AliasFacts, DomainFacts } from '@/core/security/domains';
import { caaOutcome, isName, mailOutcome, registeredDomain, takeoverOutcome } from '@/core/security/domains';
import type { PipelineFile, PipelineRead } from '@/core/security/pipelines';
import { pipelineOutcomes } from '@/core/security/pipelines';
import type { RepositoryAlert, RepositoryFacts } from '@/core/security/repositories';
import { branchOutcome, codeAlert, dependencyAlert, repositoryAlertsOutcome, secretAlert } from '@/core/security/repositories';
import { memberKindOf } from '@/core/security/scans';
import { acceptedIssues, readAccounts } from '@/services/cloudsec';
import { prisma } from '@/services/db/client';
import { GitHubError } from '@/services/delivery/github';
import { clientOf } from '@/services/delivery/providers/github';
import { gitlabBranchGuarded, gitlabFile } from '@/services/delivery/providers/gitlab';
import { isPublicHost } from '@/services/net/address';
import { httpCall } from '@/services/net/http';
import type { ResourceRecord } from '@/services/resources/repo';
import { inBatches } from '@/services/webapps/read';
import { scanAgent } from './context';
import { sitesOf } from './site-reads';

export interface ProjectGatherContext {
  projectId: string;
  marker: string;
  chosen: ReadonlySet<string>;
  resources: readonly ResourceRecord[];
  readsCloud: boolean;
}

export interface ProjectGatherer {
  keys: readonly string[];
  run: (context: ProjectGatherContext) => Promise<CheckOutcome[]>;
}

const NAMES_MOST = 60;
const NO_RECORD = /^(ENOTFOUND|ENODATA)$/;

async function records<T>(read: Promise<T[]>): Promise<{ items: T[] | null; missing: boolean; error: string | null }> {
  try {
    return { items: await read, missing: false, error: null };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    return NO_RECORD.test(code) ? { items: [], missing: code === 'ENOTFOUND', error: null } : { items: null, missing: false, error: describeError(error) };
  }
}

export async function publicNames(resources: readonly Pick<ResourceRecord, 'kind' | 'config'>[]): Promise<string[]> {
  const hosts = new Set<string>();
  for (const { kind, config } of resources) {
    const place = memberKindOf(kind, config);
    if (place === 'endpoint') continue;
    for (const url of sitesOf({ kind: place, config })) {
      const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : '';
      if (host && !isIP(host.replace(/^\[|\]$/g, '')) && isName(host)) hosts.add(host);
    }
  }
  const list = [...hosts].slice(0, NAMES_MOST);
  const open = await inBatches(list, 8, async (host) => ({ host, value: await isPublicHost(`https://${host}/`) }));
  return open.filter((item) => item.value !== false).map((item) => item.host);
}

async function domainFacts(resolver: Resolver, domain: string): Promise<DomainFacts> {
  const texts = (name: string) => records(resolver.resolveTxt(name)).then((read) => ({ ...read, items: read.items?.map((parts) => parts.join('')) ?? null }));
  const [spf, dmarc, mail, caa] = await Promise.all([texts(domain), texts(`_dmarc.${domain}`), records(resolver.resolveMx(domain)), records(resolver.resolveCaa(domain))]);
  const issue = (caa.items ?? []).flatMap((record) => [record.issue, record.issuewild].filter((value): value is string => typeof value === 'string'));
  return { domain, spf: spf.items, dmarc: dmarc.items, mail: mail.items === null ? null : mail.items.length > 0, caa: caa.items === null ? null : caa.items.length ? { issue, at: domain } : 'none', error: spf.error ?? dmarc.error ?? caa.error };
}

async function aliasFacts(resolver: Resolver, host: string, context: ProjectGatherContext): Promise<AliasFacts> {
  const alias = await records(resolver.resolveCname(host));
  const target = alias.items?.[0]?.toLowerCase().replace(/\.$/, '') ?? null;
  if (!target) return { host, target: null, resolves: null, body: null };
  const [four, six] = await Promise.all([records(resolver.resolve4(target)), records(resolver.resolve6(target))]);
  const resolves = four.items === null && six.items === null ? null : Boolean(four.items?.length || six.items?.length);
  if (!resolves) return { host, target, resolves: resolves === null ? null : !(four.missing && six.missing), body: null };
  const body = await httpCall(`https://${host}/`, { headers: { 'user-agent': scanAgent(context), accept: 'text/html, */*' }, tls: { insecure: true }, timeoutMs: 8_000, maxBytes: 64 * 1024, cut: true })
    .then((answer) => answer.body)
    .catch(() => null);
  return { host, target, resolves, body };
}

async function domainGather(context: ProjectGatherContext): Promise<CheckOutcome[]> {
  const names = await publicNames(context.resources);
  const resolver = new Resolver({ timeout: 4_000, tries: 2 });
  const domains = [...new Set(names.flatMap((name) => registeredDomain(name) ?? []))];
  const facts = context.chosen.has('security.mail.spoofing') || context.chosen.has('security.dns.caa') ? await inBatches(domains, 4, (domain) => domainFacts(resolver, domain)) : [];
  const aliases = context.chosen.has('security.dns.takeover') ? await inBatches(names, 4, (name) => aliasFacts(resolver, name, context)) : [];
  return [takeoverOutcome(aliases), caaOutcome(facts), mailOutcome(facts)];
}

async function cloudGather(context: ProjectGatherContext): Promise<CheckOutcome[]> {
  if (!context.readsCloud) return CLOUD_SCAN_CHECKS.map((key) => skipped(key, 'turnedOff'));
  const [reads, accepted] = await Promise.all([readAccounts(context.projectId), acceptedIssues(context.projectId)]);
  return CLOUD_SCAN_CHECKS.map((key) => cloudOutcome(key, reads, accepted));
}

const REPOSITORIES_MOST = 40;
const FILES_MOST = 40;

type ScannedRepository = Prisma.CodeRepositoryGetPayload<{ include: { credential: true } }>;

async function pipelineFiles(repository: ScannedRepository): Promise<PipelineFile[]> {
  const name = `${repository.owner}/${repository.name}`;
  if (repository.provider === 'gitlab') {
    const path = ciConfigPath(repository.meta as GitLabMeta | null);
    const text = await gitlabFile(repository.credential, repository, path);
    return text === null ? [] : [{ host: 'gitlab', repository: name, path, text }];
  }
  const client = clientOf(repository.credential);
  const entries = await client.directory(repository.owner, repository.name, WORKFLOW_DIR, repository.defaultBranch);
  const paths = entries.filter((entry) => entry.type === 'file' && /\.ya?ml$/.test(entry.name)).map((entry) => entry.path).slice(0, FILES_MOST);
  const files = await inBatches(paths, 4, async (path) => ({ path, file: await client.file(repository.owner, repository.name, path, repository.defaultBranch) }));
  return files.flatMap(({ path, file }) => (file ? [{ host: 'github' as const, repository: name, path, text: file.text }] : []));
}

async function scannedRepositories(projectId: string): Promise<ScannedRepository[]> {
  return prisma.codeRepository.findMany({ where: { projectId, provider: { in: ['github', 'gitlab'] } }, include: { credential: true }, orderBy: [{ owner: 'asc' }, { name: 'asc' }], take: REPOSITORIES_MOST });
}

async function repositoryFacts(repository: ScannedRepository, chosen: ReadonlySet<string>): Promise<RepositoryFacts> {
  const branch = repository.defaultBranch ?? 'main';
  const facts: RepositoryFacts = { repository: `${repository.owner}/${repository.name}`, branch, guarded: null, alerts: null, error: null };
  const note = (error: unknown) => {
    facts.error = describeError(error).slice(0, 300);
    return null;
  };
  if (repository.provider === 'gitlab') {
    if (chosen.has('security.repository.branch')) facts.guarded = await gitlabBranchGuarded(repository.credential, repository, branch).catch(note);
    return facts;
  }
  let client: ReturnType<typeof clientOf>;
  try {
    client = clientOf(repository.credential);
  } catch (error) {
    note(error);
    return facts;
  }
  if (chosen.has('security.repository.branch')) facts.guarded = await client.branchGuarded(repository.owner, repository.name, branch).catch(note);
  if (!chosen.has('security.repository.alerts')) return facts;
  const read = async (kind: 'dependabot' | 'code-scanning' | 'secret-scanning', shape: (value: unknown) => RepositoryAlert) => {
    try {
      return (await client.securityAlerts(repository.owner, repository.name, kind)).map(shape);
    } catch (error) {
      if (!(error instanceof GitHubError && (error.status === 403 || error.status === 404))) note(error);
      return null;
    }
  };
  const [dependencies, code, secrets] = await Promise.all([read('dependabot', dependencyAlert), read('code-scanning', codeAlert), read('secret-scanning', secretAlert)]);
  if (dependencies || code || secrets) facts.alerts = [...(dependencies ?? []), ...(code ?? []), ...(secrets ?? [])];
  return facts;
}

async function repositoryGather(context: ProjectGatherContext): Promise<CheckOutcome[]> {
  const facts = await inBatches(await scannedRepositories(context.projectId), 3, (repository) => repositoryFacts(repository, context.chosen));
  return [repositoryAlertsOutcome(facts), branchOutcome(facts)];
}

export async function readPipelines(projectId: string): Promise<PipelineRead> {
  const repositories = await scannedRepositories(projectId);
  const errors: string[] = [];
  const files = await inBatches(repositories, 3, (repository) =>
    pipelineFiles(repository).catch((error): PipelineFile[] => {
      errors.push(`${repository.owner}/${repository.name}: ${describeError(error)}`);
      return [];
    }),
  );
  return { repositories: repositories.length, files: files.flat(), errors };
}

async function pipelineGather(context: ProjectGatherContext): Promise<CheckOutcome[]> {
  return pipelineOutcomes(await readPipelines(context.projectId), context.chosen);
}

export const PROJECT_GATHERERS: readonly ProjectGatherer[] = [
  { keys: ['security.dns.takeover', 'security.dns.caa', 'security.mail.spoofing'], run: domainGather },
  { keys: CLOUD_SCAN_CHECKS, run: cloudGather },
  { keys: ['security.pipeline.actions', 'security.pipeline.rights', 'security.pipeline.untrusted'], run: pipelineGather },
  { keys: ['security.repository.alerts', 'security.repository.branch'], run: repositoryGather },
];
