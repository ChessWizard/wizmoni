import type { CSSProperties, ReactNode } from 'react';
import type { Components, Design } from '@/core/help-design/model';

type Part = keyof Components;

function r(x: number, y: number, w: number, h: number, k: string, rx = 1): ReactNode {
  return <rect key={`${x}-${y}-${w}-${h}-${k}`} x={x} y={y} width={w} height={h} rx={rx} className={k} />;
}

function lines(x: number, y: number, w: number, count: number, gap = 4, k = 'k-m'): ReactNode[] {
  return Array.from({ length: count }, (_, index) => r(x, y + index * gap, index === count - 1 ? w * 0.6 : w, 1.6, k, 0.8));
}

const ART: Record<Part, Record<string, () => ReactNode[]>> = {
  header: {
    bar: () => [r(0, 0, 60, 9, 'k-s', 0), r(3, 2.5, 4, 4, 'k-a'), r(9, 3.7, 11, 1.8, 'k-t'), r(25, 2.2, 18, 4.6, 'k-l', 2.3), r(47, 3.7, 9, 1.6, 'k-m'), ...lines(6, 16, 48, 3, 5)],
    centered: () => [r(0, 0, 60, 15, 'k-s', 0), r(23, 2.4, 14, 2.2, 'k-t'), r(17, 7.5, 26, 4.6, 'k-l', 2.3), ...lines(6, 21, 48, 2, 5)],
    transparent: () => [r(0, 0, 60, 22, 'k-as', 0), r(3, 2.5, 4, 4, 'k-a'), r(9, 3.7, 11, 1.8, 'k-t'), r(47, 3.7, 9, 1.6, 'k-m'), r(16, 12, 28, 2.4, 'k-t'), ...lines(6, 27, 48, 2, 4)],
    minimal: () => [r(4, 3.5, 14, 2.2, 'k-t'), r(46, 3.7, 10, 1.6, 'k-m'), ...lines(6, 14, 48, 4, 5)],
  },
  hero: {
    gradient: () => [r(3, 3, 54, 24, 'k-a', 2), r(17, 9, 26, 2.6, 'k-w'), r(21, 13.5, 18, 1.6, 'k-w'), r(13, 18, 34, 5, 'k-w', 2.5)],
    solid: () => [r(3, 3, 54, 24, 'k-as', 2), r(17, 9, 26, 2.6, 'k-t'), r(21, 13.5, 18, 1.6, 'k-m'), r(13, 18, 34, 5, 'k-l', 2.5)],
    split: () => [r(3, 3, 54, 24, 'k-a', 2), r(7, 10, 20, 2.6, 'k-w'), r(7, 15, 16, 1.6, 'k-w'), r(7, 18.5, 12, 1.6, 'k-w'), r(32, 12.5, 21, 5, 'k-w', 2.5)],
    plain: () => [r(5, 8, 26, 3, 'k-t'), r(5, 13.5, 20, 1.6, 'k-m'), r(5, 18, 32, 5, 'k-l', 2.5)],
  },
  search: {
    pill: () => [r(6, 13, 48, 10, 'k-l', 5), r(10, 16.5, 3, 3, 'k-m', 1.5), r(16, 17.2, 18, 1.6, 'k-m'), r(43, 15, 9, 6, 'k-a', 3)],
    box: () => [r(6, 13, 48, 10, 'k-l', 1.5), r(10, 16.5, 3, 3, 'k-m', 1.5), r(16, 17.2, 18, 1.6, 'k-m'), r(43, 15, 9, 6, 'k-a', 1)],
    underline: () => [r(6, 22, 48, 1.4, 'k-a', 0), r(8, 16, 3, 3, 'k-m', 1.5), r(14, 16.8, 18, 1.6, 'k-m')],
  },
  sections: {
    cards: () => [0, 1, 2].flatMap((index) => [r(3 + index * 19, 5, 16, 26, 'k-l', 2), r(6 + index * 19, 8, 4, 4, 'k-as'), r(6 + index * 19, 15, 10, 1.6, 'k-t'), ...lines(6 + index * 19, 19, 9, 3, 3.2)]),
    tiles: () => [0, 1, 2].flatMap((index) => [r(3 + index * 19, 8, 16, 20, 'k-l', 2), r(8.5 + index * 19, 11, 5, 5, 'k-as', 1.5), r(6.5 + index * 19, 20, 9, 1.6, 'k-t')]),
    list: () => [0, 1, 2].flatMap((index) => [r(5, 6 + index * 9, 4, 4, 'k-as'), r(12, 6.8 + index * 9, 22, 1.6, 'k-t'), r(12, 9.6 + index * 9, 30, 1.4, 'k-m'), r(5, 13 + index * 9, 50, 0.6, 'k-m', 0)]),
    icons: () => [0, 1, 2].flatMap((index) => [r(3 + index * 19, 5, 16, 26, 'k-l', 2), r(7.5 + index * 19, 8, 7, 7, 'k-a', 3.5), r(6 + index * 19, 18, 10, 1.6, 'k-t'), ...lines(6 + index * 19, 22, 9, 2, 3.2)]),
  },
  list: {
    plain: () => [0, 1, 2, 3].flatMap((index) => [r(6, 6 + index * 7, 3, 3, 'k-a'), r(12, 6.8 + index * 7, 30, 1.6, 'k-t')]),
    divided: () => [0, 1, 2, 3].flatMap((index) => [r(6, 5 + index * 7, 3, 3, 'k-a'), r(12, 5.8 + index * 7, 30, 1.6, 'k-t'), r(4, 10 + index * 7, 52, 0.6, 'k-m', 0)]),
    cards: () => [0, 1].flatMap((row) => [0, 1].flatMap((col) => [r(4 + col * 27, 4 + row * 15, 25, 13, 'k-l', 2), r(7 + col * 27, 7 + row * 15, 3, 3, 'k-a'), r(7 + col * 27, 12 + row * 15, 15, 1.6, 'k-t')])),
  },
  article: {
    single: () => [r(14, 4, 32, 2.6, 'k-t'), ...lines(14, 10, 32, 5, 4.2)],
    'sidebar-left': () => [r(3, 3, 13, 30, 'k-s', 1.5), ...lines(5, 6, 9, 5, 4, 'k-m'), r(20, 4, 28, 2.6, 'k-t'), ...lines(20, 10, 34, 5, 4.2)],
    'sidebar-right': () => [r(44, 3, 13, 30, 'k-s', 1.5), ...lines(46, 6, 9, 5, 4, 'k-m'), r(4, 4, 28, 2.6, 'k-t'), ...lines(4, 10, 36, 5, 4.2)],
  },
  callout: {
    soft: () => [r(5, 8, 50, 20, 'k-as', 2), r(9, 12, 4, 4, 'k-a', 2), ...lines(16, 13, 34, 3, 4)],
    bordered: () => [r(5, 8, 50, 20, 'k-l', 2), r(5, 8, 2.4, 20, 'k-a', 0), r(10, 12, 4, 4, 'k-a', 2), ...lines(17, 13, 33, 3, 4)],
    solid: () => [r(5, 8, 50, 20, 'k-a', 2), r(9, 12, 4, 4, 'k-w', 2), r(16, 13, 34, 1.6, 'k-w'), r(16, 17, 34, 1.6, 'k-w'), r(16, 21, 20, 1.6, 'k-w')],
  },
  button: {
    solid: () => [r(12, 12, 36, 12, 'k-a', 3), r(20, 17.2, 20, 1.6, 'k-w')],
    outline: () => [r(12, 12, 36, 12, 'k-al', 3), r(20, 17.2, 20, 1.6, 'k-a')],
    soft: () => [r(12, 12, 36, 12, 'k-as', 3), r(20, 17.2, 20, 1.6, 'k-a')],
  },
  footer: {
    simple: () => [...lines(6, 4, 48, 3, 5), r(0, 25, 60, 0.6, 'k-m', 0), r(10, 29.5, 10, 1.6, 'k-m'), r(25, 29.5, 10, 1.6, 'k-m'), r(40, 29.5, 10, 1.6, 'k-m')],
    columns: () => [...lines(6, 3, 48, 2, 5), r(0, 14, 60, 22, 'k-s', 0), r(5, 18, 14, 2, 'k-t'), ...lines(5, 23, 18, 2, 4), ...lines(30, 18, 10, 3, 4), ...lines(46, 18, 9, 2, 4)],
    minimal: () => [...lines(6, 4, 48, 4, 5), r(22, 29.5, 16, 1.6, 'k-m')],
  },
};

