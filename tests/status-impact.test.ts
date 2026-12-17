import { describe, expect, it } from 'vitest';
import { findingPublicLevel, findingsImpact, followsFindings } from '@/core/status/impact';

describe('status page impact of automatic incidents', () => {
  it('lets only availability findings reach an outage and keeps performance at degraded', () => {
    expect(findingPublicLevel('api.errors.high', 'CRIT')).toBe('major');
    expect(findingPublicLevel('api.health.failing', 'CRIT')).toBeNull();
    expect(findingPublicLevel('api.errors.high', 'WARN')).toBe('partial');
    expect(findingPublicLevel('api.latency.high', 'CRIT')).toBe('degraded');
    expect(findingPublicLevel('forecast.limit', 'CRIT')).toBeNull();
    expect(findingPublicLevel('api.client_errors.high', 'WARN')).toBeNull();
    expect(findingPublicLevel('no.such.rule', 'CRIT')).toBeNull();
  });

  it("takes the worst public finding on the component's own resources", () => {
    const findings = [
      { resourceId: 'worker', severity: 'CRIT' as const, status: 'OPEN', ruleKey: 'forecast.limit' },
      { resourceId: 'core', severity: 'CRIT' as const, status: 'OPEN', ruleKey: 'api.latency.high' },
      { resourceId: 'edge', severity: 'WARN' as const, status: 'OPEN', ruleKey: 'api.client_errors.high' },
      { resourceId: 'edge', severity: 'CRIT' as const, status: 'RESOLVED', ruleKey: 'api.errors.high' },
    ];
    expect(findingsImpact(findings, new Set(['edge']), true)).toBeNull();
    expect(findingsImpact(findings, new Set(['edge']), false)).toBe('major');
    expect(findingsImpact(findings, new Set(['core']), true)).toBe('degraded');
    expect(findingsImpact(findings, new Set(['worker']), true)).toBeNull();
  });

  it('follows the findings only while nobody chose the impact or the components', () => {
    expect(followsFindings({ public: false, origin: 'auto', statusImpact: null, statusComponents: [] })).toBe(true);
    expect(followsFindings({ public: true, origin: 'auto', statusImpact: null, statusComponents: [] })).toBe(false);
    expect(followsFindings({ public: false, origin: 'manual', statusImpact: null, statusComponents: [] })).toBe(false);
    expect(followsFindings({ public: false, origin: 'auto', statusImpact: 'major', statusComponents: [] })).toBe(false);
    expect(followsFindings({ public: false, origin: 'auto', statusImpact: null, statusComponents: ['api'] })).toBe(false);
  });
});
