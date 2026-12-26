import type { ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import type { EventGroup, ZitadelEvent } from '@/core/zitadel/events';
import { groupOfEvent } from '@/core/zitadel/events';
import { totalOf, zitadelApi, zitadelRpc } from './client';
import { searchEvents } from './monitor';

const PAGE = 1_000;
const TYPES_AT_ONCE = 30;

export interface EventSearch {
  since?: number;
  until?: number;
  types?: readonly string[];
  aggregateId?: string;
  editorId?: string;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_item, index) => items.slice(index * size, (index + 1) * size));
}

export async function searchEventPages(config: ZitadelConfig, secret: ZitadelSecret, input: EventSearch, max: number): Promise<{ events: ZitadelEvent[]; truncated: boolean }> {
  const groups = input.types?.length ? chunks(input.types, TYPES_AT_ONCE) : [undefined];
  const found = await Promise.all(
    groups.map(async (types) => {
      const events = new Map<string, ZitadelEvent>();
      let until = input.until;
      let more = true;
      while (more && events.size < max) {
        const limit = Math.min(PAGE, Math.max(1, max - events.size + 1));
        const page = await searchEvents(config, secret, { ...input, until, types, limit });
        const before = events.size;
        for (const event of page) events.set(`${event.aggregateId}/${event.sequence}/${event.type}`, event);
        more = page.length >= limit;
        if (!more || events.size === before) break;
        until = page[page.length - 1].at;
      }
      return { events: [...events.values()], more };
    }),
  );
  const events = found.flatMap((item) => item.events).sort((a, b) => b.at - a.at || b.sequence - a.sequence);
  return { events: events.slice(0, max), truncated: events.length > max || found.some((item) => item.more) };
}

export async function eventTypes(config: ZitadelConfig, secret: ZitadelSecret): Promise<string[]> {
  const answer = await zitadelApi<{ eventTypes?: { type?: string }[] }>(config, secret, '/admin/v1/events/types/_search', {});
  return (answer.eventTypes ?? []).map((item) => item.type ?? '').filter(Boolean);
}

export async function typesFor(config: ZitadelConfig, secret: ZitadelSecret, wanted: { group?: EventGroup; names?: string }): Promise<string[] | null> {
  const names = (wanted.names ?? '').split(/[\s,]+/).filter(Boolean);
  if (!wanted.group && names.every((name) => !name.includes('*'))) return names.length ? names : null;
  const known = await eventTypes(config, secret);
  const patterns = names.map((name) => new RegExp(`^${name.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`));
  return known.filter((type) => (!wanted.group || groupOfEvent(type) === wanted.group) && (!patterns.length || patterns.some((pattern) => pattern.test(type))));
}

export interface ZitadelUser {
  id: string;
  type: 'human' | 'machine';
  state: string;
  login: string;
  name: string;
  email: string;
  emailVerified: boolean | null;
  owner: string;
  createdAt: number | null;
  changedAt: number | null;
  passwordChangedAt: number | null;
}

interface RawUser {
  userId?: string;
  state?: string;
  username?: string;
  preferredLoginName?: string;
  details?: { creationDate?: string; changeDate?: string; resourceOwner?: string };
  human?: { profile?: { displayName?: string; givenName?: string; familyName?: string }; email?: { email?: string; isVerified?: boolean }; passwordChanged?: string };
  machine?: { name?: string; description?: string };
}

export function timeOf(value: string | undefined): number | null {
  const at = Date.parse(value ?? '');
  return Number.isFinite(at) && at > 0 ? at : null;
}

export function plainState(value: string | undefined, prefix: string): string {
  return (value ?? '').replace(new RegExp(`^${prefix}_`), '').toLowerCase();
}

export function userOf(raw: RawUser): ZitadelUser {
  const profile = raw.human?.profile;
  return {
    id: raw.userId ?? '',
    type: raw.machine ? 'machine' : 'human',
    state: plainState(raw.state, 'USER_STATE'),
    login: raw.preferredLoginName || raw.username || '',
    name: raw.machine ? (raw.machine.name ?? '') : profile?.displayName || [profile?.givenName, profile?.familyName].filter(Boolean).join(' '),
    email: raw.human?.email?.email ?? '',
    emailVerified: raw.human ? raw.human.email?.isVerified === true : null,
    owner: raw.details?.resourceOwner ?? '',
    createdAt: timeOf(raw.details?.creationDate),
    changedAt: timeOf(raw.details?.changeDate),
    passwordChangedAt: timeOf(raw.human?.passwordChanged),
  };
}

export interface UserSearch {
  text?: string;
  state?: string;
  type?: string;
  org?: string;
  ids?: readonly string[];
  limit: number;
}

