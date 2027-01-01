import type { AccountInsight, GcpAccountKey, GcpApiKey, GcpPolicy, GcpServiceAccount, GcpSqlInstance, GkeCluster, IamRecommendation, OrgPolicy, SccResult } from '@/core/cloudsec/gcp';
import { accountKeyIssues, adviceIssues, apiKeyIssues, auditIssues, bucketIssues, clusterIssues, firewallIssues, GCP_GUARDS, gcpGuards, gcpScope, idleAccountIssues, policyIssues, sccIssues, sqlIssues } from '@/core/cloudsec/gcp';
import type { CloudGuard, CloudReading } from '@/core/cloudsec/model';
import { bySeverity, DAY } from '@/core/cloudsec/model';
import { inPool } from '@/core/async/pool';
import { gcpFetch } from '@/services/gcp/auth';
import { bucketAccess, BUCKETS_MOST, listFirewalls, listInstances, listSqlInstances, projectPolicy } from '@/services/gcp/security';
import { failureState, readPart } from './parts';

export const SCC = 'https://securitycenter.googleapis.com/v2';
export const IAM = 'https://iam.googleapis.com/v1';
export const RECOMMENDER = 'https://recommender.googleapis.com/v1';
export const CONTAINER = 'https://container.googleapis.com/v1';
export const API_KEYS = 'https://apikeys.googleapis.com/v2';
export const ORG_POLICY = 'https://orgpolicy.googleapis.com/v2';

const AT_ONCE = 6;
const PAGES = 10;
const ACCOUNTS_MOST = 300;
const FINDINGS_MOST = 500;
const KEPT_DAYS = 42;
const part = encodeURIComponent;

interface Page {
  nextPageToken?: string;
}

async function pages<P extends Page, T>(credentialId: string | null, project: string, url: string, itemsOf: (page: P) => readonly T[] | undefined, query: Record<string, string> = {}, most = 2_000): Promise<T[]> {
  const out: T[] = [];
  let pageToken = '';
  for (let page = 0; page < PAGES && out.length < most; page += 1) {
    const params = new URLSearchParams({ ...query, ...(pageToken ? { pageToken } : {}) }).toString();
    const found = await gcpFetch<P>(credentialId, `${url}${params ? `?${params}` : ''}`, { quotaProject: project, timeoutMs: 30_000 });
    out.push(...(itemsOf(found) ?? []));
    pageToken = found.nextPageToken ?? '';
    if (!pageToken) break;
  }
  return out.slice(0, most);
}

/** The keys that signed in during the six weeks Cloud Monitoring keeps. */
async function usedKeys(credentialId: string | null, project: string, now: number): Promise<Set<string>> {
  const query = {
    filter: 'metric.type="iam.googleapis.com/service_account/key/authn_events_count"',
    'interval.startTime': new Date(now - KEPT_DAYS * DAY).toISOString(),
    'interval.endTime': new Date(now).toISOString(),
    'aggregation.alignmentPeriod': `${(KEPT_DAYS * DAY) / 1000}s`,
    'aggregation.perSeriesAligner': 'ALIGN_SUM',
    'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    'aggregation.groupByFields': 'metric.label.key_id',
  };
  type Series = { metric?: { labels?: { key_id?: string } }; points?: { value?: { int64Value?: string; doubleValue?: number } }[] };
  const series = await pages<Page & { timeSeries?: Series[] }, Series>(credentialId, project, `https://monitoring.googleapis.com/v3/projects/${part(project)}/timeSeries`, (page) => page.timeSeries, query);
  return new Set(series.filter((item) => item.points?.some((point) => Number(point.value?.int64Value ?? point.value?.doubleValue ?? 0) > 0)).map((item) => item.metric?.labels?.key_id ?? ''));
}

export async function guardPolicy(credentialId: string | null, project: string, id: string): Promise<OrgPolicy> {
  return gcpFetch<OrgPolicy>(credentialId, `${ORG_POLICY}/projects/${part(project)}/policies/${part(id)}:getEffectivePolicy`, { quotaProject: project });
}

