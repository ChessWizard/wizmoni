'use client';

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { DashboardRange } from '@/core/dashboards/model';

interface WidgetSource {
  share: string | null;
}

const SourceContext = createContext<WidgetSource>({ share: null });

export function WidgetSourceProvider({ share, children }: { share: string; children: ReactNode }) {
  return <SourceContext.Provider value={{ share }}>{children}</SourceContext.Provider>;
}

export function useWidgetSource(): WidgetSource {
  return useContext(SourceContext);
}

export function sharedWidgetUrl(share: string, widgetId: string, range: DashboardRange): string {
  return `/api/shared/${encodeURIComponent(share)}/widget/${encodeURIComponent(widgetId)}?range=${range}`;
}
