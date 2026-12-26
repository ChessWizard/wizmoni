'use client';

import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useMemo } from 'react';
import type { Feature } from '@/core/auth/features';

const ClosedContext = createContext<ReadonlySet<Feature> | null>(null);

export function AccessProvider({ closed, children }: { closed: readonly Feature[]; children: ReactNode }) {
  const value = useMemo(() => new Set(closed), [closed]);
  return <ClosedContext.Provider value={value}>{children}</ClosedContext.Provider>;
}

export type Allowed = (feature: Feature) => boolean;

export function useAllowed(): Allowed {
  const closed = useContext(ClosedContext);
  return useCallback((feature) => closed !== null && !closed.has(feature), [closed]);
}
