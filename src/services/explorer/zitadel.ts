import { describeError } from '@/core/format/errors';
import type { ExplorerResult } from '@/core/explorer/catalog';
import { parsePrometheus } from '@/core/metrics/prometheus';
import type { ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import { isZitadelMetric } from '@/core/zitadel/derive';
import type { EventGroup, ZitadelEvent } from '@/core/zitadel/events';
import { AUDIT_EVENTS, EVENT_GROUPS, eventIp, groupOfEvent, LOGIN_EVENTS, severityOfEvent } from '@/core/zitadel/events';
import type { Reachable } from '@/services/hosts/access';
import { zitadelApi, zitadelGet } from '@/services/zitadel/client';
import { listAdmins, listApps, listProjects, plainState, searchEventPages, searchTokens, searchUsers, timeOf, typesFor, userNames } from '@/services/zitadel/directory';
import { instanceOf, listFailures, listViews, readCounts } from '@/services/zitadel/monitor';

const PAGES_MAX = 5_000;

function since(params: Record<string, string>): number {
  return Date.now() - Number(params.minutes ?? 60) * 60_000;
}

const METHODS: readonly [RegExp, string][] = [
  [/passwordless|webAuthN/, 'passkey'],
  [/externallogin|intent/, 'identity provider'],
  [/otp\.sms/, 'sms code'],
  [/otp\.email/, 'email code'],
  [/otp/, 'authenticator'],
  [/u2f/, 'security key'],
  [/recoverycode/, 'recovery code'],
  [/password/, 'password'],
];

export function loginMethod(type: string): string {
  return METHODS.find(([pattern]) => pattern.test(type))?.[1] ?? '';
}

export function loginResult(type: string): 'ok' | 'failed' | 'locked' {
  return type === 'user.locked' ? 'locked' : /failed|reused/.test(type) ? 'failed' : 'ok';
}

function agentOf(event: ZitadelEvent): string {
  const payload = event.payload as { userAgent?: unknown; user_agent?: { description?: unknown }; browserInfo?: { userAgent?: unknown } } | null;
  const value = payload?.browserInfo?.userAgent ?? payload?.user_agent?.description ?? payload?.userAgent;
  return typeof value === 'string' ? value : '';
}

const EVENT_COLUMNS = [{ key: 'time', unit: 'time' as const }, { key: 'event', unit: 'code' as const }, { key: 'label' }, { key: 'severity' }, { key: 'object_type' }, { key: 'object_id', unit: 'code' as const }, { key: 'by' }, { key: 'by_id', unit: 'code' as const }, { key: 'owner', unit: 'code' as const }, { key: 'ip', unit: 'code' as const }, { key: 'payload', unit: 'code' as const }];

function eventRow(event: ZitadelEvent): Record<string, unknown> {
  return { time: event.at, event: event.type, label: event.label, severity: severityOfEvent(event.type), object_type: event.aggregateType, object_id: event.aggregateId, by: event.editorName, by_id: event.editorId, owner: event.owner, ip: eventIp(event), payload: event.payload };
}

async function optional<T>(work: Promise<T>): Promise<T | { error: string }> {
  try {
    return await work;
  } catch (error) {
    return { error: describeError(error) };
  }
}

interface RawProvider {
  id?: string;
  name?: string;
  state?: string;
  type?: string;
  owner?: string;
  details?: { creationDate?: string; changeDate?: string };
  config?: { options?: Record<string, unknown>; oidc?: { issuer?: string }; oauth?: { authorizationEndpoint?: string }; ldap?: { servers?: string[]; startTls?: boolean }; azureAd?: { tenant?: Record<string, unknown> }; gitlabSelfHosted?: { issuer?: string }; githubEs?: { authorizationEndpoint?: string }; saml?: { binding?: string } };
}

interface RawSession {
  id?: string;
  creationDate?: string;
  changeDate?: string;
  expirationDate?: string;
  factors?: Record<string, { verifiedAt?: string; id?: string; loginName?: string; displayName?: string } | undefined>;
  userAgent?: { ip?: string; description?: string };
}

export async function zitadelQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const config = target.config as ZitadelConfig;
  const secret = target.secret as ZitadelSecret;
  const limit = Number(params.limit ?? 100);
  switch (id) {
    case 'zt.instance': {
      const [instance, counts, trusted, features] = await Promise.all([
        instanceOf(config, secret),
        readCounts(config, secret),
        optional(zitadelApi<{ result?: { domain?: string }[] }>(config, secret, '/admin/v1/trusted_domains/_search', {}).then((answer) => (answer.result ?? []).map((item) => item.domain))),
        optional(zitadelApi<Record<string, unknown>>(config, secret, '/v2/features/instance')),
      ]);
      return { type: 'json', value: { ...instance, counts: counts.counts, ...(counts.errors.length ? { countErrors: counts.errors } : {}), trustedDomains: trusted, features } };
    }
    case 'zt.policies': {
      const policy = (path: string) => optional(zitadelApi<{ policy?: unknown }>(config, secret, path).then((answer) => answer.policy ?? answer));
      const list = (path: string) => optional(zitadelApi<{ result?: unknown[] }>(config, secret, path, {}).then((answer) => answer.result ?? []));
      const [login, secondFactors, multiFactors, idps, lockout, complexity, age, security, domain, privacy, smtp] = await Promise.all([
        policy('/admin/v1/policies/login'),
        list('/admin/v1/policies/login/second_factors/_search'),
        list('/admin/v1/policies/login/multi_factors/_search'),
        list('/admin/v1/policies/login/idps/_search'),
        policy('/admin/v1/policies/lockout'),
        policy('/admin/v1/policies/password/complexity'),
        policy('/admin/v1/policies/password/age'),
        policy('/admin/v1/policies/security'),
        policy('/admin/v1/policies/domain'),
        policy('/admin/v1/policies/privacy'),
        optional(zitadelApi<{ smtpConfig?: { host?: string; tls?: boolean; senderAddress?: string; senderName?: string; state?: string } }>(config, secret, '/admin/v1/smtp').then(({ smtpConfig }) => (smtpConfig ? { host: smtpConfig.host, tls: smtpConfig.tls === true, senderAddress: smtpConfig.senderAddress, senderName: smtpConfig.senderName, state: smtpConfig.state } : null))),
      ]);
      return { type: 'json', value: { login, secondFactors, multiFactors, identityProviders: idps, lockout, passwordComplexity: complexity, passwordAge: age, security, domain, privacy, smtp }, note: 'explorer.note.zitadelPolicies' };
    }
    case 'zt.metrics': {
      const answer = await zitadelGet(config, secret, '/debug/metrics');
      if (answer.status !== 200) throw new Error(`/debug/metrics answered ${answer.status}`);
      const needle = params.name?.trim().toLowerCase() ?? '';
      const samples = parsePrometheus(answer.body, needle ? (name) => name.toLowerCase().includes(needle) : isZitadelMetric);
      return {
        type: 'table',
        columns: [{ key: 'name', unit: 'code' }, { key: 'labels', unit: 'code' }, { key: 'value', unit: 'number' }],
        rows: samples.slice(0, limit).map((sample) => ({ name: sample.name, labels: Object.entries(sample.labels).map(([key, value]) => `${key}=${value}`).join(' '), value: sample.value })),
        truncated: samples.length > limit,
      };
    }
    case 'zt.orgs': {
      const name = params.name?.trim();
      const answer = await zitadelApi<{ result?: { id?: string; name?: string; state?: string; primaryDomain?: string; details?: { creationDate?: string; changeDate?: string } }[] }>(config, secret, '/admin/v1/orgs/_search', { query: { limit, asc: true }, ...(name ? { queries: [{ nameQuery: { name, method: 'TEXT_QUERY_METHOD_CONTAINS_IGNORE_CASE' } }] } : {}) });
      const rows = answer.result ?? [];
      return { type: 'table', columns: [{ key: 'id', unit: 'code' }, { key: 'name' }, { key: 'state' }, { key: 'primary_domain', unit: 'code' }, { key: 'created', unit: 'time' }, { key: 'changed', unit: 'time' }], rows: rows.map((org) => ({ id: org.id, name: org.name, state: plainState(org.state, 'ORG_STATE'), primary_domain: org.primaryDomain, created: timeOf(org.details?.creationDate), changed: timeOf(org.details?.changeDate) })), truncated: rows.length >= limit };
    }
    case 'zt.projects': {
      const rows = await listProjects(config, secret, { name: params.name?.trim(), org: params.org?.trim(), limit });
      return { type: 'table', columns: [{ key: 'id', unit: 'code' }, { key: 'name' }, { key: 'state' }, { key: 'owner', unit: 'code' }, { key: 'roles_in_tokens', unit: 'bool' }, { key: 'role_required', unit: 'bool' }, { key: 'access_required', unit: 'bool' }, { key: 'granted_to' }, { key: 'created', unit: 'time' }], rows: rows.map((item) => ({ id: item.id, name: item.name, state: item.state, owner: item.owner, roles_in_tokens: item.rolesInTokens, role_required: item.roleRequired, access_required: item.accessRequired, granted_to: item.grantedTo, created: item.createdAt })), truncated: rows.length >= limit };
    }
    case 'zt.apps': {
      const rows = await listApps(config, secret, { name: params.name?.trim(), project: params.project?.trim(), limit });
      return { type: 'table', columns: [{ key: 'name' }, { key: 'type' }, { key: 'state' }, { key: 'problems', unit: 'code' }, { key: 'auth_method', unit: 'code' }, { key: 'grants', unit: 'code' }, { key: 'redirects', unit: 'code' }, { key: 'client_id', unit: 'code' }, { key: 'id', unit: 'code' }, { key: 'project_id', unit: 'code' }], rows: rows.map((app) => ({ name: app.name, type: app.type, state: app.state, problems: app.problems.join(', '), auth_method: app.authMethod, grants: app.grants.join(', '), redirects: app.redirects.join(' '), client_id: app.clientId, id: app.id, project_id: app.projectId })), truncated: rows.length >= limit, note: 'explorer.note.zitadelApps' };
    }
    case 'zt.idps': {
      const answer = await zitadelApi<{ result?: RawProvider[] }>(config, secret, '/admin/v1/idps/templates/_search', { query: { limit: 200, asc: true } });
      return {
        type: 'table',
        columns: [{ key: 'name' }, { key: 'type' }, { key: 'state' }, { key: 'owner' }, { key: 'address', unit: 'code' }, { key: 'auto_creation', unit: 'bool' }, { key: 'auto_update', unit: 'bool' }, { key: 'linking', unit: 'bool' }, { key: 'id', unit: 'code' }, { key: 'created', unit: 'time' }],
        rows: (answer.result ?? []).map((item) => {
          const own = item.config;
          return { name: item.name, type: plainState(item.type, 'PROVIDER_TYPE'), state: plainState(item.state, 'IDP_STATE'), owner: plainState(item.owner, 'IDP_OWNER_TYPE'), address: own?.oidc?.issuer ?? own?.oauth?.authorizationEndpoint ?? own?.gitlabSelfHosted?.issuer ?? own?.githubEs?.authorizationEndpoint ?? own?.ldap?.servers?.join(' ') ?? '', auto_creation: own?.options?.isAutoCreation === true, auto_update: own?.options?.isAutoUpdate === true, linking: own?.options?.isLinkingAllowed === true, id: item.id, created: timeOf(item.details?.creationDate) };
        }),
      };
    }
    case 'zt.users': {
      const { users, total } = await searchUsers(config, secret, { text: params.name, state: params.state, type: params.type, org: params.org, limit });
      return { type: 'table', columns: [{ key: 'login', unit: 'code' }, { key: 'name' }, { key: 'type' }, { key: 'state' }, { key: 'email' }, { key: 'email_verified', unit: 'bool' }, { key: 'password_changed', unit: 'time' }, { key: 'created', unit: 'time' }, { key: 'changed', unit: 'time' }, { key: 'org', unit: 'code' }, { key: 'id', unit: 'code' }], rows: users.map((user) => ({ login: user.login, name: user.name, type: user.type, state: user.state, email: user.email, email_verified: user.emailVerified, password_changed: user.passwordChangedAt, created: user.createdAt, changed: user.changedAt, org: user.owner, id: user.id })), truncated: total > users.length };
    }
    case 'zt.user': {
      const user = params.user.trim();
      const path = encodeURIComponent(user);
      const [found, methods, tokens, sessions, events] = await Promise.all([
        zitadelApi<{ user?: Record<string, unknown> }>(config, secret, `/v2/users/${path}`),
        optional(zitadelApi<{ authMethodTypes?: string[] }>(config, secret, `/v2/users/${path}/authentication_methods`).then((answer) => (answer.authMethodTypes ?? []).map((method) => plainState(method, 'AUTHENTICATION_METHOD_TYPE')))),
        optional(searchTokens(config, secret, { userId: user, limit: 100 }).then((items) => items.map((item) => ({ type: item.type, id: item.id, created: item.createdAt && new Date(item.createdAt).toISOString(), expires: item.expiresAt && new Date(item.expiresAt).toISOString() })))),
        optional(zitadelApi<{ details?: { totalResult?: string } }>(config, secret, '/v2/sessions/search', { query: { limit: 1 }, queries: [{ userIdQuery: { id: user } }] }).then((answer) => Number(answer.details?.totalResult ?? 0))),
        optional(searchEventPages(config, secret, { aggregateId: user }, 50).then(({ events: items }) => items.map((event) => ({ time: new Date(event.at).toISOString(), event: event.type, by: event.editorName || event.editorId, ip: eventIp(event) || undefined })))),
      ]);
      return { type: 'json', value: { user: found.user, signInMethods: methods, tokensAndKeys: tokens, sessions, latestEvents: events } };
    }
    case 'zt.admins': {
      const rows = await listAdmins(config, secret, limit);
      return { type: 'table', columns: [{ key: 'login', unit: 'code' }, { key: 'name' }, { key: 'email' }, { key: 'roles', unit: 'code' }, { key: 'since', unit: 'time' }, { key: 'id', unit: 'code' }], rows: rows.map((item) => ({ login: item.login, name: item.name, email: item.email, roles: item.roles.join(', '), since: item.createdAt, id: item.id })), truncated: rows.length >= limit };
    }
    case 'zt.tokens': {
      const tokens = await searchTokens(config, secret, { limit });
      const names = await userNames(config, secret, tokens.map((item) => item.userId));
      const now = Date.now();
      return { type: 'table', columns: [{ key: 'type' }, { key: 'user', unit: 'code' }, { key: 'created', unit: 'time' }, { key: 'expires', unit: 'time' }, { key: 'days_left', unit: 'number' }, { key: 'user_id', unit: 'code' }, { key: 'id', unit: 'code' }], rows: tokens.map((item) => ({ type: item.type, user: names.get(item.userId)?.login ?? '', created: item.createdAt, expires: item.expiresAt, days_left: item.expiresAt === null ? null : Math.floor((item.expiresAt - now) / 86_400_000), user_id: item.userId, id: item.id })), truncated: tokens.length >= limit, note: 'explorer.note.zitadelTokens' };
    }
    case 'zt.sessions': {
      const user = params.user?.trim();
      const answer = await zitadelApi<{ details?: { totalResult?: string }; sessions?: RawSession[] }>(config, secret, '/v2/sessions/search', { query: { limit, asc: false }, sortingColumn: 'SESSION_FIELD_NAME_CREATION_DATE', ...(user ? { queries: [{ userIdQuery: { id: user } }] } : {}) });
      const sessions = answer.sessions ?? [];
      return {
        type: 'table',
        columns: [{ key: 'user', unit: 'code' }, { key: 'name' }, { key: 'verified_with' }, { key: 'created', unit: 'time' }, { key: 'changed', unit: 'time' }, { key: 'expires', unit: 'time' }, { key: 'ip', unit: 'code' }, { key: 'agent' }, { key: 'user_id', unit: 'code' }, { key: 'id', unit: 'code' }],
        rows: sessions.map((session) => ({ user: session.factors?.user?.loginName ?? '', name: session.factors?.user?.displayName ?? '', verified_with: Object.entries(session.factors ?? {}).filter(([key, factor]) => key !== 'user' && factor?.verifiedAt).map(([key]) => key).join(', '), created: timeOf(session.creationDate), changed: timeOf(session.changeDate), expires: timeOf(session.expirationDate), ip: session.userAgent?.ip ?? '', agent: session.userAgent?.description ?? '', user_id: session.factors?.user?.id ?? '', id: session.id })),
        truncated: Number(answer.details?.totalResult ?? 0) > sessions.length,
      };
    }
    case 'zt.logins': {
      const types = LOGIN_EVENTS.filter((type) => !params.result || params.result === 'all' || (params.result === 'ok') === (loginResult(type) === 'ok'));
      const { events, truncated } = await searchEventPages(config, secret, { since: since(params), types, ...(params.user?.trim() ? { aggregateId: params.user.trim() } : {}) }, limit);
      const names = await userNames(config, secret, events.filter((event) => event.aggregateType === 'user').map((event) => event.aggregateId));
      return {
        type: 'table',
        columns: [{ key: 'time', unit: 'time' }, { key: 'result' }, { key: 'method' }, { key: 'user', unit: 'code' }, { key: 'ip', unit: 'code' }, { key: 'agent' }, { key: 'user_id', unit: 'code' }, { key: 'event', unit: 'code' }],
        rows: events.map((event) => ({ time: event.at, result: loginResult(event.type), method: loginMethod(event.type), user: names.get(event.aggregateId)?.login ?? '', ip: eventIp(event), agent: agentOf(event), user_id: event.aggregateType === 'user' ? event.aggregateId : '', event: event.type })),
        truncated,
      };
    }
    case 'zt.login_users': {
      const { events, truncated } = await searchEventPages(config, secret, { since: since(params), types: LOGIN_EVENTS.filter((type) => type.startsWith('user.')) }, PAGES_MAX);
      const rows = new Map<string, { failed: number; ok: number; locked: number; last: number; ips: Set<string> }>();
      for (const event of events) {
        const row = rows.get(event.aggregateId) ?? { failed: 0, ok: 0, locked: 0, last: 0, ips: new Set<string>() };
        row[loginResult(event.type)] += 1;
        row.last = Math.max(row.last, event.at);
        const ip = eventIp(event);
        if (ip) row.ips.add(ip);
        rows.set(event.aggregateId, row);
      }
      const sorted = [...rows].sort((a, b) => b[1].failed - a[1].failed || b[1].ok - a[1].ok).slice(0, limit);
      const names = await userNames(config, secret, sorted.map(([user]) => user));
      return {
        type: 'table',
        columns: [{ key: 'user', unit: 'code' }, { key: 'failed', unit: 'number' }, { key: 'ok', unit: 'number' }, { key: 'locked', unit: 'number' }, { key: 'state' }, { key: 'ips', unit: 'code' }, { key: 'last', unit: 'time' }, { key: 'user_id', unit: 'code' }],
        rows: sorted.map(([user, row]) => ({ user: names.get(user)?.login ?? '', failed: row.failed, ok: row.ok, locked: row.locked, state: names.get(user)?.state ?? '', ips: [...row.ips].slice(0, 5).join(' '), last: row.last, user_id: user })),
        truncated: truncated || rows.size > limit,
      };
    }
    case 'zt.audit': {
      const { events, truncated } = await searchEventPages(config, secret, { since: since(params), types: AUDIT_EVENTS, editorId: params.user?.trim() || undefined }, limit);
      return { type: 'table', columns: EVENT_COLUMNS, rows: events.map(eventRow), truncated };
    }
    case 'zt.events': {
      const group = EVENT_GROUPS.includes(params.group as EventGroup) ? (params.group as EventGroup) : undefined;
      const types = await typesFor(config, secret, { group, names: params.event });
      if (types && !types.length) return { type: 'table', columns: EVENT_COLUMNS, rows: [], note: 'explorer.note.noEventType' };
      const { events, truncated } = await searchEventPages(config, secret, { since: since(params), types: types ?? undefined, aggregateId: params.aggregate?.trim() || undefined, editorId: params.user?.trim() || undefined }, limit);
      return { type: 'table', columns: EVENT_COLUMNS, rows: events.map(eventRow), truncated };
    }
    case 'zt.object': {
      const { events, truncated } = await searchEventPages(config, secret, { aggregateId: params.aggregate.trim() }, limit);
      return { type: 'table', columns: EVENT_COLUMNS, rows: events.map(eventRow), truncated };
    }
    case 'zt.event_types': {
      const { events, truncated } = await searchEventPages(config, secret, { since: since(params) }, PAGES_MAX);
      const rows = new Map<string, { label: string; count: number; objects: Set<string>; first: number; last: number }>();
      for (const event of events) {
        const row = rows.get(event.type) ?? { label: event.label, count: 0, objects: new Set<string>(), first: event.at, last: event.at };
        row.count += 1;
        row.objects.add(event.aggregateId);
        row.first = Math.min(row.first, event.at);
        row.last = Math.max(row.last, event.at);
        rows.set(event.type, row);
      }
      return { type: 'table', columns: [{ key: 'event', unit: 'code' }, { key: 'label' }, { key: 'group' }, { key: 'count', unit: 'number' }, { key: 'objects', unit: 'number' }, { key: 'first', unit: 'time' }, { key: 'last', unit: 'time' }], rows: [...rows].sort((a, b) => b[1].count - a[1].count).map(([event, row]) => ({ event, label: row.label, group: groupOfEvent(event), count: row.count, objects: row.objects.size, first: row.first, last: row.last })), truncated };
    }
    case 'zt.views': {
      const views = await listViews(config, secret);
      return { type: 'table', columns: [{ key: 'projection', unit: 'code' }, { key: 'database' }, { key: 'last_event', unit: 'time' }, { key: 'last_run', unit: 'time' }, { key: 'sequence', unit: 'number' }], rows: views.sort((a, b) => a.name.localeCompare(b.name)).map((view) => ({ projection: view.name, database: view.database, last_event: view.eventAt, last_run: view.runAt, sequence: view.sequence })), note: 'explorer.note.zitadelViews' };
    }
    case 'zt.failed': {
      const failures = await listFailures(config, secret);
      return { type: 'table', columns: [{ key: 'projection', unit: 'code' }, { key: 'failures', unit: 'number' }, { key: 'last', unit: 'time' }, { key: 'error', unit: 'code' }, { key: 'sequence', unit: 'number' }, { key: 'database' }], rows: failures.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)).map((item) => ({ projection: item.name, failures: item.count, last: item.lastAt, error: item.message, sequence: item.sequence, database: item.database })), note: 'explorer.note.zitadelFailed' };
    }
    default:
      throw new Error(`Unknown ZITADEL query ${id}`);
  }
}
