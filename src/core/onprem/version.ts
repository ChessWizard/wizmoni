export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

const PATTERN = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export const VERSION_MAX = 60;

export function parseVersion(text: string): Version | null {
  if (text.length > VERSION_MAX) return null;
  const match = PATTERN.exec(text.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ? match[4].split('.') : [] };
}

export function cleanVersion(text: string): string | null {
  const version = parseVersion(text);
  return version ? formatVersion(version) : null;
}

export function formatVersion(version: Version): string {
  return `${version.major}.${version.minor}.${version.patch}${version.pre.length ? `-${version.pre.join('.')}` : ''}`;
}

function comparePart(left: string, right: string): number {
  const leftNumber = /^\d+$/.test(left);
  const rightNumber = /^\d+$/.test(right);
  if (leftNumber && rightNumber) return Math.sign(Number(left) - Number(right));
  if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  const core = Math.sign(a.major - b.major) || Math.sign(a.minor - b.minor) || Math.sign(a.patch - b.patch);
  if (core) return core;
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0;
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    if (a.pre[index] === undefined) return -1;
    if (b.pre[index] === undefined) return 1;
    const part = comparePart(a.pre[index], b.pre[index]);
    if (part) return part;
  }
  return 0;
}

export function isNewer(version: string, than: string): boolean {
  return compareVersions(version, than) > 0;
}

export function lineOf(version: string): string {
  const parsed = parseVersion(version);
  return parsed ? `${parsed.major}.${parsed.minor}` : version;
}

export function lowestVersion(versions: readonly string[]): string | null {
  return versions.reduce<string | null>((lowest, version) => (lowest === null || compareVersions(version, lowest) < 0 ? version : lowest), null);
}
