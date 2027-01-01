import type { Severity } from '../../rules/types';
import type { AttackReading, AttackRoute, AttackSource, AttackStage, AttackType } from '../attacks';
import type { AttackStatus } from '../campaigns';
import type { ScanDepth } from '../checks';
import type { EvidenceWords } from '../evidence';
import type { GuideSubject } from '../guides';
import type { ReportLanguage, ScanReportSettings } from '../report-settings';
import type { ScanResultRow, ScanStatus, ScanTrigger } from '../scans';

export const REPORT_SUBJECTS = ['scan', 'posture', 'resource', 'attack'] as const;
export type ReportSubject = (typeof REPORT_SUBJECTS)[number];

export const isReportSubject = (value: unknown): value is ReportSubject => typeof value === 'string' && (REPORT_SUBJECTS as readonly string[]).includes(value);

export interface ReportRun {
  id: string;
  trigger: ScanTrigger;
  status: ScanStatus;
  depth: ScanDepth;
  startedAt: number;
  finishedAt: number | null;
  resources: number;
  checks: number;
  opened: number;
  resolved: number;
  by: string | null;
  source: { name: string; version: string; file: string } | null;
  error: string | null;
}

export interface ReportAttack {
  id: string;
  type: AttackType;
  stage: AttackStage;
  severity: Severity;
  status: AttackStatus;
  startedAt: number;
  lastSeenAt: number;
  endedAt: number | null;
  requests: number;
  peakPerMinute: number;
  addresses: number;
  sources: readonly AttackSource[];
  routes: readonly AttackRoute[];
  answers: AttackReading['answers'];
  partial: boolean;
  resourceId: string | null;
  resourceName: string;
}

export interface ReportBlock {
  address: string;
  method: string;
  place: string;
  status: string;
  standing: string;
  reason: string;
  by: string | null;
  createdAt: number;
  expiresAt: number | null;
  error: string | null;
}

export interface ReportRisk {
  check: string;
  rule: string;
  title: string;
  resourceName: string;
  severity: Severity;
  note: string;
  by: string;
  at: number;
  until: number | null;
}

/** Everything one security report says, before it is written in any format. */
export interface ReportData {
  subject: ReportSubject;
  name: string;
  project: string;
  link: string;
  at: number;
  timeZone: string | null;
  run: ReportRun | null;
  contents: ScanReportSettings['contents'];
  results: readonly ScanResultRow[];
  attacks: readonly ReportAttack[] | null;
  attacksSince: number | null;
  blocks: readonly ReportBlock[];
  risks: readonly ReportRisk[];
  subjects: Readonly<Record<string, GuideSubject>>;
}

export interface ReportWords extends EvidenceWords {
  language: ReportLanguage;
  percent: (share: number) => string;
  duration: (ms: number) => string;
}
