import { DEFAULT_EXPIRY_STEPS } from '@/core/certs/types';
import type { Feature } from '@/core/auth/features';
import { allows, permits } from '@/core/auth/claims';
import { openTabs, tabOf } from '@/core/auth/tabs';
import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUPS } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import { failingIn } from '@/core/security/scans';
import { clientIp } from '@/core/dashboards/share';
import { isPrivateIp } from '@/core/web/access-log';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { projectMembers } from '@/services/auth/access';
import { claimsWithoutLimits, templateClaims } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { listCertificates } from '@/services/certs/store';
import { cloudAccounts } from '@/services/cloud/accounts';
import { repairLog, securityAccounts } from '@/services/cloudsec';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { activeAttacks, attackHistory, listAttacks, watchedList } from '@/services/security/attacks';
import { blockPlaces, proxyOptions } from '@/services/security/block-places';
import { blockedCount, listBlocks } from '@/services/security/blocks';
import { runningScan } from '@/services/security/engine';
import { subjectsFor } from '@/services/security/guides';
import { listOwnChecks } from '@/services/security/own-checks';
import { certExpirySteps, securityRows, securitySettings } from '@/services/security/scan';
import { postureTrend, scanProfiles, scanRuns, securityPosture } from '@/services/security/scans';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { loadProjectArea } from '@/features/projects/load';
import { CertificatesArea } from '@/features/certificates/components/certificates-area';
import { AccessView } from '@/features/security/components/access-view';
import { AttacksView } from '@/features/security/components/attacks-view';
import { CloudView } from '@/features/security/components/cloud-view';
import { ExposureView } from '@/features/security/components/exposure-view';
import { InventoryPanel } from '@/features/security/components/inventory-panel';
import { KeysView } from '@/features/security/components/keys-view';
import { PostureView } from '@/features/security/components/posture-view';
import type { Subjects } from '@/features/security/components/problem-parts';
import { GuideSubjects } from '@/features/security/components/problem-parts';
import { SecurityClaude } from '@/features/security/components/security-claude';
import { ScannedArea } from '@/features/security/components/scanned-area';
import { ScansView } from '@/features/security/components/scans-view';
import { SecuritySettingsView } from '@/features/security/components/security-settings';
import { flowNames, protectionFlows } from '@/features/flows/load';
import { scanOptions } from '@/features/security/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['overview', 'scans', 'attacks', 'exposure', 'cloud', 'keys', 'certificates', 'access', 'settings'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { overview: 'shield', scans: 'list', attacks: 'target', exposure: 'globe', cloud: 'cloud', keys: 'key', certificates: 'lock', access: 'users', settings: 'settings' };
const TAB_FEATURE: Partial<Record<Tab, Feature>> = { scans: 'security.scans', attacks: 'security.attacks', exposure: 'security.exposure', cloud: 'security.cloud', keys: 'security.keys', certificates: 'security.certificates', access: 'security.members', settings: 'security.settings' };
const HISTORY_DAYS = 14;