export async function searchUsers(config: ZitadelConfig, secret: ZitadelSecret, search: UserSearch): Promise<{ users: ZitadelUser[]; total: number }> {
  const text = search.text?.trim();
  const method = 'TEXT_QUERY_METHOD_CONTAINS_IGNORE_CASE';
  const queries = [
    ...(text ? [{ orQuery: { queries: [{ loginNameQuery: { loginName: text, method } }, { displayNameQuery: { displayName: text, method } }, { emailQuery: { emailAddress: text, method } }] } }] : []),
    ...(search.state && search.state !== 'all' ? [{ stateQuery: { state: `USER_STATE_${search.state.toUpperCase()}` } }] : []),
    ...(search.type && search.type !== 'all' ? [{ typeQuery: { type: `TYPE_${search.type.toUpperCase()}` } }] : []),
    ...(search.org?.trim() ? [{ organizationIdQuery: { organizationId: search.org.trim() } }] : []),
    ...(search.ids?.length ? [{ inUserIdsQuery: { userIds: search.ids } }] : []),
  ];
  const answer = await zitadelApi<{ details?: { totalResult?: string }; result?: RawUser[] }>(config, secret, '/v2/users', { query: { limit: search.limit, asc: false }, sortingColumn: 'USER_FIELD_NAME_CREATION_DATE', ...(queries.length ? { queries } : {}) });
  return { users: (answer.result ?? []).map(userOf), total: totalOf(answer) };
}

export async function userNames(config: ZitadelConfig, secret: ZitadelSecret, ids: readonly string[]): Promise<Map<string, ZitadelUser>> {
  const wanted = [...new Set(ids.filter(Boolean))].slice(0, 300);
  const found = await Promise.all(chunks(wanted, 100).map((part) => searchUsers(config, secret, { ids: part, limit: 100 }).catch(() => ({ users: [] as ZitadelUser[], total: 0 }))));
  return new Map(found.flatMap((item) => item.users).map((user) => [user.id, user]));
}

export interface ZitadelToken {
  type: 'pat' | 'key';
  id: string;
  userId: string;
  owner: string;
  createdAt: number | null;
  expiresAt: number | null;
}

interface RawToken {
  id?: string;
  userId?: string;
  organizationId?: string;
  creationDate?: string;
  expirationDate?: string;
}

