'use client';

import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';

/** The size of an element's content box, kept up to date; zero until it is measured. */
export function useBox<T extends HTMLElement = HTMLDivElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const width = Math.floor(entries[0].contentRect.width);
      const height = Math.floor(entries[0].contentRect.height);
      setBox((current) => (current.width === width && current.height === height ? current : { width, height }));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, box];
}