export default async function SecurityPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug }, search] = await Promise.all([params, searchParams]);
  const [user, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'security'), serverTranslator()]);
  const asked = (name: string) => (typeof search[name] === 'string' ? (search[name] as string) : '');
  const tabs = openTabs(project.access, TABS, TAB_FEATURE);
  const tab = tabOf(asked('tab'), tabs);
  if (!tab) notFound();
  const base = `/p/${project.slug}/security`;

  let body: React.ReactNode = null;
  let subjects: Subjects = {};
  if (tab === 'overview') {
    const profiles = await scanProfiles(project.id);
    const [found, attacks, runs, trend, settings, options] = await Promise.all([
      securityPosture(project.id),
      allows(project.access, 'security.attacks') ? activeAttacks(project.id) : null,
      scanRuns(project.id, { limit: 6 }),
      postureTrend(project.id),
      securitySettings(project.id),
      scanOptions(project.id),
    ]);
    const posture = { posture: found.posture, plan: found.plan, checkedAt: found.checkedAt, accepted: found.accepted };
    subjects = await subjectsFor(project.id, found.plan.flatMap((step) => step.targets.map((target) => target.resourceId)));
    body = <PostureView projectId={project.id} slug={project.slug} posture={posture} attacks={attacks} runs={runs.rows} trend={trend} profiles={profiles} settings={{ watch: settings.watch }} options={options} extra={<SecurityClaude projectId={project.id} slug={project.slug} subject={{ type: 'posture', id: '' }} title={t('security.claude.chatTitle.posture')} />} />;
  } else if (tab === 'scans') {
    const profiles = await scanProfiles(project.id);
    const profileId = profiles.some((profile) => profile.id === asked('profile')) ? asked('profile') : null;
    const active = runningScan(project.id);
    const [runs, latest, options, own] = await Promise.all([scanRuns(project.id, { profileId }), active ? scanRuns(project.id, { limit: 3 }) : null, scanOptions(project.id), listOwnChecks(project.id)]);
    const rows = runs.rows;
    body = <ScansView projectId={project.id} slug={project.slug} profiles={profiles} profileId={profileId} runs={{ items: rows, next: runs.more ? String(rows[rows.length - 1].startedAt) : null }} running={latest?.rows.find((run) => run.status === 'RUNNING') ?? null} options={options} own={own} />;
  } else if (tab === 'attacks') {
    const watched = await watchedList(project.id);
    const status = ATTACK_STATUSES.find((item) => item === asked('status')) ?? ('' as AttackStatus | '');
    const group = ATTACK_GROUPS.find((item) => item === asked('group')) ?? ('' as AttackGroup | '');
    const resourceId = watched.some((item) => item.id === asked('resource')) ? asked('resource') : '';
    const all = asked('all') === '1';
    const seesFlows = permits(project.access, 'flows', 'view');
    const part = asked('part') === 'blocks' ? 'blocks' : asked('part') === 'watch' ? 'watch' : asked('part') === 'flows' && seesFlows ? 'flows' : 'attacks';
    const [first, history, blocks, places, settings, flows, names] = await Promise.all([
      listAttacks(project.id, { status: status || null, group: group || null, resourceId: resourceId || null, minSeverity: all ? null : 'WARN' }),
      attackHistory(project.id, HISTORY_DAYS),
      listBlocks(project.id, { limit: 500 }),
      blockPlaces(project.id),
      securitySettings(project.id),
      seesFlows ? protectionFlows(project.id) : null,
      seesFlows ? flowNames(project.id, t.locale) : null,
    ]);
    body = (
      <AttacksView
        projectId={project.id}
        slug={project.slug}
        part={part}
        first={{ items: first.rows, next: first.more ? String(first.rows[first.rows.length - 1].lastSeenAt) : null }}
        filter={{ status, group, resourceId, all }}
        history={history}
        blocks={blocks}
        places={places}
        watched={watched}
        watch={{ enabled: settings.watch.enabled, everyMin: settings.watch.everyMin, watchedAt: settings.watchedAt }}
        blocking={settings.blocking}
        flows={flows && names ? { rows: flows, names } : null}
      />
    );
  } else if (tab === 'exposure') {
    const [rows, settings, resources, accounts, found] = await Promise.all([securityRows(project.id), securitySettings(project.id), prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }), cloudAccounts(project.id), securityPosture(project.id)]);
    subjects = await subjectsFor(project.id, failingIn(found.results));
    body = (
      <div className="stack-lg">
        <ScannedArea projectId={project.id} slug={project.slug} area="exposure" rows={found.results} checkedAt={found.checkedAt} />
        <InventoryPanel projectId={project.id} settings={settings} accounts={accounts.map((account) => account.label)} />
        <ExposureView projectId={project.id} slug={project.slug} rows={rows.filter((row) => row.kind === 'open-port')} settings={settings} resources={Object.fromEntries(resources.map((resource) => [resource.id, resource.name]))} />
      </div>
    );
  } else if (tab === 'cloud') {
    const [accounts, log, sent] = await Promise.all([securityAccounts(project.id), repairLog(project.id), headers()]);
    const own = clientIp(sent);
    body = <CloudView projectId={project.id} slug={project.slug} accounts={accounts} log={log} ownAddress={own && !isPrivateIp(own) ? own : null} />;
  } else if (tab === 'keys') {
    const [rows, settings, steps, found] = await Promise.all([securityRows(project.id), securitySettings(project.id), certExpirySteps(project.id), securityPosture(project.id)]);
    subjects = await subjectsFor(project.id, failingIn(found.results));
    body = (
      <div className="stack-lg">
        <KeysView projectId={project.id} slug={project.slug} rows={rows.filter((row) => row.kind !== 'open-port')} settings={settings} certSteps={steps ?? DEFAULT_EXPIRY_STEPS} />
        <ScannedArea projectId={project.id} slug={project.slug} area="secrets" rows={found.results} checkedAt={found.checkedAt} />
      </div>
    );
  } else if (tab === 'certificates') {
    const [rows, resources, steps] = await Promise.all([listCertificates(project.id), prisma.resource.findMany({ where: { projectId: project.id }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }), certExpirySteps(project.id)]);
    body = <CertificatesArea projectId={project.id} slug={project.slug} rows={rows} resources={resources} steps={steps ?? DEFAULT_EXPIRY_STEPS} />;
  } else if (tab === 'access') {
    const [access, roles, own] = await Promise.all([projectMembers(project.id), templateClaims(), claimsWithoutLimits(user.id, project.id)]);
    body = <AccessView projectId={project.id} meId={user.id} myRole={project.role} own={own ?? project.access.claims} roles={roles} limits={access.limits} restricted={access.restricted} members={access.members} />;
  } else {
    const places = await blockPlaces(project.id);
    const [settings, watched, options, targets, proxies, blocked] = await Promise.all([securitySettings(project.id), watchedList(project.id), scanOptions(project.id), cloudAccounts(project.id), proxyOptions(project.id), blockedCount(project.id)]);
    body = (
      <SecuritySettingsView
        projectId={project.id}
        slug={project.slug}
        settings={settings}
        resources={watched}
        channels={options.channels}
        accounts={targets.map(({ cloud, place, credentialId, label }) => ({ cloud, account: place, credentialId, label }))}
        places={places}
        proxies={proxies}
        blocked={blocked}
      />
    );
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.govern')} title={t('security.title')} lede={t('security.lede')} />
      <TabNav label={t('security.title')} skeleton="tiles" items={tabs.map((item) => ({ href: item === 'overview' ? base : `${base}?tab=${item}`, label: t(`security.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      <GuideSubjects subjects={subjects}>{body}</GuideSubjects>
    </div>
  );
}
