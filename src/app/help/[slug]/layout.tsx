import type { ReactNode } from 'react';
import { HelpTheme } from '@/features/help/components/help-site';
import { followsSystemTheme } from '@/features/help/site-data';

export default async function HelpSiteLayout({ children }: { children: ReactNode }) {
  const followSystem = await followsSystemTheme();
  return (
    <>
      {followSystem ? <HelpTheme /> : null}
      {children}
    </>
  );
}
