import type { WebPreset } from './model';

export interface PresetSketch {
  header: string;
  headerText: string;
  background: string;
  text: string;
  bot: string;
  user: string;
  userText: string;
  line: string;
  accent: string;
  radius: number;
  font: 'sans' | 'serif' | 'mono';
}

/** The main colors of the SDK's themes, for the preview in the console. The full themes live in @wizmoni/sdk. */
export const PRESET_SKETCH: Record<WebPreset, PresetSketch> = {
  aurora: { header: 'linear-gradient(120deg, #5B5BF6, #7C4DF0 55%, #0E7FA6)', headerText: '#FFFFFF', background: '#FFFFFF', text: '#1B1836', bot: '#F2F1FD', user: 'linear-gradient(120deg, #5B5BF6, #7C4DF0)', userText: '#FFFFFF', line: '#E6E3F8', accent: '#5B4FE9', radius: 18, font: 'sans' },
  classic: { header: '#1D4ED8', headerText: '#FFFFFF', background: '#FFFFFF', text: '#0F172A', bot: '#F1F4F9', user: '#1D4ED8', userText: '#FFFFFF', line: '#E2E8F0', accent: '#1D4ED8', radius: 14, font: 'sans' },
  minimal: { header: '#FFFFFF', headerText: '#111111', background: '#FFFFFF', text: '#111111', bot: '#FFFFFF', user: '#111111', userText: '#FFFFFF', line: '#E5E5E5', accent: '#111111', radius: 10, font: 'sans' },
  midnight: { header: '#11182E', headerText: '#EAF0FF', background: '#0B1020', text: '#E6ECFF', bot: '#172040', user: '#8FA8FF', userText: '#0B1020', line: '#25304F', accent: '#8FA8FF', radius: 16, font: 'sans' },
  paper: { header: '#F3EADB', headerText: '#3B2A1A', background: '#FBF7EF', text: '#3B2A1A', bot: '#F3EADB', user: '#8A4B1F', userText: '#FFFFFF', line: '#E4D7C1', accent: '#8A4B1F', radius: 6, font: 'serif' },
  glass: { header: 'rgba(255, 255, 255, .55)', headerText: '#0B2540', background: 'linear-gradient(160deg, #DDF1FF, #EFE9FF 60%, #FFEAF4)', text: '#0B2540', bot: 'rgba(255, 255, 255, .7)', user: '#0369A1', userText: '#FFFFFF', line: 'rgba(11, 37, 64, .12)', accent: '#0369A1', radius: 20, font: 'sans' },
  candy: { header: 'linear-gradient(120deg, #DB2777, #C026D3)', headerText: '#FFFFFF', background: '#FFF7FC', text: '#4A1034', bot: '#FFE4F3', user: '#BE185D', userText: '#FFFFFF', line: '#FBCFE8', accent: '#BE185D', radius: 22, font: 'sans' },
  forest: { header: '#166534', headerText: '#FFFFFF', background: '#F8FBF6', text: '#14301F', bot: '#E6F2E5', user: '#166534', userText: '#FFFFFF', line: '#CFE3CF', accent: '#166534', radius: 14, font: 'sans' },
  sunset: { header: 'linear-gradient(120deg, #C2410C, #DB2777)', headerText: '#FFFFFF', background: '#FFFAF6', text: '#431407', bot: '#FFEFE4', user: 'linear-gradient(120deg, #C2410C, #BE185D)', userText: '#FFFFFF', line: '#FCD9C2', accent: '#C2410C', radius: 18, font: 'sans' },
  terminal: { header: '#0C1A12', headerText: '#7CFFB2', background: '#07110B', text: '#C8F7DA', bot: '#0C1A12', user: '#3DDC84', userText: '#04140A', line: '#1C3A29', accent: '#3DDC84', radius: 2, font: 'mono' },
  brutal: { header: '#FFD60A', headerText: '#000000', background: '#FFFFFF', text: '#000000', bot: '#FFFFFF', user: '#000000', userText: '#FFD60A', line: '#000000', accent: '#000000', radius: 0, font: 'sans' },
  contrast: { header: '#000000', headerText: '#FFFFFF', background: '#FFFFFF', text: '#000000', bot: '#FFFFFF', user: '#0033CC', userText: '#FFFFFF', line: '#000000', accent: '#0033CC', radius: 8, font: 'sans' },
};

function channel(value: number): number {
  const share = value / 255;
  return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

/** Black or white, whichever reads better on a color such as #4F46E5. */
export function inkOn(color: string): '#FFFFFF' | '#111111' {
  const value = Number.parseInt(color.slice(1), 16);
  const light = 0.2126 * channel((value >> 16) & 255) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255);
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.0556 ? '#FFFFFF' : '#111111';
}

/** These keep their own header and only take the color for what stands out. */
const QUIET: ReadonlySet<WebPreset> = new Set(['minimal', 'midnight', 'paper', 'glass', 'terminal']);
const GRADIENT: ReadonlySet<WebPreset> = new Set(['aurora', 'candy', 'sunset']);

function shaded(color: string, toward: 0 | 255): string {
  const value = Number.parseInt(color.slice(1), 16);
  const parts = [16, 8, 0].map((shift) => Math.round(((value >> shift) & 255) * 0.78 + toward * 0.22));
  return `#${parts.map((part) => part.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function sketchOf(preset: WebPreset, accent: string): PresetSketch {
  const base = PRESET_SKETCH[preset];
  if (!/^#[0-9a-fA-F]{6}$/.test(accent)) return base;
  const ink = inkOn(accent);
  const fill = GRADIENT.has(preset) ? `linear-gradient(120deg, ${accent}, ${shaded(accent, ink === '#FFFFFF' ? 0 : 255)})` : accent;
  return { ...base, accent, user: fill, userText: ink, ...(QUIET.has(preset) ? {} : { header: fill, headerText: ink }) };
}
