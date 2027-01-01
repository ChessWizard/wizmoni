import type { GcpBinding, GcpPolicy, GcpSqlInstance, OrgPolicy } from '@/core/cloudsec/gcp';
import { isWorldRange } from '@/core/security/ports';
import { decryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GcpError, gcpFetch } from '@/services/gcp/auth';
import { firewallRule, patchFirewall } from '@/services/gcp/firewall';
import { projectPolicy } from '@/services/gcp/security';
import { API_KEYS, CONTAINER, IAM, ORG_POLICY, RECOMMENDER, SCC } from '../gcp';
import type { Kept, Mender, RepairContext } from './model';
import { gone, own } from './model';

const part = encodeURIComponent;
const root = ({ scope }: RepairContext): string => `projects/${part(scope.account)}`;
const send = <T = unknown,>(context: RepairContext, url: string, method: string, body?: unknown): Promise<T> => gcpFetch<T>(context.credentialId, url, { method, body, quotaProject: context.scope.account, timeoutMs: 60_000 });

interface StoredKey {
  client_email?: string;
  private_key_id?: string;
}

/** The accounts this project's own connections sign in with: a repair that shuts one of them out would leave wizmoni blind. */
async function ownKeys(projectId: string): Promise<StoredKey[]> {
  const rows = await prisma.credential.findMany({ where: { projectId, kind: 'gcp-service-account' }, select: { secret: true } });
  return rows.flatMap((row) => decryptJson<StoredKey>(row.secret) ?? []);
}

async function refuseOwnAccount(projectId: string, member: string): Promise<void> {
  const email = member.replace(/^serviceAccount:/, '');
  if ((await ownKeys(projectId)).some((key) => key.client_email === email)) throw own(email);
}

const sameBinding = (binding: GcpBinding, role: string, condition: string): boolean => binding.role === role && (binding.condition?.expression ?? '') === condition;

/** Reads the policy, changes it and writes it back; its etag makes Google refuse the change when somebody else was faster. */
async function changePolicy(context: RepairContext, change: (bindings: GcpBinding[]) => GcpBinding[]): Promise<void> {
  const policy = (await projectPolicy(context.credentialId, context.scope.account)) as GcpPolicy;
  const bindings = change((policy.bindings ?? []).map((binding) => ({ ...binding, members: [...(binding.members ?? [])] }))).filter((binding) => binding.members?.length);
  await send(context, `https://cloudresourcemanager.googleapis.com/v1/${root(context)}:setIamPolicy`, 'POST', { policy: { bindings, etag: policy.etag, version: 3 }, updateMask: 'bindings,etag,version' });
}

function withMember(bindings: GcpBinding[], role: string, member: string, condition: GcpBinding['condition']): GcpBinding[] {
  const known = bindings.find((binding) => sameBinding(binding, role, condition?.expression ?? ''));
  if (known) known.members = [...new Set([...(known.members ?? []), member])];
  else bindings.push({ role, members: [member], ...(condition ? { condition } : {}) });
  return bindings;
}

async function takeRole(context: RepairContext, { role, member, condition = '' }: Record<string, string>, instead: readonly string[]): Promise<Kept> {
  await refuseOwnAccount(context.projectId, member);
  let kept: Kept | null = null;
  await changePolicy(context, (bindings) => {
    const binding = bindings.find((item) => sameBinding(item, role, condition) && item.members?.includes(member));
    if (!binding) throw gone(`${member} · ${role}`);
    const added = instead.filter((other) => !bindings.some((item) => sameBinding(item, other, '') && item.members?.includes(member)));
    kept = { condition: binding.condition ?? null, added };
    binding.members = (binding.members ?? []).filter((item) => item !== member);
    return added.reduce((list, other) => withMember(list, other, member, undefined), bindings);
  });
  return kept ?? {};
}

async function giveRole(context: RepairContext, { role, member }: Record<string, string>, { condition, added }: Kept): Promise<void> {
  await changePolicy(context, (bindings) => {
    for (const binding of bindings) if (Array.isArray(added) && added.includes(binding.role) && !binding.condition) binding.members = (binding.members ?? []).filter((item) => item !== member);
    return withMember(bindings, role, member, (condition as GcpBinding['condition'] | null) ?? undefined);
  });
}

