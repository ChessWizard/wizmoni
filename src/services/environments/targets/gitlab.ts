import { gitlabTargetSchema } from '@/core/environments/model';
import { gitlabMaskable } from '@/core/environments/plan';
import { pool, remoteJson } from '@/services/delivery/providers/http';
import { projectPath, transportOf } from '@/services/delivery/providers/gitlab';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { TargetAdapter, TargetRow } from './types';

interface GlVariable {
  key: string;
  value: string | null;
  environment_scope?: string;
  masked?: boolean;
  hidden?: boolean;
}

const PAGE = 100;

function placeOf(row: TargetRow) {
  if (!row.repository) throw new EnvError('env.error.repository');
  return { transport: transportOf(row.repository.credential), path: `${projectPath(row.repository)}/variables`, config: gitlabTargetSchema.parse(row.config) };
}

async function variablesOf(row: TargetRow): Promise<GlVariable[]> {
  const { transport, path, config } = placeOf(row);
  const out: GlVariable[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = (await remoteJson<GlVariable[]>(transport, path, { query: { per_page: PAGE, page } })) ?? [];
    out.push(...batch);
    if (batch.length < PAGE) break;
  }
  return out.filter((item) => (item.environment_scope ?? '*') === config.scope);
}

export const gitlabTarget: TargetAdapter = {
  async read(row) {
    const variables = await variablesOf(row);
    return {
      exists: true,
      warnings: [],
      values: variables.map((item) => ({ name: item.key, kind: null, value: item.hidden ? null : item.value, print: item.hidden || item.value === null ? null : printOf(item.value), updatedAt: null })),
    };
  },
  async apply(row, input) {
    if (input.dryRun) return { detail: {}, warnings: [] };
    const { transport, path, config } = placeOf(row);
    const there = new Set((await variablesOf(row)).map((item) => item.key));
    const scope = { 'filter[environment_scope]': config.scope };
    await pool(input.set, 4, async (item) => {
      const body = { value: item.value, environment_scope: config.scope, protected: config.protected, masked: item.kind === 'secret' && gitlabMaskable(item.value), raw: true, variable_type: item.type === 'certificate' ? 'file' : 'env_var' };
      if (there.has(item.name)) await remoteJson(transport, `${path}/${encodeURIComponent(item.name)}`, { method: 'PUT', query: scope, body });
      else await remoteJson(transport, path, { method: 'POST', body: { key: item.name, ...body } });
    });
    await pool(input.remove.filter((item) => there.has(item.name)), 4, (item) => remoteJson(transport, `${path}/${encodeURIComponent(item.name)}`, { method: 'DELETE', query: scope }));
    return { detail: {}, warnings: [] };
  },
};
