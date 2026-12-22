import type { Look } from '@/core/appearance/looks';
import { LOOK_LAYOUT } from '@/core/appearance/looks';
import { cn } from '@/shared/lib/cn';

const POINTS = '0,26 14,20 28,23 42,12 56,16 70,7 84,13 98,5 112,11 126,8 140,14';

export function LookPreview({ look, mode, sample }: { look: Look; mode: 'dark' | 'light'; sample: { title: string; button: string } }) {
  const layout = LOOK_LAYOUT[look];
  return (
    <div className="look-mini" data-look={look} data-theme={mode} data-mini={layout} aria-hidden="true">
      <div className="look-mini-top">
        <i className="look-mini-mark" />
        <i className="look-mini-line" />
        <i className="look-mini-avatar" />
      </div>
      <div className="look-mini-nav">
        {[0, 1, 2, 3, 4].map((index) => (
          <i key={index} className={cn(index === 1 && 'is-on')} />
        ))}
      </div>
      <div className="look-mini-page">
        <span className="look-mini-title">{sample.title}</span>
        <div className="look-mini-tiles">
          <span className="look-mini-card">
            <b>128</b>
            <i className="look-mini-chip is-ok" />
          </span>
          <span className="look-mini-card">
            <b>3</b>
            <i className="look-mini-chip is-crit" />
          </span>
        </div>
        <div className="look-mini-card is-chart">
          <svg viewBox="0 0 140 32" preserveAspectRatio="none">
            <polyline points={POINTS} />
          </svg>
        </div>
        <span className="look-mini-btn">{sample.button}</span>
      </div>
    </div>
  );
}
