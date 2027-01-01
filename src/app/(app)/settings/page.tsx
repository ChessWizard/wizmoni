import { grantableScopes } from '@/core/api/grants';
import { can } from '@/core/auth/roles';
import { isAgentOnline } from '@/core/agent/protocol';
import { claudeOf, listAgents, pendingPairing } from '@/services/agent/registry';
import { apiUrl } from '@/services/api/address';
import { apiKeyRows } from '@/services/api/keys';
import { liveApiServers } from '@/services/api/servers';
import { exportCredentials, listAuditExports } from '@/services/audit/export';
import { requireUser } from '@/services/auth/guard';
import { isProjectRole } from '@/core/auth/access';
import { DEFAULT_CLAIMS, allows, parseClaims } from '@/core/auth/claims';
import { accessFor, holdsPermission, templateClaims } from '@/services/auth/claims';
import { assistantGrantsOf, roleAssistantDefaults } from '@/services/auth/assistant-access';
import { DEFAULT_ASSISTANT, parseAssistant } from '@/core/claude/access';
import type { AccessCatalog } from '@/features/settings/components/roles-panel';
import { invitationState, listInvitations, projectsOfInvitation } from '@/services/auth/invitations';
import { redirectUri, ssoView } from '@/services/auth/sso';
import { branding, storedBranding } from '@/services/branding/branding';
import { claudeCodeStatus } from '@/services/claude/engines';
import { modelOptions } from '@/services/claude/models';
import { prisma } from '@/services/db/client';
import { storageStatus } from '@/services/metrics/maintenance';
import { storedAppearance } from '@/services/panel/appearance';
import { getTheme } from '@/services/panel/locale';
import { mailView } from '@/services/mail/settings';
import { publicUrl } from '@/services/paths';
import { anthropicKey, assistantSettings, consoleSettings, maskedAnthropicKey, retentionSettings } from '@/services/settings/settings';
import type { SettingsData } from '@/features/settings/components/console-settings-screen';
import { ConsoleSettingsScreen } from '@/features/settings/components/console-settings-screen';
import type { SettingsTab } from '@/features/settings/tabs';
import { SETTINGS_TABS } from '@/features/settings/tabs';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { searchView } from '@/services/knowledge/view';
import { version } from '../../../../package.json';

async function accessCatalog(): Promise<AccessCatalog> {
  const [roles, assistant, projects] = await Promise.all([templateClaims(), roleAssistantDefaults(), prisma.project.findMany({ orderBy: { name: 'asc' }, select: { slug: true, name: true, restricted: true } })]);
  return { roles, defaults: DEFAULT_CLAIMS, assistant, assistantDefaults: DEFAULT_ASSISTANT, projects };
}

function checkedAt(): number {
  return Date.now();
}

