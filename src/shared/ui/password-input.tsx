'use client';

import { useState } from 'react';
import type { InputHTMLAttributes, Ref } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from './icons';

export function PasswordInput({ className, style, disabled, ref, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { ref?: Ref<HTMLInputElement> }) {
  const t = useTranslator();
  const [shown, setShown] = useState(false);
  const small = className?.split(/\s+/).includes('input-sm');
  return (
    <span className={cn('password-field', className?.split(/\s+/).includes('grow') && 'grow', small && 'is-sm')} style={style}>
      <input {...props} ref={ref} className={className} disabled={disabled} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setShown((value) => !value)}
        disabled={disabled}
        aria-label={shown ? t('common.hideSecret') : t('common.showSecret')}
        aria-pressed={shown}
        title={shown ? t('common.hideSecret') : t('common.showSecret')}
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} size={small ? 14 : 16} />
      </button>
    </span>
  );
}