export async function searchTokens(config: ZitadelConfig, secret: ZitadelSecret, input: { userId?: string; limit: number }): Promise<ZitadelToken[]> {
  const body = { pagination: { limit: input.limit, asc: false }, ...(input.userId ? { filters: [{ userIdFilter: { id: input.userId } }] } : {}) };
  const read = async (type: ZitadelToken['type'], path: string) => {
    const answer = await zitadelApi<{ result?: RawToken[] }>(config, secret, path, body);
    return (answer.result ?? []).map((item): ZitadelToken => ({ type, id: item.id ?? '', userId: item.userId ?? '', owner: item.organizationId ?? '', createdAt: timeOf(item.creationDate), expiresAt: timeOf(item.expirationDate) }));
  };
  const [pats, keys] = await Promise.all([read('pat', '/v2/users/pats/search'), read('key', '/v2/users/keys/search')]);
  return [...pats, ...keys].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

export interface ZitadelAdmin {
  id: string;
  login: string;
  email: string;
  name: string;
  roles: string[];
  createdAt: number | null;
}

export async function listAdmins(config: ZitadelConfig, secret: ZitadelSecret, limit = 200): Promise<ZitadelAdmin[]> {
  const answer = await zitadelApi<{ result?: { userId?: string; roles?: string[]; preferredLoginName?: string; email?: string; firstName?: string; lastName?: string; displayName?: string; details?: { creationDate?: string } }[] }>(config, secret, '/admin/v1/members/_search', { query: { limit } });
  return (answer.result ?? []).map((item) => ({ id: item.userId ?? '', login: item.preferredLoginName ?? '', email: item.email ?? '', name: item.displayName || [item.firstName, item.lastName].filter(Boolean).join(' '), roles: item.roles ?? [], createdAt: timeOf(item.details?.creationDate) }));
}

export interface ZitadelApp {
  id: string;
  projectId: string;
  name: string;
  state: string;
  type: 'oidc' | 'api' | 'saml' | '';
  clientId: string;
  authMethod: string;
  grants: string[];
  redirects: string[];
  developmentMode: boolean;
  problems: string[];
}

interface RawApp {
  applicationId?: string;
  projectId?: string;
  name?: string;
  state?: string;
  oidcConfiguration?: { clientId?: string; authMethodType?: string; grantTypes?: string[]; redirectUris?: string[]; developmentMode?: boolean; complianceProblems?: { key?: string; localizedMessage?: string }[] };
  apiConfiguration?: { clientId?: string; authMethodType?: string };
  samlConfiguration?: { metadataUrl?: string };
}

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

export function appProblems(app: Pick<ZitadelApp, 'grants' | 'redirects' | 'developmentMode'>): string[] {
  const insecure = app.redirects.some((uri) => {
    try {
      const url = new URL(uri);
      return url.protocol === 'http:' && !LOCAL.test(url.hostname);
    } catch {
      return false;
    }
  });
  return [...(insecure ? ['http_redirect'] : []), ...(app.redirects.some((uri) => uri.includes('*')) ? ['wildcard_redirect'] : []), ...(app.grants.includes('implicit') ? ['implicit_flow'] : []), ...(app.developmentMode ? ['development_mode'] : [])];
}

export function appOf(raw: RawApp): ZitadelApp {
  const oidc = raw.oidcConfiguration;
  const base = {
    grants: (oidc ? (oidc.grantTypes?.length ? oidc.grantTypes : ['OIDC_GRANT_TYPE_AUTHORIZATION_CODE']) : []).map((grant) => plainState(grant, 'OIDC_GRANT_TYPE')),
    redirects: oidc?.redirectUris ?? [],
    developmentMode: oidc?.developmentMode === true,
  };
  return {
    id: raw.applicationId ?? '',
    projectId: raw.projectId ?? '',
    name: raw.name ?? '',
    state: plainState(raw.state, 'APPLICATION_STATE'),
    type: oidc ? 'oidc' : raw.apiConfiguration ? 'api' : raw.samlConfiguration ? 'saml' : '',
    clientId: oidc?.clientId ?? raw.apiConfiguration?.clientId ?? '',
    authMethod: oidc ? plainState(oidc.authMethodType || 'OIDC_AUTH_METHOD_TYPE_BASIC', 'OIDC_AUTH_METHOD_TYPE') : raw.apiConfiguration ? plainState(raw.apiConfiguration.authMethodType || 'API_AUTH_METHOD_TYPE_BASIC', 'API_AUTH_METHOD_TYPE') : '',
    ...base,
    problems: appProblems(base),
  };
}

export async function listApps(config: ZitadelConfig, secret: ZitadelSecret, input: { name?: string; project?: string; limit: number }): Promise<ZitadelApp[]> {
  const filters = [...(input.project ? [{ projectIdFilter: { projectId: input.project } }] : []), ...(input.name ? [{ nameFilter: { name: input.name, method: 'TEXT_FILTER_METHOD_CONTAINS_IGNORE_CASE' } }] : [])];
  const answer = await zitadelRpc<{ applications?: RawApp[] }>(config, secret, 'zitadel.application.v2.ApplicationService/ListApplications', { pagination: { limit: input.limit, asc: true }, ...(filters.length ? { filters } : {}) });
  return (answer.applications ?? []).map(appOf);
}

export interface ZitadelProject {
  id: string;
  name: string;
  owner: string;
  state: string;
  rolesInTokens: boolean;
  roleRequired: boolean;
  accessRequired: boolean;
  grantedTo: string;
  createdAt: number | null;
}

export async function listProjects(config: ZitadelConfig, secret: ZitadelSecret, input: { name?: string; org?: string; limit: number }): Promise<ZitadelProject[]> {
  const filters = [...(input.name ? [{ projectNameFilter: { projectName: input.name, method: 'TEXT_FILTER_METHOD_CONTAINS_IGNORE_CASE' } }] : []), ...(input.org ? [{ organizationIdFilter: { organizationId: input.org, type: 'OWNED' } }] : [])];
  const answer = await zitadelRpc<{ projects?: { projectId?: string; organizationId?: string; name?: string; state?: string; projectRoleAssertion?: boolean; authorizationRequired?: boolean; projectAccessRequired?: boolean; grantedOrganizationName?: string; creationDate?: string }[] }>(
    config,
    secret,
    'zitadel.project.v2.ProjectService/ListProjects',
    { pagination: { limit: input.limit, asc: true }, ...(filters.length ? { filters } : {}) },
  );
  return (answer.projects ?? []).map((item) => ({ id: item.projectId ?? '', name: item.name ?? '', owner: item.organizationId ?? '', state: plainState(item.state, 'PROJECT_STATE'), rolesInTokens: item.projectRoleAssertion === true, roleRequired: item.authorizationRequired === true, accessRequired: item.projectAccessRequired === true, grantedTo: item.grantedOrganizationName ?? '', createdAt: timeOf(item.creationDate) }));
}
