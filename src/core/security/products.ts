import type { ZitadelPolicies } from '../zitadel/derive';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable } from './checks';
import { listed } from './stores';
import type { VersionProduct } from './versions';
import { versionState } from './versions';

export interface ZitadelFacts {
  policies: ZitadelPolicies | null;
  admins: { login: string; roles: string[] }[] | null;
  tokens: { id: string; type: 'pat' | 'key'; expiresAt: number | null; createdAt: number | null }[] | null;
}

const YEAR_MS = 366 * 86_400_000;

export function zitadelOutcomes(facts: ZitadelFacts, now: number): CheckOutcome[] {
  const out: CheckOutcome[] = [];
  const { policies } = facts;
  if (!policies) out.push(skipped('security.zitadel.login', 'privilege'));
  else {
    const serious = [...(policies.forceMfa === false ? ['mfa'] : []), ...(policies.maxPasswordAttempts === 0 ? ['lockout'] : []), ...(policies.minPasswordLength !== null && policies.minPasswordLength < 8 ? ['passwordLength'] : [])];
    const mild = [...(policies.allowRegister ? ['register'] : []), ...(policies.ignoreUnknownUsernames === false ? ['usernames'] : []), ...(policies.impersonation ? ['impersonation'] : [])];
    out.push(serious.length || mild.length ? failed('security.zitadel.login', serious.length ? 'WARN' : 'INFO', { count: serious.length + mild.length }, { settings: [...serious, ...mild] }) : passed('security.zitadel.login'));
  }
  if (facts.admins === null) out.push(skipped('security.zitadel.admins', 'privilege'));
  else {
    const owners = facts.admins.filter((admin) => admin.roles.includes('IAM_OWNER'));
    out.push(owners.length > 3 ? failed('security.zitadel.admins', 'WARN', { count: owners.length, items: listed(owners.map((admin) => admin.login)) }, { owners: owners.length, managers: facts.admins.length }) : passed('security.zitadel.admins', { owners: owners.length, managers: facts.admins.length }));
  }
  if (facts.tokens === null) out.push(skipped('security.zitadel.tokens', 'privilege'));
  else {
    const endless = facts.tokens.filter((token) => token.expiresAt === null || token.expiresAt - now > 5 * YEAR_MS);
    out.push(endless.length ? failed('security.zitadel.tokens', 'WARN', { count: endless.length, total: facts.tokens.length }, { tokens: endless.slice(0, 50).map((token) => ({ type: token.type, id: token.id })) }) : passed('security.zitadel.tokens', { total: facts.tokens.length }));
  }
  return out;
}

const RATE_LIMIT = /\blimit_req(_zone)?\b|\brateLimit\b|\brate_limit\b|\bstick-table\b.*\bhttp_req_rate\b|\bhttp_req_rate\(|\benvoy\.filters\.http\.(local_)?ratelimit\b|\bmod_(evasive|ratelimit|qos)\b|\bQS_|"handler"\s*:\s*"rate_limit"/i;

export function rateLimitOutcome(files: readonly { text: string }[] | null): CheckOutcome {
  const key = 'security.proxy.rate_limit';
  if (files === null) return skipped(key, 'noConfig');
  if (!files.length) return skipped(key, 'noConfig');
  const lines = files.flatMap((file) => file.text.split('\n')).filter((line) => !/^\s*(#|\/\/)/.test(line));
  return lines.some((line) => RATE_LIMIT.test(line)) ? passed(key, { files: files.length }) : failed(key, 'INFO', { count: files.length }, { files: files.length });
}

export function versionOutcomes(product: VersionProduct | null, version: string | null, now: number): CheckOutcome[] {
  if (!product || !version) return [skipped('security.version.unsupported', product ? 'noVersion' : 'unknownProduct'), skipped('security.version.behind', product ? 'noVersion' : 'unknownProduct')];
  const state = versionState(product, version, now);
  if (!state) return [skipped('security.version.unsupported', 'noVersion'), skipped('security.version.behind', 'noVersion')];
  const evidence = { product, version, line: state.line, until: state.until, latest: state.latest, newest: state.newest };
  const out: CheckOutcome[] = [];
  if (state.supported === false) out.push(failed('security.version.unsupported', 'WARN', { product: `msg:scan.product.${product}`, version, line: state.line, until: state.until ?? 'msg:scan.version.ended', newest: state.newest }, evidence));
  else if (state.supported === null) out.push(skipped('security.version.unsupported', 'unknownVersion'));
  else out.push(passed('security.version.unsupported', evidence));
  if (state.supported === null || state.latest === null) out.push(skipped('security.version.behind', 'unknownVersion'));
  else out.push(state.behind ? failed('security.version.behind', 'INFO', { product: `msg:scan.product.${product}`, version, latest: state.latest }, evidence) : passed('security.version.behind', evidence));
  return out;
}

export interface AdminFacts {
  address: string;
  outside: boolean | null;
  guarded: boolean;
  answers: boolean | null;
  controls: boolean;
}

export function adminOutcome(facts: AdminFacts): CheckOutcome {
  const key = 'security.admin.open';
  const evidence = { address: facts.address, guarded: facts.guarded, answersAnyone: facts.answers };
  if (facts.answers === null) return facts.outside && !facts.guarded ? unreadable(key, 'unreachable') : skipped(key, 'unreadable');
  if (!facts.answers || facts.outside === false || facts.guarded) return passed(key, evidence);
  if (facts.outside === null) return skipped(key, 'unresolved');
  return failed(key, facts.controls ? 'CRIT' : 'WARN', { address: facts.address }, evidence);
}

export function publicRunOutcome(facts: { ingressAll: boolean; anyone: boolean | null }): CheckOutcome {
  const key = 'security.run.public';
  const evidence = { ingressAll: facts.ingressAll, anyone: facts.anyone };
  if (facts.anyone === null) return skipped(key, 'privilege');
  return facts.ingressAll && facts.anyone ? failed(key, 'WARN', {}, evidence) : passed(key, evidence);
}

export function backupOutcome(state: string, lastSuccess: number | null, now: number): CheckOutcome {
  const key = 'security.backup.missing';
  if (state === 'ok') return passed(key, { lastSuccess });
  if (state === 'waiting') return skipped(key, 'firstBackup');
  const days = lastSuccess === null ? null : Math.floor((now - lastSuccess) / 86_400_000);
  return failed(key, 'WARN', { state: `msg:scan.backup.${state}` }, { state, lastSuccess, days });
}
