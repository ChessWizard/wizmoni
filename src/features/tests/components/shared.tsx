'use client';

import type { ScenarioType, StepState, TestEndReason, TestTarget, TestVerdict } from '@/core/tests/model';
import type { RiskLevel } from '@/core/tests/risk';
import type { Note } from '@/core/tests/sandbox';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { VerdictChip } from '@/features/planning/components/shared';

type Translate = ReturnType<typeof useTranslator>;

const RISK_TONE: Record<RiskLevel, 'ok' | 'warn' | 'crit' | 'muted'> = { 'read-only': 'ok', writes: 'warn', load: 'warn', disruptive: 'crit' };
const STEP_TONE: Record<StepState, 'ok' | 'crit' | 'accent' | 'muted'> = { pending: 'muted', running: 'accent', passed: 'ok', failed: 'crit', skipped: 'muted' };

export function RiskChip({ level }: { level: RiskLevel }) {
  const t = useTranslator();
  return <Chip tone={RISK_TONE[level]}>{t(`tests.risk.${level}` as MessageKey)}</Chip>;
}

export function TargetChip({ target }: { target: TestTarget }) {
  const t = useTranslator();
  return <Chip tone={target === 'sandbox' ? 'accent' : 'muted'}>{t(`tests.target.${target}` as MessageKey)}</Chip>;
}

export function typeLabel(t: Translate, type: ScenarioType): string {
  return t(`tests.type.${type}` as MessageKey);
}

export function RunState({ status, verdict }: { status: string; verdict: TestVerdict | null }) {
  const t = useTranslator();
  if (status === 'running' || status === 'queued') {
    return (
      <Chip tone="accent">
        <Icon name="refresh" size={12} className="spin" />
        {t('tests.status.running')}
      </Chip>
    );
  }
  return <VerdictChip verdict={verdict} />;
}

export function StepChip({ state }: { state: StepState }) {
  const t = useTranslator();
  return <Chip tone={STEP_TONE[state]}>{t(`tests.stepState.${state}` as MessageKey)}</Chip>;
}

export function endReasonText(t: Translate, reason: TestEndReason | null): string {
  return reason ? t(`tests.end.${reason}` as MessageKey) : '';
}

export function noteText(t: Translate, note: Note): string {
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(note.params ?? {})) params[name] = /^tests\.error\.[a-zA-Z]+$/.test(value) ? t(value as MessageKey) : value;
  return t(note.key as MessageKey, params);
}

export function errorText(t: Translate, error: string): string {
  return /^[a-z]+(\.[a-zA-Z0-9-]+)+$/.test(error) ? t(error as MessageKey) : error;
}

export function useSeconds() {
  const t = useTranslator();
  return (seconds: number): string => (seconds >= 120 ? t('tests.minutes', { n: String(Math.round((seconds / 60) * 10) / 10) }) : t('tests.seconds', { n: String(Math.round(seconds)) }));
}

export { VerdictChip };
