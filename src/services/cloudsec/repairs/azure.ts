import { randomUUID } from 'node:crypto';
import { AZURE_API } from '@/core/azure/places';
import type { NsgRule, RoleAssignment, StorageAccount } from '@/core/cloudsec/azure';
import { isWorldRange } from '@/core/security/ports';
import { azureAccess } from '@/services/azure/auth';
import { azureCall, azureChange, AzureError } from '@/services/azure/client';
import type { Mender, RepairContext } from './model';
import { gone, own } from './model';

async function present<T>(context: RepairContext, id: string, version: string): Promise<T> {
  try {
    return await azureCall<T>(context.credentialId, id, { version });
  } catch (error) {
    if (error instanceof AzureError && error.status === 404) throw gone(id.split('/').pop() ?? id);
    throw error;
  }
}

const change = async (context: RepairContext, method: 'PUT' | 'PATCH' | 'DELETE' | 'POST', id: string, version: string, body?: unknown): Promise<void> => {
  await azureChange(context.credentialId, id, { version, method, body, timeoutMs: 60_000 });
};

const READ_ONLY = new Set(['provisioningState']);
const written = (properties: object): object => Object.fromEntries(Object.entries(properties).filter(([name]) => !READ_ONLY.has(name)));
const isOpen = (source: string): boolean => source === '*' || /^(?:internet|any)$/i.test(source) || isWorldRange(source);

/** Azure replaces a rule as a whole, so the rest of it is written back as it was. */
function ruleChange(patch: (properties: NonNullable<NsgRule['properties']>, sources: readonly string[]) => object): Mender {
  return {
    async apply(context, { rule }, sources) {
      const { properties = {} } = await present<NsgRule>(context, rule, AZURE_API.network);
      await change(context, 'PUT', rule, AZURE_API.network, { properties: written({ ...properties, ...patch(properties, sources) }) });
      return { properties: written(properties) };
    },
    undo: (context, { rule }, kept) => change(context, 'PUT', rule, AZURE_API.network, { properties: kept.properties }),
  };
}

function storageChange(wanted: Record<string, unknown>): Mender {
  return {
    async apply(context, { account }) {
      const { properties = {} } = await present<StorageAccount>(context, account, AZURE_API.storage);
      await change(context, 'PATCH', account, AZURE_API.storage, { properties: wanted });
      return Object.fromEntries(Object.keys(wanted).map((name) => [name, (properties as Record<string, unknown>)[name]]));
    },
    undo: (context, { account }, kept) => change(context, 'PATCH', account, AZURE_API.storage, { properties: kept }),
  };
}

/** The directory id of whoever the connection signs in as, as its own token states it. */
async function ownPrincipal(credentialId: string | null): Promise<string> {
  const { token } = await azureAccess(credentialId);
  try {
    return String((JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { oid?: unknown }).oid ?? '');
  } catch {
    return '';
  }
}

export const AZURE_MENDERS = {
  'azure.nsg.narrow': ruleChange((properties, sources) => {
    const kept = [properties.sourceAddressPrefix ?? '', ...(properties.sourceAddressPrefixes ?? [])].filter((source) => source && !isOpen(source));
    return { sourceAddressPrefix: undefined, sourceAddressPrefixes: [...new Set([...kept, ...sources])] };
  }),
  'azure.nsg.deny': ruleChange(() => ({ access: 'Deny' })),
  'azure.role.remove': {
    async apply(context, { assignment }) {
      const { properties = {} } = await present<RoleAssignment>(context, assignment, AZURE_API.roles);
      if (properties.principalId && properties.principalId === (await ownPrincipal(context.credentialId))) throw own(properties.principalId);
      await change(context, 'DELETE', assignment, AZURE_API.roles);
      const { roleDefinitionId, principalId, principalType, condition, scope } = properties;
      return { scope, properties: { roleDefinitionId, principalId, principalType, ...(condition ? { condition, conditionVersion: '2.0' } : {}) } };
    },
    undo: (context, _args, { scope, properties }) => change(context, 'PUT', `${String(scope)}/providers/Microsoft.Authorization/roleAssignments/${randomUUID()}`, AZURE_API.roles, { properties }),
  },
  'azure.storage.private': storageChange({ allowBlobPublicAccess: false }),
  'azure.storage.tls': storageChange({ supportsHttpsTrafficOnly: true, minimumTlsVersion: 'TLS1_2' }),
  'azure.db.close': {
    async apply(context, { rule }) {
      const { properties } = await present<{ properties?: { startIpAddress?: string; endIpAddress?: string } }>(context, rule, AZURE_API.postgres);
      await change(context, 'DELETE', rule, AZURE_API.postgres);
      return { startIpAddress: properties?.startIpAddress, endIpAddress: properties?.endIpAddress };
    },
    undo: (context, { rule }, kept) => change(context, 'PUT', rule, AZURE_API.postgres, { properties: kept }),
  },
  'azure.app.https': {
    async apply(context, { app }) {
      await change(context, 'PATCH', app, AZURE_API.web, { properties: { httpsOnly: true } });
      return {};
    },
    undo: (context, { app }) => change(context, 'PATCH', app, AZURE_API.web, { properties: { httpsOnly: false } }),
  },
  'azure.alert.dismiss': {
    async apply(context, { alert }) {
      await change(context, 'POST', `${alert}/dismiss`, AZURE_API.alerts);
      return {};
    },
    undo: (context, { alert }) => change(context, 'POST', `${alert}/activate`, AZURE_API.alerts),
  },
} as const satisfies Record<string, Mender>;