const accountUrl = (context: RepairContext, account: string): string => `${IAM}/${root(context)}/serviceAccounts/${part(account)}`;
const sqlUrl = (context: RepairContext, instance: string): string => `https://sqladmin.googleapis.com/v1/${root(context)}/instances/${part(instance)}`;

/** Changes some settings of a Cloud SQL instance and keeps what they were. */
function sqlChange(read: (settings: NonNullable<GcpSqlInstance['settings']>) => Kept, wanted: (settings: NonNullable<GcpSqlInstance['settings']>) => object): Mender {
  const patch = (context: RepairContext, instance: string, settings: object) => send(context, sqlUrl(context, instance), 'PATCH', { settings });
  return {
    async apply(context, { instance }) {
      const { settings = {} } = await send<GcpSqlInstance>(context, sqlUrl(context, instance), 'GET');
      await patch(context, instance, { settingsVersion: settings.settingsVersion, ...wanted(settings) });
      return read(settings);
    },
    undo: async (context, { instance }, kept) => {
      await patch(context, instance, kept);
    },
  };
}

async function ownPolicy(context: RepairContext, guard: string): Promise<OrgPolicy | null> {
  try {
    return await send<OrgPolicy>(context, `${ORG_POLICY}/${root(context)}/policies/${part(guard)}`, 'GET');
  } catch (error) {
    if (error instanceof GcpError && error.status === 404) return null;
    throw error;
  }
}

const findingChange = (action: string, body: object, back: object): Mender => ({
  apply: async (context, { finding }) => {
    await send(context, `${SCC}/${finding}:${action}`, 'POST', body);
    return {};
  },
  undo: async (context, { finding }) => {
    await send(context, `${SCC}/${finding}:${action}`, 'POST', back);
  },
});

