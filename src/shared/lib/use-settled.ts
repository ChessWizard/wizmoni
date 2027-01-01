'use client';

import { useEffect, useState } from 'react';

/** A value once it has stayed the same for a while, so that something slow does not run at every key. */
export function useSettled<T>(value: T, ms = 500): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(() => value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
