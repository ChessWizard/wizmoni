'use client';

import { useMemo, useSyncExternalStore } from 'react';

export const PHONES = ['plain', 'iphone', 'iphoneSmall', 'pixel', 'galaxy'] as const;
export type PhoneKind = (typeof PHONES)[number];

export const CHAT_THEMES = ['panel', 'light', 'dark'] as const;
export type ChatTheme = (typeof CHAT_THEMES)[number];

export interface PhoneSpec {
  width: number;
  height: number;
  bezel: number;
  system: 'ios' | 'android';
  cut: 'island' | 'punch' | 'none';
}

export const PHONE_SPECS: Record<Exclude<PhoneKind, 'plain'>, PhoneSpec> = {
  iphone: { width: 430, height: 932, bezel: 11, system: 'ios', cut: 'island' },
  iphoneSmall: { width: 375, height: 667, bezel: 11, system: 'ios', cut: 'none' },
  pixel: { width: 412, height: 915, bezel: 10, system: 'android', cut: 'punch' },
  galaxy: { width: 360, height: 780, bezel: 9, system: 'android', cut: 'punch' },
};

export interface PhoneLook {
  phone: PhoneKind;
  theme: ChatTheme;
}

const KEY = 'wizmoni.phone';
const CHANGED = 'wizmoni:phone';
const START: PhoneLook = { phone: 'plain', theme: 'panel' };

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function chosen(raw: string | null): Partial<PhoneLook> {
  try {
    const value = JSON.parse(raw ?? '') as Partial<PhoneLook> | null;
    const phone = PHONES.find((item) => item === value?.phone);
    const theme = CHAT_THEMES.find((item) => item === value?.theme);
    return { ...(phone ? { phone } : {}), ...(theme ? { theme } : {}) };
  } catch {
    return {};
  }
}

function subscribe(changed: () => void): () => void {
  window.addEventListener('storage', changed);
  window.addEventListener(CHANGED, changed);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener(CHANGED, changed);
  };
}

export function setPhoneLook(change: Partial<PhoneLook>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...chosen(read()), ...change }));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function usePhoneLook(start: PhoneKind = START.phone): PhoneLook {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => ({ ...START, phone: start, ...chosen(raw) }), [raw, start]);
}