/** Loads only what the open tab shows, so a tab with slow checks (Claude Code, storage) costs nothing elsewhere. */
export default async function ConsoleSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; user?: string }> }) {
  const user = await requireUser();
  const [canAdmin, canConfigure, access, query] = await Promise.all([holdsPermission(user, 'admin'), holdsPermission(user, 'configure'), accessFor(user, user.role), searchParams]);
  const tabs = SETTINGS_TABS.filter((item) => (item === 'appearance' ? user.role === 'OWNER' : item === 'api' ? allows(access, 'bots.api') : item === 'people' || item === 'roles' || item === 'mail' || item === 'security' ? canAdmin : item === 'data' || item === 'assistant' ? canConfigure : true));
  const requested = query.tab as SettingsTab | 'slack' | undefined;
  if (requested === 'slack') redirect('/bots');
  const tab: SettingsTab = requested && tabs.includes(requested) ? requested : 'general';
  const data: SettingsData = {};

  if (tab === 'general') {
    const [retention, general, brand, stored] = await Promise.all([retentionSettings(), consoleSettings(), branding(), canAdmin ? storedBranding() : Promise.resolve(null)]);
    data.general = {
      retention: { notificationDays: retention.notificationDays },
      console: { targetUtilization: general.targetUtilization },
      brand: { name: brand.name, description: brand.description, logoUrl: brand.logoUrl, faviconUrl: brand.faviconUrl },
      storedBrand: stored ? { name: stored.name, description: stored.description } : null,
    };
  } else if (tab === 'appearance') {
    const { changedAt, changedBy } = await storedAppearance();
    data.appearance = { changedAt, changedBy };
  } else if (tab === 'roles') {
    const [catalog, own] = await Promise.all([accessCatalog(), accessFor(user, user.role)]);
    data.roles = { catalog, own: own.claims };
  } else if (tab === 'people') {
    const [users, invitations, catalog, own, grants] = await Promise.all([
      prisma.user.findMany({ orderBy: { createdAt: 'asc' }, include: { memberships: { include: { project: { select: { slug: true } } } } } }),
      listInvitations(),
      accessCatalog(),
      accessFor(user, user.role),
      assistantGrantsOf(user.id),
    ]);
    data.people = {
      catalog,
      own: { claims: own.claims, grants },
      selected: query.user ?? null,
      users: users.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        disabled: row.disabled,
        createdAt: row.createdAt.getTime(),
        lastLoginAt: row.lastLoginAt?.getTime() ?? null,
        claims: parseClaims(row.claims),
        assistant: parseAssistant(row.assistant),
        allProjects: row.allProjects,
        projects: row.memberships.flatMap((member) => (isProjectRole(member.role) ? [{ slug: member.project.slug, role: member.role, claims: parseClaims(member.claims) }] : [])),
      })),
      invitations: invitations.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        state: invitationState(row),
        createdAt: row.createdAt.getTime(),
        expiresAt: row.expiresAt.getTime(),
        allProjects: row.allProjects,
        projects: projectsOfInvitation(row).length,
      })),
    };
  } else if (tab === 'assistant') {
    const [assistant, key, masked, cli, models, agents] = await Promise.all([assistantSettings(), anthropicKey(), maskedAnthropicKey(), claudeCodeStatus(), modelOptions(), listAgents(user.id)]);
    const now = checkedAt();
    data.assistant = {
      assistant: { fallbacks: assistant.fallbacks, history: assistant.history, sandbox: assistant.sandbox, chat: assistant.chat, analysis: assistant.analysis, auto: assistant.auto, review: assistant.review },
      ready: {
        key: { masked, source: key.source },
        cli: { available: cli.available, version: cli.version, error: cli.error, flags: cli.flags },
        machines: {
          online: agents.filter((agent) => {
            const claude = claudeOf(agent);
            return claude.available && claude.loggedIn !== false && isAgentOnline(agent.lastSeenAt?.getTime() ?? null, now);
          }).length,
          total: agents.length,
        },
        models,
      },
      ...(canAdmin ? { search: await searchView() } : {}),
    };
  } else if (tab === 'api') {
    const [keys, bots, servers] = await Promise.all([apiKeyRows(), prisma.bot.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }), liveApiServers()]);
    data.api = { keys, bots, servers, url: apiUrl(), version, grantable: grantableScopes(access) };
  } else if (tab === 'machines') {
    const [agents, pairing] = await Promise.all([listAgents(user.id), pendingPairing(user.id)]);
    data.machines = {
      machines: agents.map((agent) => {
        const claude = claudeOf(agent);
        return {
          id: agent.id,
          name: agent.name,
          hostname: agent.hostname,
          platform: agent.platform,
          version: agent.version,
          lastSeenAt: agent.lastSeenAt?.getTime() ?? null,
          createdAt: agent.createdAt.getTime(),
          claude: { available: claude.available, version: claude.version, email: claude.email, flags: claude.flags, loggedIn: claude.loggedIn },
        };
      }),
      pendingPairing: pairing ? { expiresAt: pairing.expiresAt.getTime() } : null,
    };
  } else if (tab === 'security') {
    const list = await headers();
    const host = list.get('x-forwarded-host') ?? list.get('host') ?? 'localhost';
    const origin = `${list.get('x-forwarded-proto') ?? 'http'}://${host}`;
    const [sso, exports, credentials] = await Promise.all([ssoView(), listAuditExports(), exportCredentials()]);
    data.security = { sso, redirectUri: redirectUri(origin), stable: Boolean(publicUrl()), exports, credentials };
  } else if (tab === 'mail') {
    data.mail = { view: await mailView() };
  } else if (tab === 'data') {
    const retention = await retentionSettings();
    data.data = { retention, storage: await storageStatus(retention) };
  } else {
    data.account = { theme: await getTheme() };
  }

  return (
    <ConsoleSettingsScreen
      tab={tab}
      tabs={tabs}
      data={data}
      panelUrl={publicUrl() ?? null}
      me={{ id: user.id, name: user.name, email: user.email, role: user.role }}
      canConfigure={canConfigure}
      canPair={can(user.role, 'operate')}
    />
  );
}
