'use client';

import type { CSSProperties, ReactNode, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { OutMessage } from '@/core/botflow/message';
import type { StepOf } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { BubbleActions } from '../flows/bubble';
import { OutBubble, RichText } from '../flows/bubble';
import { useNarrow } from '../flows/draft';
import { CodeBox, FormBox } from './forms';
import { PHONE_SPECS, usePhoneLook } from './look';

export interface PhoneMark {
  state: 'sent' | 'delivered' | 'read' | 'failed';
  text: string;
  hint: string;
}

export type PhoneEntry =
  | { id: string; kind: 'out'; at: number; out: OutMessage; actions?: BubbleActions; author?: string; mark?: PhoneMark | null }
  | { id: string; kind: 'in'; at: number; text: string; tag?: string }
  | { id: string; kind: 'note'; at: number; icon: IconName; text: string; bad?: boolean; hint?: string };

export interface QuickAct {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
}

export interface PhoneSession {
  entries: PhoneEntry[];
  status: string;
  typing: boolean;
  busy: boolean;
  quick: QuickAct[];
  code: ((code: string) => void) | null;
  form: { token: string; step: StepOf<'form'> | null } | null;
  onForm: (values: Record<string, unknown> | null) => void;
  say: ((text: string) => void) | null;
  values: { name: string; value: string; secret: boolean }[];
}

const TICK = 'M1 5.2 3.8 8 9.4 1.6';

function Ticks({ mark }: { mark: PhoneMark['state'] }) {
  if (mark === 'failed') return <Icon name="alert" size={11} />;
  return (
    <svg viewBox="0 0 15 9.6" width={mark === 'sent' ? 10 : 15} height={9.6} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" preserveAspectRatio="xMinYMid slice">
      <path d={TICK} />
      {mark === 'sent' ? null : <path d="M7.4 7.6 8 8 13.8 1.6" />}
    </svg>
  );
}

function Signs() {
  return (
    <span className="ph-signs" aria-hidden="true">
      <svg viewBox="0 0 17 11" width={17} height={11} fill="currentColor">
        <rect x="0" y="7" width="3" height="4" rx=".8" />
        <rect x="4.6" y="4.8" width="3" height="6.2" rx=".8" />
        <rect x="9.2" y="2.4" width="3" height="8.6" rx=".8" />
        <rect x="13.8" y="0" width="3" height="11" rx=".8" />
      </svg>
      <svg viewBox="0 0 16 11" width={16} height={11} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round">
        <path d="M1.4 4.2a9.6 9.6 0 0 1 13.2 0M3.9 6.7a6 6 0 0 1 8.2 0" />
        <circle cx="8" cy="9.5" r=".7" fill="currentColor" />
      </svg>
      <svg viewBox="0 0 25 12" width={25} height={12} fill="none">
        <rect x=".5" y=".5" width="21" height="11" rx="3" stroke="currentColor" opacity=".45" />
        <rect x="2" y="2" width="16" height="8" rx="1.8" fill="currentColor" />
        <path d="M23 4v4c.8-.3 1.4-1.1 1.4-2S23.8 4.3 23 4Z" fill="currentColor" opacity=".5" />
      </svg>
    </span>
  );
}

function useZoom(wanted: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const element = ref.current;
    if (!element || !wanted) return;
    const observer = new ResizeObserver(([entry]) => {
      const share = Math.floor((entry.contentRect.width / wanted) * 1000) / 1000;
      setZoom(share > 0 ? Math.min(1, share) : 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [wanted]);
  return [ref, zoom];
}

export function Phone({ name, session, clock, empty, label, placeholder }: { name: string; session: PhoneSession; clock: (at: number) => string; empty?: ReactNode; label: string; placeholder?: string }) {
  const t = useTranslator();
  const now = useNow();
  const look = usePhoneLook();
  const small = useNarrow('(max-width: 640px)');
  const spec = look.phone === 'plain' || small ? null : PHONE_SPECS[look.phone];
  const [stand, zoom] = useZoom(spec ? spec.width + spec.bezel * 2 : 0);
  const [text, setText] = useState('');
  const chat = useRef<HTMLDivElement>(null);
  const { entries, form, code, busy, typing, quick, say } = session;
  const size = entries.length;
  useEffect(() => {
    const element = chat.current;
    if (element) element.scrollTo({ top: element.scrollHeight, behavior: size > 2 ? 'smooth' : 'auto' });
  }, [size, typing, form]);
  const framed = spec !== null;
  useEffect(() => {
    const element = chat.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [framed]);

  const entryOf = (entry: PhoneEntry): ReactNode => {
    if (entry.kind === 'out')
      return (
        <div key={entry.id} className="wa-turn">
          {entry.author ? <small className="wa-by">{entry.author}</small> : null}
          <OutBubble out={entry.out} actions={entry.actions} time={clock(entry.at)} clock={clock} />
          {entry.mark ? (
            <small className={cn('wa-mark', `is-${entry.mark.state}`)}>
              <Ticks mark={entry.mark.state} />
              <span>
                {entry.mark.text}
                {entry.mark.hint ? <em>{entry.mark.hint}</em> : null}
              </span>
            </small>
          ) : null}
        </div>
      );
    if (entry.kind === 'in')
      return (
        <div key={entry.id} className="wa-in">
          <div className="wa-bubble">
            <p>
              <RichText text={entry.text} />
            </p>
            <time>{entry.tag ? `${entry.tag} · ${clock(entry.at)}` : clock(entry.at)}</time>
          </div>
        </div>
      );
    return (
      <div key={entry.id} className={cn('wa-note', entry.bad && 'is-bad')}>
        <Icon name={entry.icon} size={12} />
        <span>
          {entry.text}
          {entry.hint ? <em>{entry.hint}</em> : null}
        </span>
      </div>
    );
  };

  const screen = (
    <div className={cn('wa-phone', spec && `ph-screen is-${spec.system}`)} {...(look.theme === 'panel' ? {} : { 'data-theme': look.theme })}>
      {spec ? (
        <div className={cn('ph-status', `is-${spec.cut}`)} aria-hidden="true">
          <b>{clock(now)}</b>
          {spec.cut === 'none' ? null : <i />}
          <Signs />
        </div>
      ) : null}
      <header className="wa-head">
        {spec ? <Icon name="chevron" size={18} className="ph-back" /> : null}
        <span className="wa-avatar">
          <Icon name="bot" size={17} />
        </span>
        <span className="wa-who">
          <b className="trunc">{name}</b>
          <small>{session.status}</small>
        </span>
        {spec ? (
          <span className="ph-calls" aria-hidden="true">
            <Icon name="video" size={18} />
            <Icon name="phone" size={16} />
          </span>
        ) : null}
      </header>
      <div ref={chat} className="wa-chat" role="log" aria-label={label}>
        {size || typing ? entries.map(entryOf) : empty}
        {typing ? (
          <div className="wa-out">
            <div className="wa-bubble wa-typing">
              <i />
              <i />
              <i />
            </div>
          </div>
        ) : null}
      </div>
      {code ? <CodeBox key={size} busy={busy} onCode={code} /> : null}
      {form ? <FormBox key={form.token} step={form.step} onClose={() => session.onForm(null)} onSend={(values) => session.onForm(values)} /> : null}
      {quick.length ? (
        <div className="wa-quick">
          {quick.map((item) => (
            <button key={item.id} type="button" className="chip-btn" disabled={busy} onClick={item.run}>
              <Icon name={item.icon} size={12} />
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="wa-compose"
        onSubmit={(event) => {
          event.preventDefault();
          const words = text.trim();
          if (!words || busy || !say) return;
          setText('');
          say(words);
        }}
      >
        <input value={text} disabled={!say} placeholder={placeholder ?? t('botflow.sim.write')} aria-label={t('botflow.sim.write')} onChange={(event) => setText(event.target.value)} />
        <button type="submit" disabled={!text.trim() || busy || !say} aria-label={t('botflow.sim.send')}>
          <Icon name="send" size={16} />
        </button>
      </form>
      {spec ? <span className="ph-home" aria-hidden="true" /> : null}
    </div>
  );
  if (!spec) return screen;
  return (
    <div ref={stand} className="ph-stand">
      <div className={cn('ph', `is-${spec.system}`, spec.cut === 'none' && 'has-button')} style={{ zoom, '--ph-w': `${spec.width}px`, '--ph-h': `${spec.height}px`, '--ph-bezel': `${spec.bezel}px` } as CSSProperties}>
        {screen}
      </div>
    </div>
  );
}
