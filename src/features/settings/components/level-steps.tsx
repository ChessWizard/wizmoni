'use client';

import { useId } from 'react';
import type { Level } from '@/core/auth/claims';
import { LEVELS } from '@/core/auth/claims';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';

export const LEVEL_TONE: Record<Level, string> = { none: 'lvl-none', view: 'lvl-view', operate: 'lvl-operate', configure: 'lvl-configure' };

export function LevelChip({ level }: { level: Level }) {
  const t = useTranslator();
  return <span className={cn('claim-chip', LEVEL_TONE[level])}>{t(`claims.level.${level}`)}</span>;
}

export function LevelSteps({ value, base, label, disabled, locked, onChange }: { value: Level; base: Level; label: string; disabled?: boolean; locked?: (level: Level) => boolean; onChange: (level: Level) => void }) {
  const t = useTranslator();
  const name = useId();
  const reached = LEVELS.indexOf(value);
  return (
    <fieldset className={cn('level-steps', LEVEL_TONE[value])} disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {LEVELS.map((level, index) => {
        const closed = Boolean(locked?.(level));
        return (
          <label
            key={level}
            className={cn('level-step', level === value && 'is-on', index < reached && 'is-under', level === base && 'is-default', closed && 'is-locked')}
            title={closed ? t('people.level.locked') : level === base ? t('people.level.default') : undefined}
          >
            <input type="radio" className="sr-only" name={name} value={level} checked={level === value} disabled={closed} onChange={() => onChange(level)} />
            <span>{t(`claims.level.${level}`)}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
