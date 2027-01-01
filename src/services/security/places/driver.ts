import type { SecurityBlockPlace } from '@prisma/client';
import type { BlockNote } from '@/core/proxies/blocking/model';
import { PROXY_ADDRESSES_MAX } from '@/core/proxies/blocking/model';
import type { ProxyConfig } from '@/core/resources/kinds';
import { effectiveKind, isGroup } from '@/core/resources/kinds';
import { ACL_ADDRESSES_MAX, ARMOR_ADDRESSES_MAX, ARMOR_FIRST_PRIORITY, ARMOR_LAST_PRIORITY, AZURE_RULE_ADDRESSES_MAX, AZURE_WAF_RULES_MAX, FIREWALL_ADDRESSES_MAX, NSG_ADDRESSES_MAX, WAF_ADDRESSES_MAX } from '@/core/security/blocks';
import type { PlaceConfig } from '@/core/security/block-places';
import { isPlaceKind, readPlaceConfig } from '@/core/security/block-places';
import type { CloudPlaceKind } from '@/core/security/cloud-places';
import { CLOUD_PLACES, isCloudPlace } from '@/core/security/cloud-places';
import type { Reachable } from '@/services/hosts/access';
import { reachableTargets } from '@/services/hosts/access';
import { isTunnelledUrl } from '@/services/net/dial';
import { getResource } from '@/services/resources/repo';
import { applyAcl, applyWaf, clearWaf, lookAcl, lookWaf } from './aws';
import { applyNsg, applyPolicy, lookNsg, lookPolicy } from './azure';
import { applyCaddy, clearCaddy, lookCaddy } from './caddy';
import { applyDocker, clearDocker, lookDocker, plannerOf } from './docker';
import { applyArmor, applyFirewall, lookArmor, lookFirewall } from './google';
import { applyKube, clearKube, lookKube } from './kubernetes';
import type { Applied, PlaceDriver, PlaceLook } from './model';
import { PlaceError, uniqueNotes } from './model';

const LIST_ADDRESSES_MAX = 10_000;

type Handler = Omit<PlaceDriver, 'most'>;

function refusing(target: string, problem: BlockNote): Handler {
  return {
    target,
    look: () => Promise.resolve({ where: [], problem, notes: [], changes: [], test: null, reload: null }),
    apply: () => Promise.reject(new PlaceError(problem)),
    clear: () => Promise.resolve(),
  };
}

function adminOnly(config: ProxyConfig): BlockNote {
  return { key: 'security.place.problem.caddyApi', code: { lang: 'caddy', file: 'Caddyfile', text: `{\n    admin ${config.statusUrl ? '' : ':2019'}\n}`.replace('admin \n', 'admin\n') } };
}

function handlerOf(target: Reachable): Handler {
  const config = target.config as ProxyConfig;
  const { engine } = config;
  const { docker, kube } = target;
  if (engine === 'caddy') {
    if (!config.statusUrl) return refusing(`resource|${target.id}`, adminOnly(config));
    return {
      target: `caddy|${new URL(config.statusUrl).origin}`,
      look: (wanted) => lookCaddy(target, wanted),
      apply: ({ wanted }) => applyCaddy(target, wanted),
      clear: () => clearCaddy(target),
    };
  }
  if (docker) {
    const id = `docker|${docker.host || docker.socketPath}|${docker.composeService ? `${docker.composeProject}/${docker.composeService}` : docker.container}`;
    if (isTunnelledUrl(docker.host)) return refusing(id, { key: 'security.place.problem.customer' });
    if (!plannerOf(engine)) return refusing(id, { key: 'security.place.problem.engine' });
    return { target: id, look: (wanted) => lookDocker(target, wanted), apply: ({ wanted, force }) => applyDocker(target, wanted, force), clear: () => clearDocker(target) };
  }
  if (kube) {
    const id = `kubernetes|${kube.apiUrl}|${kube.namespace || 'default'}/${kube.workload}/${kube.name}`;
    if (isTunnelledUrl(kube.apiUrl)) return refusing(id, { key: 'security.place.problem.customer' });
    if (!plannerOf(engine)) return refusing(id, { key: 'security.place.problem.engine' });
    return { target: id, look: (wanted) => lookKube(target, wanted), apply: ({ wanted, now }) => applyKube(target, wanted, now), clear: (_gone, now) => clearKube(target, now) };
  }
  return refusing(`resource|${target.id}`, { key: 'security.place.problem.unreachable' });
}

