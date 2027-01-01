'use client';

import type { TextareaHTMLAttributes } from 'react';
import { CLAUDE_TEXT_MAX } from '@/core/claude/limits';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';

const NEAR = 0.8;

export const overLimit = (...texts: readonly string[]): boolean => texts.some((text) => text.length > CLAUDE_TEXT_MAX);

export function ClaudeTextCount({ value }: { value: string }) {
  const t = useTranslator();
  if (value.length < CLAUDE_TEXT_MAX * NEAR) return null;
  const over = overLimit(value);
  return (
    <span className={cn('small', over ? 'error-text' : 'hint')} role="status">
      {t(over ? 'claude.text.over' : 'claude.text.near', { used: value.length, max: CLAUDE_TEXT_MAX })}
    </span>
  );
}

export function ClaudeTextarea({ value, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'maxLength'> & { value: string }) {
  return (
    <>
      <textarea {...rest} value={value} />
      <ClaudeTextCount value={value} />
    </>
  );
}
