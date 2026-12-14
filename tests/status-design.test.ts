import { describe, expect, it } from 'vitest';
import { STATUS_LAYOUTS, STATUS_THEMES, hostOf, isValidDomain, normalizeDomain, readAccent, readLayout, readTheme, sameHost } from '@/core/status/design';
import {
  autoSeverities,
  componentLevel,
  impactLevel,
  readAuto,
  readImpact,
  reportIncidentSchema,
  severityOfImpact,
  shownOnPage,
  statusDisplaySchema,
  statusPageInputSchema,
  statusResolveSchema,
  statusUpdateSchema,
} from '@/core/status/model';

const component = { id: 'c1', name: 'API', description: '', group: '', source: { type: 'check', id: 'k1' }, automatic: true };
const base = { enabled: true, slug: 'acme', title: 'Acme', components: [component], uptimeDays: 90, historyDays: 14 };

describe('status page design', () => {
  it('offer at least five themes and three layouts, falling back to the defaults', () => {
    expect(STATUS_THEMES.length).toBeGreaterThanOrEqual(5);
    expect(STATUS_LAYOUTS).toEqual(['standard', 'compact', 'cards']);
    expect(readTheme('terminal')).toBe('terminal');
    expect(readTheme('neon')).toBe('classic');
    expect(readLayout('cards')).toBe('cards');
    expect(readLayout(null)).toBe('standard');
    expect(readAccent('#12ab9f')).toBe('#12ab9f');
    expect(readAccent('red')).toBeNull();
  });

  it('default the new settings and validate theme, layout and accent', () => {
    expect(statusPageInputSchema.parse(base)).toMatchObject({ domain: null, theme: 'classic', layout: 'standard', accent: null, autoIncidents: 'off' });
    expect(statusPageInputSchema.parse({ ...base, theme: 'midnight', layout: 'compact', accent: ' #AABBCC ', autoIncidents: 'WARN' })).toMatchObject({ theme: 'midnight', layout: 'compact', accent: '#aabbcc', autoIncidents: 'WARN' });
    expect(statusPageInputSchema.parse({ ...base, accent: '' }).accent).toBeNull();
    const issue = (patch: Record<string, unknown>) => statusPageInputSchema.safeParse({ ...base, ...patch }).error?.issues[0].message;
    expect(issue({ accent: '#abc' })).toBe('statusPage.error.accent');
    expect(issue({ theme: 'neon' })).toBeDefined();
    expect(issue({ autoIncidents: 'ALL' })).toBeDefined();
  });

  it('normalise and validate custom domains', () => {
    expect(normalizeDomain(' https://Status.Acme.io:8443/path?q=1 ')).toBe('status.acme.io');
    expect(normalizeDomain('status.acme.io.')).toBe('status.acme.io');
    for (const ok of ['status.acme.io', 'durum.ornek.com.tr', 'a.b.c.example.com', 'status.xn--80ak6aa92e.com']) expect(isValidDomain(ok), ok).toBe(true);
    for (const bad of ['', 'localhost', 'acme', 'status.localhost', '10.0.0.1', 'status.acme.test', '-bad.acme.io', 'bad-.acme.io', 'st atus.acme.io', `${'a'.repeat(64)}.acme.io`, 'status.acme.123'])
      expect(isValidDomain(bad), bad).toBe(false);
    expect(statusPageInputSchema.parse({ ...base, domain: 'HTTPS://Status.Acme.io/' }).domain).toBe('status.acme.io');
    expect(statusPageInputSchema.parse({ ...base, domain: '   ' }).domain).toBeNull();
    expect(statusPageInputSchema.safeParse({ ...base, domain: 'localhost' }).error?.issues[0].message).toBe('statusPage.error.domain');
  });

  it('read hosts from headers and compare them with the console address', () => {
    expect(hostOf('Status.Acme.io:443, proxy.internal')).toBe('status.acme.io');
    expect(hostOf('[::1]:3200')).toBe('[::1]');
    expect(hostOf('')).toBeNull();
    expect(hostOf(null)).toBeNull();
    expect(sameHost('https://mon.acme.io/wizmoni', 'mon.acme.io')).toBe(true);
    expect(sameHost('https://mon.acme.io', 'status.acme.io')).toBe(false);
    expect(sameHost('not a url', 'x.io')).toBe(false);
    expect(sameHost(undefined, 'x.io')).toBe(false);
  });
});

