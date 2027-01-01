'use client';

import type { CSSProperties } from 'react';
import type { WebAppearance } from '@/core/webchat/model';
import type { PresetSketch } from '@/core/webchat/presets';
import { sketchOf } from '@/core/webchat/presets';
import { readPlace } from '@/core/sdk/settings';
import { PictureShown } from '@/features/pictures/picture-shown';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';

const FONT: Record<PresetSketch['font'], string> = { sans: 'inherit', serif: 'Georgia, "Times New Roman", serif', mono: 'var(--font-mono)' };

export function sketchStyle(sketch: PresetSketch): CSSProperties {
  return {
    '--wp-header': sketch.header,
    '--wp-header-text': sketch.headerText,
    '--wp-bg': sketch.background,
    '--wp-text': sketch.text,
    '--wp-bot': sketch.bot,
    '--wp-user': sketch.user,
    '--wp-user-text': sketch.userText,
    '--wp-line': sketch.line,
    '--wp-accent': sketch.accent,
    '--wp-radius': `${sketch.radius}px`,
    '--wp-font': FONT[sketch.font],
  } as CSSProperties;
}

/** A sketch of the chat with the chosen look, close enough to choose by. The page itself draws the real one. */
export function WebPreview({ appearance, botName, greeting, starters }: { appearance: WebAppearance; botName: string; greeting: string; starters: readonly string[] }) {
  const t = useTranslator();
  const accent = /^#[0-9a-fA-F]{6}$/.test(appearance.accent) ? appearance.accent : '';
  const sketch = sketchOf(appearance.preset, accent);
  const title = appearance.title.trim() || botName;
  const floating = appearance.layout === 'bubble' || appearance.layout === 'popup';
  const place = floating ? readPlace(appearance.position) : null;
  const corner = place ? `${place.top < 50 ? 'top' : 'bottom'}-${place.left < 50 ? 'left' : 'right'}` : appearance.corner;
  const top = place ? `14px + (100% - 68px) * ${place.top / 100}` : '';
  const spot = place ? { inset: 'auto', left: `calc(14px + (100% - 68px) * ${place.left / 100})`, top: `calc(${top})` } : undefined;
  const beside = !place || appearance.layout === 'popup' ? undefined : place.top < 50 ? { top: `calc(${top} + 50px)`, maxHeight: `calc(100% - (${top}) - 64px)` } : { bottom: `calc(100% - (${top}) + 10px)`, maxHeight: `calc(${top} - 24px)` };
  const logo = appearance.avatarUrl.trim();
  return (
    <div className={`web-preview at-${corner} is-${appearance.layout} look-${appearance.preset}`} style={sketchStyle(sketch)} aria-hidden="true">
      <div className="web-preview-page">
        <span />
        <span />
        <span />
      </div>
      <div className="web-preview-chat" style={beside}>
        {appearance.layout === 'bar' ? null : (
          <div className="web-preview-head">
            <span className="web-preview-face">{logo ? <PictureShown value={logo} size={12} /> : title.slice(0, 1).toUpperCase()}</span>
            <span className="web-preview-name">
              <b>{title}</b>
              {appearance.subtitle ? <small>{appearance.subtitle}</small> : null}
            </span>
          </div>
        )}
        <div className="web-preview-talk">
          <span className="web-preview-bot">{greeting.trim() || t('webchat.preview.greeting')}</span>
          <span className="web-preview-user">{starters[0] ?? t('webchat.preview.question')}</span>
          {starters.length > 1 ? (
            <span className="web-preview-chips">
              {starters.slice(1, 4).map((starter, index) => (
                <i key={index}>{starter}</i>
              ))}
            </span>
          ) : null}
        </div>
        <div className="web-preview-write">
          <span>{t('webchat.preview.write')}</span>
          <i>
            <Icon name="send" size={11} />
          </i>
        </div>
      </div>
      {floating ? (
        <span className="web-preview-orb" style={spot}>
          {appearance.launcherUrl || logo ? <PictureShown value={appearance.launcherUrl || logo} size={16} /> : <Icon name="message" size={16} />}
        </span>
      ) : null}
    </div>
  );
}
