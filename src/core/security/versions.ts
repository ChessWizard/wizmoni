export const VERSIONS_AS_OF = '2026-12-25';

export const VERSION_PRODUCTS = ['postgres', 'redis', 'valkey', 'clickhouse', 'nats', 'nginx', 'traefik', 'haproxy', 'envoy', 'apache', 'caddy', 'nextjs', 'nuxt', 'keycloak', 'zitadel'] as const;
export type VersionProduct = (typeof VERSION_PRODUCTS)[number];

interface ReleaseLine {
  line: string;
  until: string | null;
  latest: string;
}

const line = (name: string, until: string | null, latest: string): ReleaseLine => ({ line: name, until, latest });

const LINES: Record<VersionProduct, readonly ReleaseLine[]> = {
  postgres: [
    line('19', '2031-11-19', '19.0'),
    line('18', '2030-11-14', '18.7'),
    line('17', '2029-11-08', '17.12'),
    line('16', '2028-11-09', '16.16'),
    line('15', '2027-11-11', '15.20'),
    line('14', '2026-11-12', '14.25'),
    line('13', '2025-11-13', '13.23'),
    line('12', '2024-11-21', '12.22'),
    line('11', '2023-11-09', '11.22'),
    line('10', '2022-11-10', '10.23'),
    line('9.6', '2021-11-11', '9.6.24'),
    line('9.5', '2021-02-11', '9.5.25'),
  ],
  redis: [
    line('8.12', null, '8.12.2'),
    line('8.10', null, '8.10.5'),
    line('8.8', '2027-01-29', '8.8.6'),
    line('8.6', '2026-11-25', '8.6.10'),
    line('8.4', '2026-08-10', '8.4.10'),
    line('8.2', '2030-09-01', '8.2.13'),
    line('8.0', '2026-12-01', '8.0.6'),
    line('7.4', '2029-12-01', '7.4.12'),
    line('7.2', '2029-12-01', '7.2.17'),
    line('7.0', '2024-07-29', '7.0.15'),
    line('6.2', '2027-04-01', '6.2.24'),
    line('6.0', '2022-05-31', '6.0.20'),
  ],
  valkey: [line('9.2', '2031-11-19', '9.2.2'), line('9.1', '2031-05-19', '9.1.5'), line('9.0', '2028-10-21', '9.0.9'), line('8.1', '2030-03-31', '8.1.13'), line('8.0', '2027-09-15', '8.0.14'), line('7.2', '2029-04-16', '7.2.17')],
  clickhouse: [
    line('26.12', null, '26.12.7.8'),
    line('26.11', null, '26.11.31.17'),
    line('26.10', null, '26.10.41.13'),
    line('26.9', '2026-12-19', '26.9.59.12'),
    line('26.8', '2027-08-27', '26.8.76.5'),
    line('26.7', '2026-10-24', '26.7.37.6'),
    line('26.6', '2026-09-21', '26.6.8.7'),
    line('26.5', '2026-08-27', '26.5.7.64'),
    line('26.4', '2026-07-22', '26.4.5.143'),
    line('26.3', '2027-03-26', '26.3.85.2'),
    line('26.2', '2026-05-21', '26.2.19.43'),
    line('26.1', '2026-05-05', '26.1.12.23'),
  ],
  nats: [line('2.15', null, '2.15.4'), line('2.14', null, '2.14.11')],
  nginx: [line('1.31', null, '1.31.11'), line('1.30', null, '1.30.9'), line('1.29', '2026-05-13', '1.29.8'), line('1.28', '2026-04-14', '1.28.3'), line('1.27', '2025-06-24', '1.27.5'), line('1.26', '2025-04-23', '1.26.3'), line('1.25', '2024-05-29', '1.25.5'), line('1.24', '2024-04-23', '1.24.0'), line('1.23', '2023-05-23', '1.23.4'), line('1.22', '2023-04-11', '1.22.1')],
  traefik: [line('3.8', null, '3.8.3'), line('3.7', null, '3.7.23'), line('3.6', '2026-08-16', '3.6.25'), line('3.5', '2025-11-07', '3.5.6'), line('3.4', '2025-07-23', '3.4.5'), line('3.3', '2025-05-05', '3.3.7'), line('3.2', '2025-01-06', '3.2.5'), line('3.1', '2024-10-28', '3.1.7'), line('3.0', '2024-07-15', '3.0.4'), line('2.11', '2026-09-07', '2.11.67'), line('2.10', '2024-02-12', '2.10.7')],
  haproxy: [line('3.5', '2028-01-01', '3.5.2'), line('3.4', '2031-04-01', '3.4.11'), line('3.3', '2027-01-01', '3.3.21'), line('3.2', '2030-04-01', '3.2.31'), line('3.1', '2026-01-01', '3.1.17'), line('3.0', '2029-04-01', '3.0.35'), line('2.9', '2025-03-21', '2.9.15'), line('2.8', '2028-04-01', '2.8.35'), line('2.7', '2024-04-05', '2.7.12'), line('2.6', '2027-04-01', '2.6.39'), line('2.5', '2023-05-02', '2.5.14'), line('2.4', '2026-04-01', '2.4.36')],
  envoy: [line('1.40', '2027-10-13', '1.40.2'), line('1.39', '2027-07-14', '1.39.6'), line('1.38', '2027-04-23', '1.38.9'), line('1.37', '2027-01-13', '1.37.11'), line('1.36', '2026-10-14', '1.36.13'), line('1.35', '2026-07-23', '1.35.13'), line('1.34', '2026-04-15', '1.34.14'), line('1.33', '2026-01-14', '1.33.14'), line('1.32', '2025-10-15', '1.32.13')],
  apache: [line('2.4', null, '2.4.72'), line('2.2', '2017-07-11', '2.2.34')],
  caddy: [line('2', null, '2.11.9'), line('1', '2020-07-01', '1.0.5')],
  nextjs: [line('16', '2027-10-22', '16.5.3'), line('15', '2027-01-31', '15.5.31'), line('14', '2025-10-26', '14.2.35'), line('13', '2024-12-21', '13.5.11'), line('12', '2022-11-21', '12.3.7')],
  nuxt: [line('4', null, '4.7.1'), line('3', '2026-07-31', '3.21.11'), line('2', '2024-06-30', '2.18.1')],
  keycloak: [line('26.8', null, '26.8.4'), line('26.7', '2026-10-01', '26.7.5'), line('26.6', '2026-07-09', '26.6.4'), line('26.5', '2026-04-08', '26.5.7'), line('26.4', '2026-01-06', '26.4.7')],
  zitadel: [line('4', null, '4.23.2')],
};

export function versionParts(version: string): number[] {
  return (/\d+(?:\.\d+)*/.exec(version)?.[0] ?? '').split('.').filter(Boolean).map(Number);
}

export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export interface VersionState {
  product: VersionProduct;
  version: string;
  line: string;
  supported: boolean | null;
  until: string | null;
  latest: string | null;
  behind: boolean;
  newest: string;
}

export function versionState(product: VersionProduct, version: string, now: number): VersionState | null {
  const parts = versionParts(version);
  if (!parts.length) return null;
  const lines = LINES[product];
  const known = lines.find((item) => {
    const own = versionParts(item.line);
    return own.every((part, index) => parts[index] === part);
  });
  const newest = lines[0].latest;
  if (!known) {
    const older = lines.some((item) => compareVersions(version, item.line) > 0) ? null : false;
    return { product, version, line: parts.slice(0, 2).join('.'), supported: older, until: null, latest: null, behind: false, newest };
  }
  const supported = known.until === null || Date.parse(`${known.until}T23:59:59Z`) >= now;
  const exact = parts.length > versionParts(known.line).length;
  return { product, version, line: known.line, supported, until: known.until, latest: known.latest, behind: exact && compareVersions(version, known.latest) < 0, newest };
}
