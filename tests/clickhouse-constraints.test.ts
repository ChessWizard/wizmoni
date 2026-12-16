import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLearned, settingConstraint, withinConstraint } from '@/core/clickhouse/constraints';
import type * as ClientModule from '@/services/clickhouse/client';

const calls: { sql: string; settings: Record<string, unknown> }[] = [];
const allowedMemory = 1_000_000_000;

vi.mock('@/services/clickhouse/client', async (load) => {
  const real = await load<typeof ClientModule>();
  return {
    ...real,
    clickhouseAccess: () => ({ url: 'http://ch.test:8123', username: 'reader', password: '', database: 'default', tls: {}, timeoutMs: 10_000 }),
    chQuery: vi.fn(async (_access: unknown, sql: string, options: { settings?: Record<string, unknown> } = {}) => {
      const settings = options.settings ?? {};
      if (sql.includes('system.server_settings')) return { columns: [], rows: [{ fixed: null, ratio: 0.9, ram: 64e9 }], rowsBeforeLimit: null };
      calls.push({ sql, settings });
      if (sql.includes('missing_table')) throw new real.ClickHouseError('Code: 60. DB::Exception: Unknown table expression identifier missing_table. (UNKNOWN_TABLE)', 60, 404);
      if (Number(settings.max_memory_usage) > allowedMemory) {
        throw new real.ClickHouseError(`Code: 452. DB::Exception: Setting max_memory_usage shouldn't be greater than ${allowedMemory}. (SETTING_CONSTRAINT_VIOLATION) (version 26.8.64.6 (official build))`, 452, 500);
      }
      return { columns: [{ name: 'n', type: 'UInt64' }], rows: [{ n: 7 }], rowsBeforeLimit: null };
    }),
  };
});

const target = { config: {}, secret: {} } as never;

describe('ClickHouse setting constraints', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('reads the limit the server names', () => {
    expect(settingConstraint("Code: 452. DB::Exception: Setting max_memory_usage shouldn't be greater than 1000000000. (SETTING_CONSTRAINT_VIOLATION)")).toEqual({ name: 'max_memory_usage', value: 1_000_000_000 });
    expect(settingConstraint("Setting max_execution_time shouldn't be less than 60.")).toEqual({ name: 'max_execution_time', value: 60 });
    expect(settingConstraint('Setting readonly should not be changed. (SETTING_CONSTRAINT_VIOLATION)')).toEqual({ name: 'readonly', value: null });
    expect(settingConstraint('Code: 60. Table default.x does not exist')).toBeNull();
    expect(withinConstraint({ max_memory_usage: 8e9, readonly: 2 }, "Setting max_memory_usage shouldn't be greater than 1000000000.")).toEqual({ max_memory_usage: 1e9, readonly: 2 });
    expect(withinConstraint({ max_memory_usage: 8e9, readonly: 2 }, 'Setting readonly should not be changed.')).toEqual({ max_memory_usage: 8e9 });
    expect(withinConstraint({ max_memory_usage: 1e9 }, "Setting max_memory_usage shouldn't be greater than 1000000000.")).toBeNull();
    expect(withinConstraint({ readonly: 2 }, "Setting max_memory_usage shouldn't be greater than 1000000000.")).toBeNull();
    expect(applyLearned({ max_memory_usage: 8e9, readonly: 2, limit: 5 }, { max_memory_usage: 1e9 }, new Set(['readonly']))).toEqual({ max_memory_usage: 1e9, limit: 5 });
  });

  it('runs the query again within the limit and remembers it for the next query', async () => {
    const { clickhouseQuery } = await import('@/services/explorer/clickhouse');
    const first = await clickhouseQuery('ch.sql', target, { sql: 'SELECT count() AS n FROM mart_message_lifecycle', limit: '50' });
    expect(first.type === 'table' && first.rows).toEqual([{ n: 7 }]);
    expect(calls.map((call) => call.settings.max_memory_usage)).toEqual([expect.any(Number), 1_000_000_000]);
    expect(Number(calls[0].settings.max_memory_usage)).toBeGreaterThan(1_000_000_000);
    calls.length = 0;
    await clickhouseQuery('ch.sql', target, { sql: 'SELECT 1 AS n', limit: '50' });
    expect(calls.map((call) => call.settings.max_memory_usage)).toEqual([1_000_000_000]);
  });

  it('still reports other errors once', async () => {
    const { clickhouseQuery } = await import('@/services/explorer/clickhouse');
    await expect(clickhouseQuery('ch.sql', target, { sql: 'SELECT * FROM missing_table', limit: '5' })).rejects.toThrow('UNKNOWN_TABLE');
    expect(calls).toHaveLength(1);
  });
});
