'use client';

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { BoardPeriod } from '@/core/dashboards/model';
import { isDashboardWindow } from '@/core/dashboards/model';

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

export function sharedWidgetUrl(share: string, widgetId: string, period: BoardPeriod): string {
  const query = isDashboardWindow(period) ? `from=${period.from}&to=${period.to}` : `range=${period}`;
  return `/api/shared/${encodeURIComponent(share)}/widget/${encodeURIComponent(widgetId)}?${query}`;
}