describe('status page incidents', () => {
  it('map impact to levels, with announcements leaving levels alone', () => {
    expect(impactLevel('CRIT', null)).toBe('major');
    expect(impactLevel('INFO', null)).toBe('degraded');
    expect(impactLevel('CRIT', 'degraded')).toBe('degraded');
    expect(impactLevel('INFO', 'major')).toBe('major');
    expect(impactLevel('CRIT', 'none')).toBeNull();
    expect(severityOfImpact('major')).toBe('CRIT');
    expect(severityOfImpact('partial')).toBe('WARN');
    expect(severityOfImpact('none')).toBe('INFO');
    expect(readImpact('partial')).toBe('partial');
    expect(readImpact('huge')).toBeNull();
    expect(readAuto('WARN')).toBe('WARN');
    expect(readAuto('x')).toBe('off');
  });

  it('let declared impact levels drive component levels', () => {
    const live = 'up' as const;
    expect(componentLevel({ live, automatic: true, incidents: [], declared: ['partial'], maintenance: true })).toBe('partial');
    expect(componentLevel({ live, automatic: true, incidents: ['INFO'], declared: ['major'], maintenance: false })).toBe('major');
    expect(componentLevel({ live, automatic: true, incidents: [], declared: [], maintenance: false })).toBe('operational');
  });

  it('decide which incidents the page shows', () => {
    const incident = { public: false, hidden: false, origin: 'auto', severity: 'WARN' as const, touches: true };
    expect(autoSeverities('off')).toEqual([]);
    expect(autoSeverities('WARN')).toEqual(['CRIT', 'WARN']);
    expect(shownOnPage(incident, 'off')).toBe('off');
    expect(shownOnPage(incident, 'WARN')).toBe('auto');
    expect(shownOnPage(incident, 'CRIT')).toBe('off');
    expect(shownOnPage({ ...incident, touches: false }, 'INFO')).toBe('off');
    expect(shownOnPage({ ...incident, origin: 'manual' }, 'INFO')).toBe('off');
    expect(shownOnPage({ ...incident, hidden: true }, 'INFO')).toBe('hidden');
    expect(shownOnPage({ ...incident, public: true, hidden: true }, 'off')).toBe('public');
  });

  it('validate reports, updates, resolutions and display changes', () => {
    expect(reportIncidentSchema.parse({ title: ' Slow API ', impact: 'none' })).toEqual({ title: 'Slow API', impact: 'none', components: [], message: '', status: 'investigating', page: false });
    expect(reportIncidentSchema.safeParse({ title: '', impact: 'major' }).error?.issues[0].message).toBe('statusPage.error.incidentTitle');
    expect(reportIncidentSchema.safeParse({ title: 'x', impact: 'huge' }).success).toBe(false);
    expect(reportIncidentSchema.safeParse({ title: 'x', impact: 'major', status: 'resolved' }).success).toBe(false);
    expect(statusUpdateSchema.parse({ text: ' Fixed ' })).toEqual({ text: 'Fixed', status: null });
    expect(statusUpdateSchema.safeParse({ text: ' ' }).error?.issues[0].message).toBe('statusPage.error.updateText');
    expect(statusResolveSchema.parse({})).toEqual({ text: '' });
    expect(statusDisplaySchema.parse({ shown: true })).toEqual({ shown: true, publicTitle: '', impact: null, components: [] });
  });
});
