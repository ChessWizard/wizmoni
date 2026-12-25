export const INSTALL_ACCESS = ['connected', 'limited', 'offline'] as const;
export type InstallAccess = (typeof INSTALL_ACCESS)[number];

export const ACCESS_ABILITIES = ['reports', 'licence', 'releases', 'images', 'managed', 'remote'] as const;
export type AccessAbility = (typeof ACCESS_ABILITIES)[number];
export type AccessTraits = Record<AccessAbility, boolean>;

export const ACCESS_TRAITS: Record<InstallAccess, AccessTraits> = {
  connected: { reports: true, licence: true, releases: true, images: true, managed: true, remote: true },
  limited: { reports: false, licence: false, releases: false, images: true, managed: false, remote: false },
  offline: { reports: false, licence: false, releases: false, images: false, managed: false, remote: false },
};

export const UPGRADE_MODES = ['customer', 'managed', 'bundle'] as const;
export type UpgradeMode = (typeof UPGRADE_MODES)[number];

export function isAccess(value: unknown): value is InstallAccess {
  return typeof value === 'string' && (INSTALL_ACCESS as readonly string[]).includes(value);
}

export function accessOf(value: string): InstallAccess {
  return isAccess(value) ? value : 'offline';
}

export function can(access: string, ability: AccessAbility): boolean {
  return ACCESS_TRAITS[accessOf(access)][ability];
}

const NEEDS: Record<UpgradeMode, AccessAbility | null> = { customer: 'releases', managed: 'managed', bundle: null };

export function modesFor(access: string): UpgradeMode[] {
  return UPGRADE_MODES.filter((mode) => {
    const ability = NEEDS[mode];
    return ability === null || can(access, ability);
  });
}

export function modeFor(access: string, wanted: string): UpgradeMode {
  const modes = modesFor(access);
  return modes.find((mode) => mode === wanted) ?? modes[0];
}
