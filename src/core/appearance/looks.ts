import { z } from 'zod';

export const LOOKS = ['observatory', 'control', 'classic', 'report', 'terminal', 'glass', 'contrast'] as const;
export type Look = (typeof LOOKS)[number];

export const DEFAULT_LOOK: Look = 'observatory';

export const LOOK_LAYOUTS = ['side', 'bar', 'top', 'split'] as const;
export type LookLayout = (typeof LOOK_LAYOUTS)[number];

export const LOOK_LAYOUT: Record<Look, LookLayout> = {
  observatory: 'side',
  control: 'split',
  classic: 'bar',
  report: 'top',
  terminal: 'side',
  glass: 'side',
  contrast: 'side',
};

export const COLOR_MODES = ['dark', 'light', 'system'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export const appearanceInputSchema = z.object({ look: z.enum(LOOKS), mode: z.enum(COLOR_MODES) });
export type AppearanceInput = z.infer<typeof appearanceInputSchema>;

export const appearanceSchema = z.object({
  look: z.enum(LOOKS).catch(DEFAULT_LOOK),
  mode: z.enum(COLOR_MODES).catch('dark'),
  changedAt: z.number().int().nullable().catch(null),
  changedBy: z.string().nullable().catch(null),
});
export type StoredAppearance = z.infer<typeof appearanceSchema>;

export interface ShownAppearance {
  saved: Look;
  mode: ColorMode;
  preview: Look | null;
  ownMode: boolean;
}

export const LOOK_COOKIE = 'wizmoni_look';
export const SURFACE_HEADER = 'x-wizmoni-surface';

export function isLook(value: unknown): value is Look {
  return typeof value === 'string' && (LOOKS as readonly string[]).includes(value);
}

export function isColorMode(value: unknown): value is ColorMode {
  return typeof value === 'string' && (COLOR_MODES as readonly string[]).includes(value);
}

export function parseAppearance(value: unknown): StoredAppearance {
  return appearanceSchema.parse(value && typeof value === 'object' ? value : {});
}

const PUBLIC_PAGES = /^\/(?:status|help|d)(?:\/|$)/;

export function isConsolePage(pathname: string): boolean {
  return pathname.startsWith('/') && !PUBLIC_PAGES.test(pathname);
}

export function previewLook(cookie: string | undefined, saved: Look, role: string | null): Look | null {
  return role === 'OWNER' && isLook(cookie) && cookie !== saved ? cookie : null;
}
