'use client';

import { useState } from 'react';
import type { BotLimits } from '@/core/bots/limits';
import { BOT_LIMIT_RANGE } from '@/core/bots/limits';
import { tokensAbout } from '@/core/claude/limits';
import { useTranslator } from '@/shared/i18n/provider';

export function AmountField({ id, label, hint, value, range, disabled = false, onChange }: { id: string; label: string; hint?: string; value: number; range: { min: number; max: number }; disabled?: boolean; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const read = (text: string) => Math.max(range.min, Math.min(range.max, Math.round(Number(text)) || range.min));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        type="number"
        min={range.min}
        max={range.max}
        disabled={disabled}
        value={typed ?? value}
        onChange={(event) => {
          setTyped(event.target.value);
          onChange(read(event.target.value));
        }}
        onBlur={() => setTyped(null)}
      />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function BotLimitFields({ limits, files, onChange }: { limits: BotLimits; files: boolean; onChange: (limits: BotLimits) => void }) {
  const t = useTranslator();
  return (
    <div className="form-grid">
      <AmountField id="bot-files" label={t('bots.limits.files')} hint={t('bots.limits.filesHint', { max: BOT_LIMIT_RANGE.files.max })} value={limits.files} range={BOT_LIMIT_RANGE.files} disabled={!files} onChange={(value) => onChange({ ...limits, files: value })} />
      <AmountField id="bot-file-mb" label={t('bots.limits.fileMb')} hint={t('bots.limits.fileMbHint')} value={limits.fileMb} range={BOT_LIMIT_RANGE.fileMb} disabled={!files} onChange={(value) => onChange({ ...limits, fileMb: value })} />
      <AmountField id="bot-turns" label={t('bots.limits.turns')} hint={t('bots.limits.turnsHint')} value={limits.turns} range={BOT_LIMIT_RANGE.turns} onChange={(value) => onChange({ ...limits, turns: value })} />
    </div>
  );
}

const WORTH_TELLING = 2_000;

export function SentWithEveryMessage({ characters }: { characters: number }) {
  const t = useTranslator();
  return characters < WORTH_TELLING ? null : <> · {t('bots.text.everyMessage', { characters, tokens: tokensAbout(characters) })}</>;
}
