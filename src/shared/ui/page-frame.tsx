'use client';

import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';

interface PageFrame {
  eyebrow: ReactNode;
  title: ReactNode;
  tabs: ReactNode;
}

const PageFrameContext = createContext<PageFrame | null>(null);

export function PageFrameProvider({ eyebrow, title, tabs, children }: PageFrame & { children: ReactNode }) {
  return <PageFrameContext value={{ eyebrow, title, tabs }}>{children}</PageFrameContext>;
}

export function usePageFrame(): PageFrame | null {
  return useContext(PageFrameContext);
}

export function PageTabs() {
  return useContext(PageFrameContext)?.tabs ?? null;
}
