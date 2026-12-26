import { describeError } from '@/core/format/errors';
import { maskJson } from '@/core/proxies/config';
import type { ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import { zitadelApi } from './client';

const READ = {
  instance: '/admin/v1/instances/me',
  loginPolicy: '/admin/v1/policies/login',
  lockoutPolicy: '/admin/v1/policies/lockout',
  passwordComplexityPolicy: '/admin/v1/policies/password/complexity',
  passwordAgePolicy: '/admin/v1/policies/password/age',
  securityPolicy: '/admin/v1/policies/security',
  domainPolicy: '/admin/v1/policies/domain',
  privacyPolicy: '/admin/v1/policies/privacy',
  labelPolicy: '/admin/v1/policies/label',
  notificationPolicy: '/admin/v1/policies/notification',
  smtp: '/admin/v1/smtp',
  features: '/v2/features/instance',
} as const;

const LISTED = {
  administrators: '/admin/v1/members/_search',
  domains: '/admin/v1/domains/_search',
  trustedDomains: '/admin/v1/trusted_domains/_search',
  identityProviders: '/admin/v1/idps/templates/_search',
  secondFactors: '/admin/v1/policies/login/second_factors/_search',
  multiFactors: '/admin/v1/policies/login/multi_factors/_search',
  secretGenerators: '/admin/v1/secretgenerators/_search',
} as const;

export interface InstanceSettings {
  settings: Record<string, unknown>;
  unreadable: Record<string, string>;
}

export async function instanceSettings(config: ZitadelConfig, secret: ZitadelSecret): Promise<InstanceSettings> {
  const settings: Record<string, unknown> = {};
  const unreadable: Record<string, string> = {};
  const parts: [string, string, unknown][] = [
    ...Object.entries(READ).map(([name, path]): [string, string, unknown] => [name, path, undefined]),
    ...Object.entries(LISTED).map(([name, path]): [string, string, unknown] => [name, path, { query: { limit: 1000 } }]),
  ];
  for (const [name, path, body] of parts) {
    try {
      const answer = await zitadelApi<Record<string, unknown>>(config, secret, path, body);
      settings[name] = maskJson(Object.fromEntries(Object.entries(answer).filter(([key]) => key !== 'details')));
    } catch (error) {
      unreadable[name] = describeError(error);
    }
  }
  return { settings, unreadable };
}