function together(target: string, handlers: readonly Handler[]): Handler {
  if (handlers.length === 1) return handlers[0];
  return {
    target,
    look: async (wanted) => {
      const looks = await Promise.all(handlers.map((handler) => handler.look(wanted)));
      const bad = looks.find((look) => look.problem);
      return {
        where: looks.flatMap((look) => look.where),
        problem: bad?.problem ?? null,
        notes: uniqueNotes(looks.flatMap((look) => look.notes)),
        changes: looks.flatMap((look) => look.changes),
        test: looks.map((look) => look.test).find(Boolean) ?? null,
        reload: looks.map((look) => look.reload).find(Boolean) ?? null,
      } satisfies PlaceLook;
    },
    apply: async (work) => {
      const done: Applied[] = [];
      for (const handler of handlers) done.push(await handler.apply(work));
      return { settled: done.every((item) => item.settled), changed: done.some((item) => item.changed), notes: uniqueNotes(done.flatMap((item) => item.notes)) };
    },
    clear: async (gone, now) => {
      for (const handler of handlers) await handler.clear(gone, now);
    },
  };
}

async function proxyHandler(resourceId: string | null): Promise<Handler> {
  const resource = resourceId ? await getResource(resourceId) : null;
  if (!resource) return refusing('', { key: 'security.place.problem.resourceGone' });
  const own = effectiveKind(resource.kind, (resource.config as { memberKind?: string }).memberKind);
  if (own !== 'proxy' || (isGroup(resource.kind) && resource.kind !== 'cluster')) return refusing(`resource|${resource.id}`, { key: 'security.place.problem.notProxy' });
  const targets = await reachableTargets(resource);
  if (!targets.length) return refusing(`resource|${resource.id}`, { key: 'security.place.problem.noContainer' });
  return together(`resource|${resource.id}`, targets.map(handlerOf));
}

interface CloudDriver {
  most: number;
  look: (config: PlaceConfig, wanted: readonly string[]) => Promise<PlaceLook>;
  apply: (config: PlaceConfig, wanted: readonly string[], gone: readonly string[]) => Promise<Applied>;
  clear?: (config: PlaceConfig, gone: readonly string[]) => Promise<void>;
}

const CLOUD_DRIVERS: Record<CloudPlaceKind, CloudDriver> = {
  gcp_firewall: { most: FIREWALL_ADDRESSES_MAX * 2, look: lookFirewall, apply: applyFirewall },
  cloud_armor: { most: (ARMOR_LAST_PRIORITY - ARMOR_FIRST_PRIORITY + 1) * ARMOR_ADDRESSES_MAX, look: lookArmor, apply: applyArmor },
  aws_waf: { most: WAF_ADDRESSES_MAX, look: lookWaf, apply: applyWaf, clear: clearWaf },
  aws_acl: { most: ACL_ADDRESSES_MAX, look: lookAcl, apply: applyAcl },
  azure_waf: { most: AZURE_RULE_ADDRESSES_MAX * AZURE_WAF_RULES_MAX, look: lookPolicy, apply: applyPolicy },
  azure_nsg: { most: NSG_ADDRESSES_MAX, look: lookNsg, apply: applyNsg },
};

function cloudDriver(kind: CloudPlaceKind, config: PlaceConfig): PlaceDriver {
  const { most, look, apply, clear } = CLOUD_DRIVERS[kind];
  const value = config[CLOUD_PLACES[kind].field];
  return {
    target: `${kind}|${value.includes('/') ? value.toLowerCase() : `${config.account}|${value}`}`,
    most,
    look: (wanted) => look(config, wanted),
    apply: ({ wanted, gone }) => apply(config, wanted, gone),
    clear: async (gone) => {
      await (clear ? clear(config, gone) : apply(config, [], gone));
    },
  };
}

/** How blocked addresses are put in one place, looked at there and taken out again. */
export async function driverOf(place: Pick<SecurityBlockPlace, 'id' | 'kind' | 'resourceId' | 'config'>): Promise<PlaceDriver> {
  if (isPlaceKind(place.kind) && isCloudPlace(place.kind)) return cloudDriver(place.kind, readPlaceConfig(place.config));
  if (place.kind === 'list') {
    return {
      target: `list|${place.id}`,
      most: LIST_ADDRESSES_MAX,
      look: () => Promise.resolve({ where: [], problem: null, notes: [], changes: [], test: null, reload: null }),
      apply: () => Promise.resolve({ settled: false, changed: false, notes: [] }),
      clear: () => Promise.resolve(),
    };
  }
  return { ...(await proxyHandler(place.resourceId)), most: PROXY_ADDRESSES_MAX };
}
