import type { GithubEnvironmentRules } from '@/core/environments/places';
import { githubRules, githubRulesBody } from '@/core/environments/places';
import { githubTargetSchema } from '@/core/environments/model';
import { GitHubError } from '@/services/delivery/github';
import type { GitHubClient } from '@/services/delivery/github';
import { pool } from '@/services/delivery/providers/http';
import { clientOf } from '@/services/delivery/providers/github';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import { sealBox } from './sealed';
import type { ApplyInput, ApplyResult, RemoteState, TargetAdapter, TargetRow } from './types';

function placeOf(row: TargetRow): { client: GitHubClient; owner: string; name: string; environment: string | null } {
  if (!row.repository) throw new EnvError('env.error.repository');
  const config = githubTargetSchema.parse(row.config);
  return { client: clientOf(row.repository.credential), owner: row.repository.owner, name: row.repository.name, environment: config.scope === 'environment' ? config.environment : null };
}

function missing(error: unknown): boolean {
  return error instanceof GitHubError && error.status === 404;
}

async function ruleState(client: GitHubClient, owner: string, name: string, environment: string): Promise<GithubEnvironmentRules | null> {
  try {
    return githubRules(await client.environment(owner, name, environment));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export const githubTarget: TargetAdapter = {
  async read(row): Promise<RemoteState> {
    const { client, owner, name, environment } = placeOf(row);
    if (environment && !(await ruleState(client, owner, name, environment))) return { values: [], exists: false, warnings: [] };
    const [secrets, variables] = await Promise.all([client.secrets(owner, name, environment), client.variables(owner, name, environment)]);
    return {
      exists: true,
      warnings: [],
      values: [
        ...secrets.map((item) => ({ name: item.name, kind: 'secret' as const, value: null, print: null, updatedAt: item.updated_at ? Date.parse(item.updated_at) : null })),
        ...variables.map((item) => ({ name: item.name, kind: 'variable' as const, value: item.value, print: printOf(item.value), updatedAt: item.updated_at ? Date.parse(item.updated_at) : null })),
      ],
    };
  },

  async apply(row, input: ApplyInput): Promise<ApplyResult> {
    const { client, owner, name, environment } = placeOf(row);
    const created = environment !== null && !(await ruleState(client, owner, name, environment));
    if (input.dryRun) return { detail: { created }, warnings: [] };
    if (created && environment) await client.saveEnvironment(owner, name, environment, null);
    const secrets = input.set.filter((item) => item.kind === 'secret');
    const variables = input.set.filter((item) => item.kind === 'variable');
    if (secrets.length) {
      const key = await client.secretKey(owner, name, environment);
      await pool(secrets, 4, (item) => client.putSecret(owner, name, environment, item.name, sealBox(item.value, key.key), key.key_id));
    }
    if (variables.length) {
      const there = new Set((await client.variables(owner, name, environment)).map((item) => item.name.toUpperCase()));
      await pool(variables, 4, (item) => client.putVariable(owner, name, environment, item.name, item.value, there.has(item.name.toUpperCase())));
    }
    await pool(input.remove, 4, async (item) => {
      try {
        if (item.kind === 'secret') await client.deleteSecret(owner, name, environment, item.name);
        else await client.deleteVariable(owner, name, environment, item.name);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    });
    return { detail: { created }, warnings: [] };
  },
};

export async function readGithubRules(row: TargetRow): Promise<GithubEnvironmentRules | null> {
  const { client, owner, name, environment } = placeOf(row);
  return environment ? ruleState(client, owner, name, environment) : null;
}

export async function saveGithubRules(row: TargetRow, change: Pick<GithubEnvironmentRules, 'waitMinutes' | 'preventSelfReview'> & { branches: 'all' | 'protected' | 'custom' }): Promise<GithubEnvironmentRules> {
  const { client, owner, name, environment } = placeOf(row);
  if (!environment) throw new EnvError('env.error.githubEnvironment');
  const current = await ruleState(client, owner, name, environment);
  const next: GithubEnvironmentRules = { reviewers: current?.reviewers ?? [], ...change, branches: change.branches === 'custom' && current?.branches !== 'custom' ? 'all' : change.branches };
  await client.saveEnvironment(owner, name, environment, githubRulesBody(next));
  return next;
}
