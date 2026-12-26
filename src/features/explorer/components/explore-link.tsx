'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Feature } from '@/core/auth/features';
import { useAllowed } from '@/features/access/components/access-provider';
import { ButtonLink } from '@/shared/ui/primitives';

export function ExploreButton({ href, children, feature = 'resources.explorer', large }: { href: string; children: ReactNode; feature?: Feature; large?: boolean }) {
  const allowed = useAllowed();
  if (!allowed(feature)) return null;
  return (
    <ButtonLink small={!large} variant={large ? 'default' : 'ghost'} href={href} icon="terminal">
      {children}
    </ButtonLink>
  );
}

export function ExploreText({ href, children }: { href: string; children: ReactNode }) {
  const allowed = useAllowed();
  return allowed('resources.explorer') ? <Link href={href}>{children}</Link> : <>{children}</>;
}
