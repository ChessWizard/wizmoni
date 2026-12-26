'use client';

import { useEffect } from 'react';
import type { RefObject } from 'react';

export function useFitHeight(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => element.style.setProperty('--convo-top', `${Math.max(0, Math.round(element.getBoundingClientRect().top + window.scrollY))}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer && element.previousElementSibling) observer.observe(element.previousElementSibling);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref]);
}
