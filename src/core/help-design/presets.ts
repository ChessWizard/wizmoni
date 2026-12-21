import type { Design, DesignInput, Palette } from './model';
import { DARK, DEFAULT_BLOCKS, LIGHT, defaultDesign, designSchema } from './model';

export interface Preset {
  id: string;
  design: Design;
}

function palette(base: Palette, patch: Partial<Palette>): Palette {
  return { ...base, ...patch };
}

function make(id: string, input: Omit<DesignInput, 'preset' | 'light' | 'dark' | 'blocks'> & { light?: Partial<Palette>; dark?: Partial<Palette>; blocks?: DesignInput['blocks'] }): Preset {
  return {
    id,
    design: designSchema.parse({
      ...input,
      preset: id,
      light: palette(LIGHT, input.light ?? {}),
      dark: palette(DARK, input.dark ?? {}),
      components: input.components ?? {},
      blocks: input.blocks ?? DEFAULT_BLOCKS,
    }),
  };
}

export const PRESETS: readonly Preset[] = [
  { id: 'default', design: defaultDesign() },
  make('minimal', {
    font: 'inter',
    headingFont: 'inter',
    radius: 'sm',
    shadow: 'none',
    light: { accent: '#111827', link: '#111827', heroFrom: '#ffffff', heroTo: '#ffffff', heroText: '#111827', surface: '#fafafa' },
    dark: { accent: '#f5f5f5', accentText: '#0a0a0a', background: '#0a0a0a', surface: '#141414', heroFrom: '#0a0a0a', heroTo: '#0a0a0a', border: '#262626' },
    components: { header: { variant: 'minimal' }, hero: { variant: 'plain', align: 'left', size: 'sm' }, search: { variant: 'underline' }, sections: { variant: 'list', columns: 2 }, list: { variant: 'plain' }, button: { variant: 'outline', shape: 'square' }, footer: { variant: 'minimal' } },
  }),
  make('midnight', {
    mode: 'dark',
    font: 'inter',
    headingFont: 'inter',
    radius: 'lg',
    shadow: 'strong',
    dark: { accent: '#a78bfa', link: '#c4b5fd', heroFrom: '#1e1b4b', heroTo: '#4c1d95', background: '#0c0a1d', surface: '#15122b', border: '#2a2550' },
    light: { accent: '#7c3aed', link: '#6d28d9', heroFrom: '#312e81', heroTo: '#7c3aed' },
    components: { header: { variant: 'transparent' }, hero: { variant: 'gradient', size: 'lg' }, sections: { variant: 'tiles' }, button: { shape: 'pill' } },
  }),
  make('friendly', {
    font: 'rounded',
    headingFont: 'rounded',
    radius: 'xl',
    density: 'spacious',
    light: { accent: '#f97316', link: '#c2410c', heroFrom: '#fb923c', heroTo: '#f43f5e', surface: '#fff7ed', border: '#fde3cf' },
    dark: { accent: '#fb923c', link: '#fdba74' },
    components: { hero: { variant: 'gradient', size: 'lg' }, search: { variant: 'pill' }, sections: { variant: 'icons', columns: 3 }, list: { variant: 'cards' }, button: { shape: 'pill', variant: 'soft' }, callout: { variant: 'solid' } },
  }),
  make('corporate', {
    font: 'humanist',
    headingFont: 'serif',
    radius: 'sm',
    density: 'comfortable',
    light: { accent: '#0f766e', link: '#0f766e', heroFrom: '#134e4a', heroTo: '#0f766e', headerBackground: '#134e4a', headerText: '#ffffff' },
    dark: { accent: '#2dd4bf', accentText: '#042f2e', link: '#5eead4' },
    components: { header: { variant: 'bar' }, hero: { variant: 'split', align: 'left' }, search: { variant: 'box' }, sections: { variant: 'cards', columns: 4 }, callout: { variant: 'bordered' }, footer: { variant: 'columns' } },
  }),
  make('docs', {
    font: 'system',
    headingFont: 'system',
    radius: 'md',
    density: 'compact',
    shadow: 'none',
    light: { accent: '#0ea5e9', link: '#0369a1', heroFrom: '#f0f9ff', heroTo: '#e0f2fe', heroText: '#0c4a6e' },
    dark: { accent: '#38bdf8', accentText: '#082f49', link: '#7dd3fc' },
    components: { header: { variant: 'bar' }, hero: { variant: 'solid', align: 'left', size: 'sm' }, search: { variant: 'box', size: 'md' }, sections: { variant: 'list', columns: 2 }, article: { layout: 'sidebar-left', toc: true, width: 'wide' }, callout: { variant: 'bordered' } },
    blocks: [
      { id: 'search', type: 'search' },
      { id: 'sections', type: 'sections', limit: 24 },
      { id: 'recent', type: 'recent' },
    ],
  }),
];

export function presetOf(id: string): Preset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0];
}

export function applyPreset(current: Design, id: string, keepBlocks = true): Design {
  const preset = presetOf(id).design;
  return { ...preset, blocks: keepBlocks ? current.blocks : preset.blocks, customCss: current.customCss };
}
