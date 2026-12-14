import { can } from '@/core/auth/roles';
import { projectMembers } from '@/services/auth/access';
import { requireUser } from '@/services/auth/guard';
import { scanTargets } from '@/services/costs/savings';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { securityRows, securitySettings } from '@/services/security/scan';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { loadProject } from '@/features/projects/load';
import { AccessView } from '@/features/security/components/access-view';
import { ExposureView } from '@/features/security/components/exposure-view';
import { KeysView } from '@/features/security/components/keys-view';
import { SecurityOverview } from '@/features/security/components/security-overview';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['overview', 'exposure', 'keys', 'access'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { overview: 'shield', exposure: 'globe', keys: 'key', access: 'users' };

export default async function SecurityPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug }, search] = await Promise.all([params, searchParams]);
  const [user, project, t] = await Promise.all([requireUser(), loadProject(slug), serverTranslator()]);
  const requested = typeof search.tab === 'string' ? search.tab : '';
  const tab: Tab = (TABS as readonly string[]).includes(requested) ? (requested as Tab) : 'overview';
  const base = `/p/${project.slug}/security`;
  const canOperate = can(project.role, 'operate');
  const canConfigure = can(project.role, 'configure');

  let body: React.ReactNode = null;
  if (tab === 'overview') {
    const [rows, settings, targets] = await Promise.all([securityRows(project.id), securitySettings(project.id), scanTargets(project.id)]);
    body = <SecurityOverview projectId={project.id} slug={project.slug} rows={rows} settings={settings} accounts={targets.map((target) => target.account)} canOperate={canOperate} canConfigure={canConfigure} />;
  } else if (tab === 'exposure') {
    const [rows, settings, resources] = await Promise.all([securityRows(project.id), securitySettings(project.id), prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } })]);
    body = <ExposureView projectId={project.id} slug={project.slug} rows={rows.filter((row) => row.kind === 'open-port')} settings={settings} resources={Object.fromEntries(resources.map((resource) => [resource.id, resource.name]))} canOperate={canOperate} />;
  } else if (tab === 'keys') {
    const [rows, settings] = await Promise.all([securityRows(project.id), securitySettings(project.id)]);
    body = <KeysView projectId={project.id} slug={project.slug} rows={rows.filter((row) => row.kind !== 'open-port')} settings={settings} canOperate={canOperate} canConfigure={canConfigure} />;
  } else {
    const access = await projectMembers(project.id);
    body = <AccessView projectId={project.id} meId={user.id} myRole={project.role} restricted={access.restricted} members={access.members} canConfigure={canConfigure} />;
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.security')} title={t('security.title')} lede={t('security.lede')} />
      <TabNav label={t('security.title')} skeleton="tiles" items={TABS.map((item) => ({ href: item === 'overview' ? base : `${base}?tab=${item}`, label: t(`security.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
