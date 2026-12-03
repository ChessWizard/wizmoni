'use client';

import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Chip } from './primitives';

export type SeverityName = 'INFO' | 'WARN' | 'CRIT';
export type StatusName = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

const SEVERITY_TONE = { CRIT: 'crit', WARN: 'warn', INFO: 'info' } as const;
const SEVERITY_LABEL: Record<SeverityName, MessageKey> = {
  CRIT: 'severity.CRIT',
  WARN: 'severity.WARN',
  INFO: 'severity.INFO',
};

export function SeverityChip({ severity }: { severity: SeverityName }) {
  const t = useTranslator();
  return <Chip tone={SEVERITY_TONE[severity]}>{t(SEVERITY_LABEL[severity])}</Chip>;
}

const STATUS_TONE: Record<StatusName, string> = { UP: 'ok', DEGRADED: 'warn', DOWN: 'crit', UNKNOWN: 'idle' };
const STATUS_LABEL: Record<StatusName, MessageKey> = {
  UP: 'status.UP',
  DEGRADED: 'status.DEGRADED',
  DOWN: 'status.DOWN',
  UNKNOWN: 'status.UNKNOWN',
};

export function StatusDot({ status }: { status: StatusName }) {
  return <span className={cn('dot', STATUS_TONE[status])} />;
}

export function StatusChip({ status }: { status: StatusName }) {
  const t = useTranslator();
  const tone = status === 'UP' ? 'ok' : status === 'DEGRADED' ? 'warn' : status === 'DOWN' ? 'crit' : 'muted';
  return (
    <Chip tone={tone}>
      <StatusDot status={status} />
      {t(STATUS_LABEL[status])}
    </Chip>
  );
}
