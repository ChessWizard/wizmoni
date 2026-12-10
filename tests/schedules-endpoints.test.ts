import { describe, expect, it } from 'vitest';
import { statusMatches, schemeOf } from '@/core/endpoints/derive';
import { cronDue, cronMatches, isTimeZone, nextRuns, parseCron, wallClock } from '@/core/flows/cron';
import { isEndpointAddress, mergeSecret, relationKindsBetween } from '@/core/resources/kinds';
import { cpuCores, memoryBytes, validShape } from '@/core/workers/quantity';

describe('cron', () => {
  it('parses lists, ranges, steps and names, and refuses nonsense', () => {
    const spec = parseCron('*/15 9-17 * * mon-fri');
    expect(spec && [...spec.minutes]).toEqual([0, 15, 30, 45]);
    expect(spec && [...spec.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect(parseCron('0 9 * jan,jul sun')?.months).toEqual(new Set([1, 7]));
    expect(parseCron('61 * * * *')).toBeNull();
    expect(parseCron('* * *')).toBeNull();
  });

  it('reads the wall clock of a time zone', () => {
    const at = Date.UTC(2026, 11, 2, 6, 0);
    expect(wallClock(at, 'Europe/Istanbul')).toMatchObject({ hour: 9, minute: 0, day: 2, month: 12, weekday: 3 });
    expect(isTimeZone('Europe/Istanbul')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });

  it('is due once the scheduled minute passes, and never for a backlog older than three hours', () => {
    const spec = parseCron('0 9 * * *');
    if (!spec) throw new Error('spec');
    const nine = Date.UTC(2026, 11, 2, 6, 0);
    expect(cronMatches(spec, wallClock(nine, 'Europe/Istanbul'))).toBe(true);
    expect(cronDue(spec, 'Europe/Istanbul', nine - 60_000, nine + 30_000)).toBe(true);
    expect(cronDue(spec, 'Europe/Istanbul', nine, nine + 30_000)).toBe(false);
    expect(cronDue(spec, 'Europe/Istanbul', nine - 86_400_000, nine + 4 * 3_600_000)).toBe(false);
  });

  it('lists the next runs, weekdays only', () => {
    const spec = parseCron('0 9 * * 1-5');
    if (!spec) throw new Error('spec');
    const friday = Date.UTC(2026, 11, 4, 7, 0);
    const runs = nextRuns(spec, 'Europe/Istanbul', friday, 2).map((at) => new Date(at).toISOString());
    expect(runs).toEqual(['2026-12-07T06:00:00.000Z', '2026-12-08T06:00:00.000Z']);
  });
});

describe('endpoint checks', () => {
  it('matches status codes against ranges, codes and classes', () => {
    expect(statusMatches('200-299, 301', 204)).toBe(true);
    expect(statusMatches('200-299, 301', 301)).toBe(true);
    expect(statusMatches('200-299, 301', 302)).toBe(false);
    expect(statusMatches('2xx', 299)).toBe(true);
    expect(statusMatches('', 399)).toBe(true);
    expect(statusMatches('', 404)).toBe(false);
  });

  it('accepts only a real address with one scheme', () => {
    expect(isEndpointAddress('https://api.example.com/health')).toBe(true);
    expect(isEndpointAddress('http://10.0.0.7:8080/ready')).toBe(true);
    expect(isEndpointAddress('tcp://db.internal:5432')).toBe(true);
    expect(isEndpointAddress('https://http://localhost:3200/api/health')).toBe(false);
    expect(isEndpointAddress('tcp://db.internal')).toBe(false);
    expect(isEndpointAddress('ftp://files.example.com')).toBe(false);
    expect(isEndpointAddress('https://')).toBe(false);
  });

  it('knows the scheme', () => {
    expect(schemeOf('HTTPS://api.example.com')).toBe('https');
    expect(schemeOf('tcp://nats:4222')).toBe('tcp');
    expect(schemeOf('http://localhost:8222')).toBe('http');
  });
});

describe('worker shapes', () => {
  it('reads CPU and memory quantities', () => {
    expect(cpuCores('500m')).toBe(0.5);
    expect(cpuCores('2')).toBe(2);
    expect(cpuCores('one')).toBeNull();
    expect(memoryBytes('512Mi')).toBe(512 * 1024 ** 2);
    expect(memoryBytes('1G')).toBe(1e9);
    expect(memoryBytes('129e6')).toBe(129e6);
    expect(memoryBytes('lots')).toBeNull();
  });

  it('accepts only a size that can run', () => {
    expect(validShape({ cpu: '1', memory: '512Mi' })).toBe(true);
    expect(validShape({ cpu: '0', memory: '512Mi' })).toBe(false);
    expect(validShape({ cpu: '1', memory: '32Mi' })).toBe(false);
  });
});

describe('relations and secrets', () => {
  it('lets a service consume from a hub, produce to it, and call an endpoint or another service', () => {
    expect(relationKindsBetween('worker', 'nats')).toEqual(['consumes', 'produces', 'depends']);
    expect(relationKindsBetween('worker', 'endpoint')).toEqual(['calls', 'depends']);
    expect(relationKindsBetween('worker', 'worker')).toEqual(['calls', 'depends']);
    expect(relationKindsBetween('api', 'redis')).toEqual(['uses', 'depends']);
  });

  it('lets any kind depend on any other, and nothing more than that when it has no role for the pair', () => {
    expect(relationKindsBetween('nats', 'worker')).toEqual(['depends']);
    expect(relationKindsBetween('endpoint', 'nats')).toEqual(['depends']);
    expect(relationKindsBetween('clickhouse', 'redis')).toEqual(['depends']);
  });

  it('keeps a stored secret unless it is replaced or cleared', () => {
    expect(mergeSecret({ token: 'old', password: 'p' }, { token: '', password: 'new' })).toEqual({ token: 'old', password: 'new' });
    expect(mergeSecret({ token: 'old', password: 'p' }, {}, ['token'])).toEqual({ password: 'p' });
  });
});
