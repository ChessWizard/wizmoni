'use client';

import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useMemo } from 'react';
import type { Area } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';

const ClosedContext = createContext<ReadonlySet<Feature> | null>(null);
const AreasContext = createContext<ReadonlySet<Area>>(new Set());

/** What the person may not do here, and which parts of the console they can open. A provider without areas keeps those of the one around it. */
export function AccessProvider({ closed, areas, children }: { closed: readonly Feature[]; areas?: readonly Area[]; children: ReactNode }) {
  const value = useMemo(() => new Set(closed), [closed]);
  const around = useContext(AreasContext);
  const open = useMemo(() => (areas ? new Set(areas) : around), [areas, around]);
  return (
    <AreasContext.Provider value={open}>
      <ClosedContext.Provider value={value}>{children}</ClosedContext.Provider>
    </AreasContext.Provider>
  );
}

export type Allowed = (feature: Feature) => boolean;

export function useAllowed(): Allowed {
  const closed = useContext(ClosedContext);
  return useCallback((feature) => closed !== null && !closed.has(feature), [closed]);
}

/** Whether a link to a part of the console leads anywhere for the person who sees it. */
export const useCanOpen = (area: Area): boolean => useContext(AreasContext).has(area);
