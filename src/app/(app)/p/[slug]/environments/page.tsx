import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { loadEnvironments } from '@/services/environments/view';
import { EnvironmentsScreen } from '@/features/environments/components/environments-screen';
import type { EnvTab } from '@/features/environments/tabs';
import { ENV_TABS } from '@/features/environments/tabs';
import { loadProject } from '@/features/projects/load';

export default async function EnvironmentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; env?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  if (!permits(project.access, 'environments', 'view') && !permits(project.access, 'secrets', 'view')) notFound();
  const data = await loadEnvironments({ id: project.id, slug: project.slug, name: project.name }, { id: user.id, role: project.role, access: project.access });
  const tab: EnvTab = (ENV_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as EnvTab) : 'values';
  return <EnvironmentsScreen data={data} tab={tab} selected={query.env ?? null} />;
}
