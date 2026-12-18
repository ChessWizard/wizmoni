import { can } from '@/core/auth/roles';
import { isAgentOnline } from '@/core/agent/protocol';
import { claudeOf, listAgents, pendingPairing } from '@/services/agent/registry';
import { exportCredentials, listAuditExports } from '@/services/audit/export';
import { requireUser } from '@/services/auth/guard';
import { invitationState, listInvitations } from '@/services/auth/invitations';
import { redirectUri, ssoView } from '@/services/auth/sso';
import { branding, storedBranding } from '@/services/branding/branding';
import { claudeCodeStatus } from '@/services/claude/engines';
import { modelOptions } from '@/services/claude/models';
import { prisma } from '@/services/db/client';
import { storageStatus } from '@/services/metrics/maintenance';
import { getTheme } from '@/services/panel/locale';
import { mailView } from '@/services/mail/settings';
import { listBotViews } from '@/services/slack/bots';
import { publicUrl } from '@/services/paths';
import { anthropicKey, assistantSettings, consoleSettings, maskedAnthropicKey, retentionSettings } from '@/services/settings/settings';
import type { SettingsData } from '@/features/settings/components/console-settings-screen';
import { ConsoleSettingsScreen } from '@/features/settings/components/console-settings-screen';
import type { SettingsTab } from '@/features/settings/tabs';
import { SETTINGS_TABS } from '@/features/settings/tabs';
import { headers } from 'next/headers';

function checkedAt(): number {
  return Date.now();
}

/** Loads only what the open tab shows, so a tab with slow checks (Claude Code, storage) costs nothing elsewhere. */
export default async function ConsoleSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const canAdmin = can(user.role, 'admin');
  const canConfigure = can(user.role, 'configure');
  const tabs = SETTINGS_TABS.filter((item) => (item === 'people' || item === 'mail' || item === 'security' || item === 'slack' ? canAdmin : item === 'data' || item === 'assistant' ? canConfigure : true));
  const requested = (await searchParams).tab as SettingsTab | undefined;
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
  } else if (tab === 'people') {
    const [users, invitations] = await Promise.all([prisma.user.findMany({ orderBy: { createdAt: 'asc' } }), listInvitations()]);
    data.people = {
      users: users.map((row) => ({ id: row.id, email: row.email, name: row.name, role: row.role, disabled: row.disabled, lastLoginAt: row.lastLoginAt?.getTime() ?? null })),
      invitations: invitations.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        state: invitationState(row),
        createdAt: row.createdAt.getTime(),
        expiresAt: row.expiresAt.getTime(),
      })),
    };
  } else if (tab === 'assistant') {
    const [assistant, key, masked, cli, models, agents] = await Promise.all([assistantSettings(), anthropicKey(), maskedAnthropicKey(), claudeCodeStatus(), modelOptions(), listAgents(user.id)]);
    const now = checkedAt();
    data.assistant = {
      assistant: { fallbacks: assistant.fallbacks, history: assistant.history, chat: assistant.chat, analysis: assistant.analysis, auto: assistant.auto, review: assistant.review },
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
    };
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
  } else if (tab === 'slack') {
    const [bots, projects, users] = await Promise.all([
      listBotViews(),
      prisma.project.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: 'asc' } }),
      prisma.user.findMany({ where: { disabled: false }, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } }),
    ]);
    data.slack = { bots, projects, users, jobsOn: (process.env.WIZMONI_JOBS ?? 'on').toLowerCase() !== 'off' };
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
