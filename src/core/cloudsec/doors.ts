import type { PortRange } from '../security/ports';
import { KNOWN_PORTS } from '../security/ports';
import type { Severity } from '../rules/types';
import type { CloudIssue, CloudScope, Fact, Repair } from './model';
import { fact, issueOf } from './model';

/** A rule that lets the whole internet in, whatever the cloud calls it. */
export interface OpenDoor {
  id: string;
  name: string;
  network: string;
  sources: string[];
  /** Every port and protocol. */
  all: boolean;
  tcp: PortRange[];
  targets: string;
  /** Things with a public address behind the rule; null when that could not be read. */
  reached: number | null;
  url: string | null;
  repairs: Repair[];
}

const behind = (reached: number | null): Record<string, string | number> => (reached === null ? { behind: 'msg:cloudsec.behind.unknown' } : reached ? { behind: 'msg:cloudsec.behind.some', reached } : { behind: 'msg:cloudsec.behind.none' });
const portText = ({ from, to }: PortRange): string => (from === to ? String(from) : `${from}-${to}`);
const isWide = (range: PortRange): boolean => range.from <= 1 && range.to >= 65_535;

/** What an open rule means: every port, a port of a database or a console, or nothing worth a word, such as the ports of a website. */
export function doorIssues(scope: CloudScope, doors: readonly OpenDoor[]): CloudIssue[] {
  return doors.flatMap((door) => {
    const all = door.all || door.tcp.some(isWide);
    const known = KNOWN_PORTS.filter((port) => door.tcp.some((range) => range.from <= port.to && port.from <= range.to));
    if (!all && !known.length) return [];
    const worst: Severity = all || known.some((port) => port.risk === 'critical') ? 'CRIT' : 'WARN';
    const ports = all ? '1-65535' : [...new Set(known.map(portText))].slice(0, 6).join(', ');
    const facts: (Fact | null)[] = [fact('ports', all ? '1-65535' : [...new Set(known.map((port) => `${portText(port)} (${port.service})`))].join(', ')), fact('sources', door.sources.join(', ')), fact('network', door.network), fact('targets', door.targets), fact('reached', door.reached)];
    return [issueOf(scope, all ? 'network.all_open' : 'network.admin_open', door.reached === 0 ? 'INFO' : worst, { id: door.id, name: door.name, place: door.network, params: { ports, ...behind(door.reached) }, facts, url: door.url, repairs: door.repairs })];
  });
}