export async function readGoogle(credentialId: string | null, project: string, limitDays: number, now: number): Promise<CloudReading> {
  const root = `projects/${part(project)}`;
  const policy = projectPolicy(credentialId, project) as Promise<GcpPolicy>;
  const accounts = pages<Page & { accounts?: GcpServiceAccount[] }, GcpServiceAccount>(credentialId, project, `${IAM}/${root}/serviceAccounts`, (page) => page.accounts, { pageSize: '100' }, ACCOUNTS_MOST);
  policy.catch(() => undefined);
  accounts.catch(() => undefined);
  let guards: CloudGuard[] = [];

  const read = await Promise.all([
    readPart('provider', 'roles/securitycenter.findingsViewer', async () => {
      const query = { filter: 'state="ACTIVE" AND NOT mute="MUTED" AND (severity="CRITICAL" OR severity="HIGH" OR severity="MEDIUM")', orderBy: 'event_time desc', pageSize: '500' };
      const found = await pages<Page & { listFindingsResults?: SccResult[] }, SccResult>(credentialId, project, `${SCC}/${root}/sources/-/findings`, (page) => page.listFindingsResults, query, FINDINGS_MOST);
      return { issues: sccIssues(project, found), count: found.length, more: found.length >= FINDINGS_MOST };
    }, 'Security Command Center'),
    readPart('identity', 'resourcemanager.projects.getIamPolicy', async () => {
      const found = await policy;
      return { issues: policyIssues(project, found), count: found.bindings?.length ?? 0 };
    }),
    readPart('logging', 'resourcemanager.projects.getIamPolicy', async () => ({ issues: auditIssues(project, await policy), count: 1 })),
    readPart('advice', 'roles/recommender.iamViewer', async () => {
      const [advice, idle, known] = await Promise.all([
        pages<Page & { recommendations?: IamRecommendation[] }, IamRecommendation>(credentialId, project, `${RECOMMENDER}/${root}/locations/global/recommenders/google.iam.policy.Recommender/recommendations`, (page) => page.recommendations, { pageSize: '200' }),
        pages<Page & { insights?: AccountInsight[] }, AccountInsight>(credentialId, project, `${RECOMMENDER}/${root}/locations/global/insightTypes/google.iam.serviceAccount.Insight/insights`, (page) => page.insights, { pageSize: '200' }).catch((): AccountInsight[] => []),
        accounts.catch((): GcpServiceAccount[] => []),
      ]);
      return { issues: [...adviceIssues(project, advice), ...idleAccountIssues(project, idle, known)], count: advice.length };
    }),
    readPart('keys', 'iam.serviceAccountKeys.list', async () => {
      const list = (await accounts).filter((account) => account.email);
      const [found, used] = await Promise.all([
        inPool(list, AT_ONCE, async ({ email = '' }) => {
          const { keys = [] } = await gcpFetch<{ keys?: GcpAccountKey[] }>(credentialId, `${IAM}/${root}/serviceAccounts/${part(email)}/keys?keyTypes=USER_MANAGED`, { quotaProject: project });
          return keys.map((key) => ({ email, key }));
        }),
        usedKeys(credentialId, project, now).catch(() => null),
      ]);
      const keys = found.flat();
      return { issues: accountKeyIssues(project, keys, used, limitDays, now), count: keys.length, more: list.length >= ACCOUNTS_MOST };
    }),
    readPart('apiKeys', 'apikeys.keys.list', async () => {
      const keys = await pages<Page & { keys?: GcpApiKey[] }, GcpApiKey>(credentialId, project, `${API_KEYS}/${root}/locations/global/keys`, (page) => page.keys, { pageSize: '300' });
      return { issues: apiKeyIssues(project, keys), count: keys.length };
    }),
    readPart('network', 'compute.firewalls.list, compute.instances.list', async () => {
      const [rules, instances] = await Promise.all([listFirewalls(credentialId, project), listInstances(credentialId, project).catch(() => null)]);
      return { issues: firewallIssues(project, rules, instances), count: rules.length };
    }),
    readPart('storage', 'storage.buckets.list, storage.buckets.getIamPolicy', async () => {
      const buckets = await bucketAccess(credentialId, project);
      return { issues: bucketIssues(project, buckets), count: buckets.length, more: buckets.length >= BUCKETS_MOST };
    }),
    readPart('databases', 'cloudsql.instances.list', async () => {
      const instances = (await listSqlInstances(credentialId, project)) as GcpSqlInstance[];
      return { issues: sqlIssues(project, instances), count: instances.length };
    }),
    readPart('clusters', 'container.clusters.list', async () => {
      const { clusters = [] } = await gcpFetch<{ clusters?: GkeCluster[] }>(credentialId, `${CONTAINER}/${root}/locations/-/clusters`, { quotaProject: project, timeoutMs: 30_000 });
      return { issues: clusterIssues(project, clusters), count: clusters.length };
    }),
    readPart('guards', 'orgpolicy.policy.get', async () => {
      const [first, ...others] = GCP_GUARDS;
      const known = await guardPolicy(credentialId, project, first);
      const rest = await inPool(others, AT_ONCE, async (id) => ({ id, policy: await guardPolicy(credentialId, project, id).catch((error: unknown) => (failureState(error) === 'denied' ? Promise.reject(error) : null)) }));
      guards = gcpGuards([{ id: first, policy: known }, ...rest]);
      return { issues: [], count: guards.length };
    }),
  ]);
  return { ...gcpScope(project), title: project, at: now, issues: bySeverity(read.flatMap((item) => item.issues)), parts: read.map((item) => item.reading), guards };
}
