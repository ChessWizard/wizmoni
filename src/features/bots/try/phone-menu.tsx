'use client';

import { useRef, useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { useDismiss } from '@/shared/lib/use-dismiss';
import { Icon } from '@/shared/ui/icons';
import type { PhoneKind } from './look';
import { CHAT_THEMES, PHONES, setPhoneLook, usePhoneLook } from './look';

export function PhoneMenu({ start }: { start?: PhoneKind }) {
  const t = useTranslator();
  const look = usePhoneLook(start);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useDismiss(open, () => setOpen(false), root);
  return (
    <div className="menu" ref={root}>
      <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={t('botflow.phone.look')} title={t('botflow.phone.look')} onClick={() => setOpen((value) => !value)}>
        <Icon name="phoneScreen" size={16} />
      </button>
      {open ? (
        <div className="menu-pop bt-look" role="menu">
          <span className="bt-look-head">{t('botflow.phone.device')}</span>
          {PHONES.map((phone) => (
            <button key={phone} type="button" role="menuitemradio" aria-checked={look.phone === phone} className="menu-item" onClick={() => setPhoneLook({ phone })}>
              <span>{t(`botflow.phone.device.${phone}`)}</span>
              {look.phone === phone ? <Icon name="check" size={14} /> : null}
            </button>
          ))}
          <span className="bt-look-head">{t('botflow.phone.theme')}</span>
          {CHAT_THEMES.map((theme) => (
            <button key={theme} type="button" role="menuitemradio" aria-checked={look.theme === theme} className="menu-item" onClick={() => setPhoneLook({ theme })}>
              <span>{t(`botflow.phone.theme.${theme}`)}</span>
              {look.theme === theme ? <Icon name="check" size={14} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
