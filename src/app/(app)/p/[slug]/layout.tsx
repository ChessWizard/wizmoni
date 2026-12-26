import type { ReactNode } from 'react';
import { closedFeatures } from '@/core/auth/claims';
import { AccessProvider } from '@/features/access/components/access-provider';
import { loadProject } from '@/features/projects/load';

export default async function ProjectLayout({ params, children }: { params: Promise<{ slug: string }>; children: ReactNode }) {
  const { slug } = await params;
  const project = await loadProject(slug);
  return <AccessProvider closed={closedFeatures(project.access)}>{children}</AccessProvider>;
}