export function MiniArt({ part, value }: { part: Part; value: string }) {
  const draw = ART[part][value];
  return (
    <svg className="hs-mini" viewBox="0 0 60 36" aria-hidden="true" focusable="false">
      <rect x={0} y={0} width={60} height={36} className="k-bg" />
      {draw ? draw() : null}
    </svg>
  );
}

export function Swatch({ design }: { design: Design }) {
  const palette = design.mode === 'dark' ? design.dark : design.light;
  const hero: CSSProperties = design.components.hero.variant === 'plain' ? { background: palette.background } : design.components.hero.variant === 'solid' ? { background: palette.heroFrom } : { background: `linear-gradient(135deg, ${palette.heroFrom}, ${palette.heroTo})` };
  const radius = { none: 0, sm: 2, md: 4, lg: 6, xl: 9 }[design.radius];
  return (
    <span className="hs-swatch" style={{ background: palette.background, borderRadius: radius + 2 }} aria-hidden="true">
      <span className="hs-swatch-head" style={{ background: palette.headerBackground }}>
        <span className="hs-swatch-dot" style={{ background: palette.accent }} />
        <span className="hs-swatch-dot" style={{ background: palette.headerText, opacity: 0.6 }} />
      </span>
      <span className="hs-swatch-hero" style={hero}>
        <span className="hs-swatch-bar" style={{ background: design.components.hero.variant === 'plain' ? palette.text : palette.heroText }} />
      </span>
      <span className="hs-swatch-body">
        {[0, 1, 2].map((index) => (
          <span key={index} className="hs-swatch-card" style={{ background: palette.surface, borderColor: palette.border, borderRadius: radius }} />
        ))}
      </span>
    </span>
  );
}
