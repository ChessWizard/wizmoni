'use client';

import type { ReactNode } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { hasKey, saidText } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import type { LabState } from '@/core/sdk/protocol';
import { Chip } from '@/shared/ui/primitives';
import type { Work } from '../lib/use-work';

export type Pane = 'edit' | 'try';

/** The frame of every studio: what is chosen on top, what can be changed on the left, what it looks like on the right. On a phone they take turns. */
export function StudioShell({ pane, onPane, pickers, actions, notice, editor, editorName, isWide = false, children }: { /** Which half a phone shows. */ pane: Pane; onPane: (pane: Pane) => void; pickers: ReactNode; actions: ReactNode; notice?: ReactNode; editor: ReactNode; editorName: string; /** Code needs more room than settings. */ isWide?: boolean; children: ReactNode }) {
  const t = useTranslator();
  return (
    <div className="sdk-studio">
      <div className="sdk-bar">
        <div className="sdk-bar-group">{pickers}</div>
        <div className="sdk-bar-group is-end">{actions}</div>
      </div>
      {notice}
      <div className="sdk-panes-switch">
        <Segmented<Pane> value={pane} onChange={onPane} options={[{ value: 'try', label: t('sdk.pane.try') }, { value: 'edit', label: editorName }]} />
      </div>
      <div className={cn('sdk-panes', `shows-${pane}`, isWide && 'is-wide')}>
        <div className="sdk-side">{editor}</div>
        <div className="sdk-main">{children}</div>
      </div>
    </div>
  );
}

export function UndoButtons({ work }: { work: Pick<Work, 'undo' | 'redo'> }) {
  const t = useTranslator();
  return (
    <span className="row sdk-undo">
      <button type="button" className="icon-btn" disabled={!work.undo} title={t('sdk.undo')} aria-label={t('sdk.undo')} onClick={() => work.undo?.()}>
        <Icon name="undo" size={15} />
      </button>
      <button type="button" className="icon-btn" disabled={!work.redo} title={t('sdk.redo')} aria-label={t('sdk.redo')} onClick={() => work.redo?.()}>
        <Icon name="redo" size={15} />
      </button>
    </span>
  );
}

/** What the chat on the page knows about itself at this moment. */
export function StateLine({ state }: { state: LabState | null }) {
  const t = useTranslator();
  if (!state) return null;
  const named = (kind: 'phase' | 'activity' | 'talk' | 'refusal', value: string) => (hasKey(`sdk.${kind}.${value}`) ? saidText(t, `sdk.${kind}.${value}`) : value);
  return (
    <div className="sdk-state" aria-label={t('sdk.state.title')}>
      {state.isOpen === null ? null : <Chip tone={state.isOpen ? 'accent' : 'muted'}>{t(state.isOpen ? 'sdk.state.open' : 'sdk.state.closed')}</Chip>}
      <Chip tone={state.phase === 'ready' ? 'ok' : state.phase === 'failed' ? 'crit' : 'muted'}>{named('phase', state.phase)}</Chip>
      {state.activity ? <Chip tone="info">{named('activity', state.activity)}</Chip> : null}
      {state.messages === null ? null : <Chip>{t('sdk.state.messages', { count: state.messages })}</Chip>}
      {state.unread ? <Chip tone="warn">{t('sdk.state.unread', { count: state.unread })}</Chip> : null}
      {state.status ? <Chip tone={state.status === 'handoff' ? 'warn' : 'muted'}>{named('talk', state.status)}</Chip> : null}
      {state.signedIn ? <Chip tone="ok">{t('sdk.state.signedIn')}</Chip> : null}
      {state.problem ? <Chip tone="crit">{named('refusal', state.problem)}</Chip> : null}
    </div>
  );
}
