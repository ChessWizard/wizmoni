'use client';

import Link from 'next/link';
import { useCallback, useRef, useState, useTransition } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { ThemeChoice } from '@/shared/lib/preferences';
import { applyTheme } from '@/shared/lib/preferences';
import { useDismiss } from '@/shared/lib/use-dismiss';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { signOut } from '@/features/auth/actions';

const THEMES: { id: ThemeChoice; icon: IconName }[] = [
  { id: 'light', icon: 'sun' },
  { id: 'dark', icon: 'moon' },
  { id: 'system', icon: 'settings' },
];

/** The signed-in person: who they are, this browser's theme, their account, and signing out. */
export function UserMenu({ user, theme }: { user: { name: string; email: string }; theme: ThemeChoice }) {
  const t = useTranslator();
  const [, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<ThemeChoice>(theme);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);

  return (
    <div className="menu" ref={root}>
      <button
        type="button"
        className="menu-btn user-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.account')}
        title={user.email}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar" aria-hidden="true">
          {user.name.trim().charAt(0).toUpperCase() || '?'}
        </span>
        <span className="user-name trunc">{user.name}</span>
        <Icon name="down" size={13} className="menu-caret" />
      </button>
      {open ? (
        <div className="menu-pop" role="menu" aria-label={t('nav.account')}>
          <div className="menu-head">
            <b className="trunc">{user.name}</b>
            <span className="xs faint trunc">{user.email}</span>
          </div>
          <div className="menu-label xs faint">{t('settings.theme')}</div>
          <div className="theme-choice" role="radiogroup" aria-label={t('settings.theme')}>
            {THEMES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={choice === item.id}
                className={cn('theme-option', choice === item.id && 'is-on')}
                onClick={() => {
                  setChoice(item.id);
                  applyTheme(item.id);
                }}
              >
                <Icon name={item.icon} size={14} />
                <span>{t(`settings.theme.${item.id}`)}</span>
              </button>
            ))}
          </div>
          <Link href="/settings?tab=account" role="menuitem" className="menu-item" onClick={() => setOpen(false)}>
            <Icon name="users" size={16} />
            <span className="grow">{t('nav.myAccount')}</span>
          </Link>
          <Link href="/oncall" role="menuitem" className="menu-item" onClick={() => setOpen(false)}>
            <Icon name="phoneScreen" size={16} />
            <span className="grow">{t('nav.oncall')}</span>
          </Link>
          <button type="button" role="menuitem" className="menu-item" onClick={() => start(() => signOut())}>
            <Icon name="logout" size={16} />
            <span className="grow">{t('nav.signOut')}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
