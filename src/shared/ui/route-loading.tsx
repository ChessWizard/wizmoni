'use client';

import { usePathname } from 'next/navigation';
import { usePageFrame } from './page-frame';
import { PageHead } from './primitives';
import { routeSkeleton } from './route-skeleton';
import { BodySkeleton, PageSkeleton } from './skeleton';

export function RouteLoading() {
  const shape = routeSkeleton(usePathname() ?? '/');
  const frame = usePageFrame();
  if (!frame) return <PageSkeleton {...shape} />;
  return (
    <div className="page">
      <PageHead eyebrow={frame.eyebrow} title={frame.title} />
      <BodySkeleton layout={shape.layout} />
    </div>
  );
}
