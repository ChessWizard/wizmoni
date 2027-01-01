import type { GuideEngine, GuideSubject } from '@/core/security/guides/model';
import { guideEngine, guideSubject } from '@/core/security/guides/model';
import { listResources } from '@/services/resources/repo';

const hostsOf = (sites: readonly string[]) => new Set(sites.flatMap((site) => (URL.canParse(site) ? [new URL(site).hostname.toLowerCase()] : [])));

/** What the fix lines need to know about every resource of a project, with the proxies that stand in front of each. */
export async function guideSubjects(projectId: string): Promise<Record<string, GuideSubject>> {
  const resources = (await listResources(projectId)).map((resource) => ({ resource, subject: guideSubject(resource) }));
  const proxies = resources.flatMap(({ subject }): { engine: GuideEngine; hosts: Set<string> }[] => {
    const engine = guideEngine(subject.engine);
    return engine ? [{ engine, hosts: hostsOf(subject.sites) }] : [];
  });
  const engines = proxies.map((proxy) => proxy.engine);
  return Object.fromEntries(
    resources.map(({ resource, subject }) => {
      const hosts = hostsOf(subject.sites);
      const own = proxies.filter((proxy) => [...proxy.hosts].some((host) => hosts.has(host))).map((proxy) => proxy.engine);
      return [resource.id, guideSubject(resource, own.length ? own : engines)];
    }),
  );
}

/** The same for the resources a page shows problems of. */
export async function subjectsFor(projectId: string, ids: readonly (string | null)[]): Promise<Record<string, GuideSubject>> {
  const wanted = new Set(ids.filter((id) => id !== null));
  return wanted.size ? Object.fromEntries(Object.entries(await guideSubjects(projectId)).filter(([id]) => wanted.has(id))) : {};
}
