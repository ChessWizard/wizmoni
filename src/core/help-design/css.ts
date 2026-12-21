import type { Design, Palette } from './model';

const FONT_STACKS: Record<Design['font'], string> = {
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  inter: "Inter, 'Inter var', system-ui, -apple-system, 'Segoe UI', sans-serif",
  humanist: "'Source Sans 3', 'Segoe UI', Candara, 'Gill Sans', system-ui, sans-serif",
  serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif",
  rounded: "ui-rounded, 'SF Pro Rounded', 'Nunito', 'Varela Round', system-ui, sans-serif",
  mono: "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace",
};

const RADIUS: Record<Design['radius'], string> = { none: '0px', sm: '4px', md: '8px', lg: '14px', xl: '22px' };
const SPACE: Record<Design['density'], string> = { compact: '0.8', comfortable: '1', spacious: '1.25' };
const SHADOW: Record<Design['shadow'], string> = {
  none: 'none',
  soft: '0 1px 2px rgba(15, 23, 42, 0.06), 0 4px 16px rgba(15, 23, 42, 0.06)',
  strong: '0 2px 4px rgba(15, 23, 42, 0.12), 0 12px 32px rgba(15, 23, 42, 0.16)',
};

function variables(palette: Palette): string {
  return [
    `--hc-accent: ${palette.accent}`,
    `--hc-accent-text: ${palette.accentText}`,
    `--hc-bg: ${palette.background}`,
    `--hc-surface: ${palette.surface}`,
    `--hc-text: ${palette.text}`,
    `--hc-muted: ${palette.muted}`,
    `--hc-border: ${palette.border}`,
    `--hc-link: ${palette.link}`,
    `--hc-header-bg: ${palette.headerBackground}`,
    `--hc-header-text: ${palette.headerText}`,
    `--hc-hero-from: ${palette.heroFrom}`,
    `--hc-hero-to: ${palette.heroTo}`,
    `--hc-hero-text: ${palette.heroText}`,
  ].join('; ');
}

export function designVariables(design: Design): string {
  return [
    `--hc-font: ${FONT_STACKS[design.font]}`,
    `--hc-heading-font: ${FONT_STACKS[design.headingFont]}`,
    `--hc-scale: ${design.scale}`,
    `--hc-radius: ${RADIUS[design.radius]}`,
    `--hc-space: ${SPACE[design.density]}`,
    `--hc-shadow: ${SHADOW[design.shadow]}`,
  ].join('; ');
}

export function designCss(design: Design, scope: string): string {
  const base = `${scope} { ${designVariables(design)}; ${variables(design.mode === 'dark' ? design.dark : design.light)}; }`;
  const dark = design.mode === 'auto' ? `@media (prefers-color-scheme: dark) { ${scope} { ${variables(design.dark)}; } }` : '';
  const toggled = `${scope}[data-hc-mode='dark'] { ${variables(design.dark)}; } ${scope}[data-hc-mode='light'] { ${variables(design.light)}; }`;
  const custom = cleanCustomCss(design.customCss);
  return [base, dark, toggled, custom ? `${scope} { ${custom} }` : ''].filter(Boolean).join('\n');
}

const BLOCKED = [/<\/?\s*(?:style|script)[^>]*>?/gi, /@import[^;]*;?/gi, /@charset[^;]*;?/gi, /@namespace[^;]*;?/gi, /expression\s*\(/gi, /javascript\s*:/gi, /vbscript\s*:/gi, /-moz-binding/gi, /behavior\s*:/gi];

export function cleanCustomCss(css: string): string {
  let out = css.replace(/\/\*[\s\S]*?\*\//g, '');
  out = out.replace(/url\(\s*(?!['"]?\s*(?:https:|data:image\/(?:png|jpeg|gif|webp|svg\+xml);))(?:[^()]|\([^()]*\))*\)/gi, 'none');
  for (const pattern of BLOCKED) out = out.replace(pattern, '');
  let depth = 0;
  for (const char of out) {
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    if (depth < 0) return '';
  }
  if (depth !== 0) return '';
  return out.replace(/</g, '').trim();
}

export function designClasses(design: Design): string[] {
  const parts = design.components;
  return [
    `hc-header-${parts.header.variant}`,
    parts.header.sticky ? 'hc-header-sticky' : '',
    `hc-hero-${parts.hero.variant}`,
    `hc-hero-${parts.hero.align}`,
    `hc-hero-size-${parts.hero.size}`,
    `hc-search-${parts.search.variant}`,
    `hc-search-size-${parts.search.size}`,
    `hc-sections-${parts.sections.variant}`,
    `hc-cols-${parts.sections.columns}`,
    `hc-list-${parts.list.variant}`,
    `hc-article-${parts.article.layout}`,
    `hc-width-${parts.article.width}`,
    `hc-callout-${parts.callout.variant}`,
    `hc-btn-${parts.button.variant}`,
    `hc-btn-${parts.button.shape}`,
    `hc-footer-${parts.footer.variant}`,
    `hc-density-${design.density}`,
  ].filter(Boolean);
}