export const GCP_MENDERS = {
  'gcp.firewall.narrow': {
    async apply(context, { rule }, sources) {
      const present = await firewallRule(context.credentialId, context.scope.account, rule);
      if (!present) throw gone(rule);
      await patchFirewall(context.credentialId, context.scope.account, rule, { sourceRanges: [...new Set([...(present.sourceRanges ?? []).filter((range) => !isWorldRange(range)), ...sources])] });
      return { sourceRanges: present.sourceRanges ?? [] };
    },
    undo: (context, { rule }, kept) => patchFirewall(context.credentialId, context.scope.account, rule, { sourceRanges: kept.sourceRanges as string[] }),
  },
  'gcp.firewall.disable': {
    async apply(context, { rule }) {
      if (!(await firewallRule(context.credentialId, context.scope.account, rule))) throw gone(rule);
      await patchFirewall(context.credentialId, context.scope.account, rule, { disabled: true });
      return {};
    },
    undo: (context, { rule }) => patchFirewall(context.credentialId, context.scope.account, rule, { disabled: false }),
  },
  'gcp.iam.remove': { apply: (context, args) => takeRole(context, args, []), undo: giveRole },
  'gcp.iam.replace': {
    async apply(context, args) {
      const kept = await takeRole(context, args, args.instead ? args.instead.split(',') : []);
      if (args.advice) await send(context, `${RECOMMENDER}/${args.advice}:markSucceeded`, 'POST', { etag: args.etag, stateMetadata: {} }).catch(() => undefined);
      return kept;
    },
    undo: giveRole,
  },
  'gcp.key.disable': {
    async apply(context, { account, key }) {
      if ((await ownKeys(context.projectId)).some((item) => item.private_key_id === key)) throw own(account);
      await send(context, `${accountUrl(context, account)}/keys/${part(key)}:disable`, 'POST', {});
      return {};
    },
    undo: async (context, { account, key }) => {
      await send(context, `${accountUrl(context, account)}/keys/${part(key)}:enable`, 'POST', {});
    },
  },
  'gcp.key.delete': {
    async apply(context, { account, key }) {
      const url = `${accountUrl(context, account)}/keys/${part(key)}`;
      const present = await send<{ disabled?: boolean }>(context, url, 'GET');
      if (!present.disabled) throw gone(account);
      await send(context, url, 'DELETE');
      return {};
    },
  },
  'gcp.account.disable': {
    async apply(context, { account }) {
      await refuseOwnAccount(context.projectId, account);
      await send(context, `${accountUrl(context, account)}:disable`, 'POST', {});
      return {};
    },
    undo: async (context, { account }) => {
      await send(context, `${accountUrl(context, account)}:enable`, 'POST', {});
    },
  },
  'gcp.apikey.delete': {
    async apply(context, { key }) {
      await send(context, `${API_KEYS}/${root(context)}/locations/global/keys/${part(key)}`, 'DELETE');
      return {};
    },
    undo: async (context, { key }) => {
      await send(context, `${API_KEYS}/${root(context)}/locations/global/keys/${part(key)}:undelete`, 'POST', {});
    },
  },
  'gcp.bucket.prevent': {
    async apply(context, { bucket }) {
      const url = `https://storage.googleapis.com/storage/v1/b/${part(bucket)}`;
      const present = await send<{ iamConfiguration?: { publicAccessPrevention?: string } }>(context, `${url}?fields=iamConfiguration`, 'GET');
      await send(context, url, 'PATCH', { iamConfiguration: { publicAccessPrevention: 'enforced' } });
      return { prevention: present.iamConfiguration?.publicAccessPrevention ?? 'inherited' };
    },
    undo: async (context, { bucket }, kept) => {
      await send(context, `https://storage.googleapis.com/storage/v1/b/${part(bucket)}`, 'PATCH', { iamConfiguration: { publicAccessPrevention: kept.prevention } });
    },
  },
  'gcp.sql.close': sqlChange(
    (settings) => ({ ipConfiguration: { authorizedNetworks: settings.ipConfiguration?.authorizedNetworks ?? [] } }),
    (settings) => ({ ipConfiguration: { authorizedNetworks: (settings.ipConfiguration?.authorizedNetworks ?? []).filter((item) => !isWorldRange(item.value ?? '')) } }),
  ),
  'gcp.sql.tls': sqlChange(
    (settings) => ({ ipConfiguration: { sslMode: settings.ipConfiguration?.sslMode ?? 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' } }),
    () => ({ ipConfiguration: { sslMode: 'ENCRYPTED_ONLY' } }),
  ),
  'gcp.sql.backups': sqlChange(
    () => ({ backupConfiguration: { enabled: false } }),
    () => ({ backupConfiguration: { enabled: true, startTime: '03:00' } }),
  ),
  'gcp.sql.protect': sqlChange(
    () => ({ deletionProtectionEnabled: false }),
    () => ({ deletionProtectionEnabled: true }),
  ),
  'gcp.cluster.abac_off': {
    async apply(context, { location, cluster }) {
      await send(context, `${CONTAINER}/${root(context)}/locations/${part(location)}/clusters/${part(cluster)}:setLegacyAbac`, 'POST', { enabled: false });
      return {};
    },
    undo: async (context, { location, cluster }) => {
      await send(context, `${CONTAINER}/${root(context)}/locations/${part(location)}/clusters/${part(cluster)}:setLegacyAbac`, 'POST', { enabled: true });
    },
  },
  'gcp.finding.close': findingChange('setState', { state: 'INACTIVE' }, { state: 'ACTIVE' }),
  'gcp.finding.mute': findingChange('setMute', { mute: 'MUTED' }, { mute: 'UNDEFINED' }),
  'gcp.guard.on': {
    async apply(context, { guard }) {
      const present = await ownPolicy(context, guard);
      const name = `${root(context)}/policies/${guard}`;
      const spec = { rules: [{ enforce: true }] };
      if (present) await send(context, `${ORG_POLICY}/${name}`, 'PATCH', { name: present.name ?? name, spec: { ...spec, etag: present.spec?.etag } });
      else await send(context, `${ORG_POLICY}/${root(context)}/policies`, 'POST', { name, spec });
      return { spec: present?.spec ? { ...present.spec, etag: undefined } : null };
    },
    undo: async (context, { guard }, { spec }) => {
      const url = `${ORG_POLICY}/${root(context)}/policies/${guard}`;
      if (spec) await send(context, url, 'PATCH', { name: `${root(context)}/policies/${guard}`, spec });
      else await send(context, url, 'DELETE');
    },
  },
} as const satisfies Record<string, Mender>;
