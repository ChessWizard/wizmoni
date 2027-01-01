'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { isExampleUrl } from '@/core/botflow/check';
import type { OutCard, OutHeader, OutMessage, OutTemplate, OutTemplateButton } from '@/core/botflow/message';
import type { RichPart } from '@/core/whatsapp/rich';
import { richParts } from '@/core/whatsapp/rich';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';

export interface BubbleActions {
  option(id: string, label: string): void;
  link(url: string, label: string): void;
  form(token: string): void;
  location(): void;
  contact(): void;
  order(items: string[]): void;
}

function Parts({ parts }: { parts: RichPart[] }): ReactNode {
  return parts.map((part, index) => {
    if (part.kind === 'text') return <span key={index}>{part.text}</span>;
    if (part.kind === 'mono') return <code key={index}>{part.text}</code>;
    if (part.kind === 'link') return <u key={index}>{part.text}</u>;
    const inner = <Parts parts={part.parts} />;
    return part.kind === 'bold' ? <b key={index}>{inner}</b> : part.kind === 'italic' ? <i key={index}>{inner}</i> : <s key={index}>{inner}</s>;
  });
}

export function RichText({ text }: { text: string }) {
  return <Parts parts={richParts(text)} />;
}

const MEDIA_ICON: Record<'image' | 'video' | 'document' | 'audio', IconName> = { image: 'image', video: 'video', document: 'file', audio: 'audio' };

function showable(url: string): boolean {
  if (isExampleUrl(url)) return false;
  return /^https:\/\//i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url) || url.startsWith('/');
}

export function Media({ kind, url, filename }: { kind: 'image' | 'video' | 'document' | 'audio'; url: string; filename: string }) {
  const t = useTranslator();
  const [broken, setBroken] = useState<string | null>(null);
  if (kind === 'document') {
    return (
      <span className="wa-doc">
        <Icon name="file" size={18} />
        <span className="trunc">{filename || url.split(/[?#]/)[0].split('/').pop() || t('botflow.header.document')}</span>
      </span>
    );
  }
  if (kind === 'image' && showable(url) && broken !== url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="wa-media" src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(url)} />;
  }
  return (
    <span className={cn('wa-media is-empty', kind === 'audio' && 'is-audio')}>
      <Icon name={MEDIA_ICON[kind]} size={kind === 'audio' ? 18 : 26} />
      <small className="trunc">{broken === url ? t('botflow.preview.noImage') : url ? url.replace(/^https?:\/\//, '') : t('botflow.preview.noUrl')}</small>
    </span>
  );
}

function TemplateHead({ out }: { out: OutTemplate }) {
  const t = useTranslator();
  if (!out.place && !out.product) return <Head header={out.header} />;
  const [title, ...rest] = out.place ? [out.place.name, out.place.address, [out.place.lat, out.place.lng].filter(Boolean).join(', ')].filter(Boolean) : [out.product?.item ?? ''];
  return (
    <span className="wa-doc">
      <Icon name={out.place ? 'location' : 'bag'} size={18} />
      <span className="wa-place">
        <b className="trunc">{title || t(out.place ? 'botflow.header.location' : 'botflow.header.product')}</b>
        {rest.map((line) => (
          <small key={line} className="trunc">
            {line}
          </small>
        ))}
      </span>
    </span>
  );
}

function Head({ header }: { header: OutHeader | null }) {
  if (!header) return null;
  if (header.kind === 'text') return header.text ? <strong className="wa-title">{header.text}</strong> : null;
  return <Media kind={header.kind} url={header.url} filename={header.filename} />;
}

function Press({ icon, children, onClick, className }: { icon?: IconName; children: ReactNode; onClick?: () => void; className?: string }) {
  const body = (
    <>
      {icon ? <Icon name={icon} size={14} /> : null}
      <span>{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={cn('wa-press', className)} onClick={onClick}>
      {body}
    </button>
  ) : (
    <span className={cn('wa-press', className)}>{body}</span>
  );
}

function TemplatePress({ button, actions }: { button: OutTemplateButton; actions?: BubbleActions }) {
  const t = useTranslator();
  const label = button.label || '…';
  switch (button.type) {
    case 'reply':
      return (
        <Press icon="reply" onClick={actions ? () => actions.option(button.id, button.label) : undefined}>
          {label}
        </Press>
      );
    case 'link':
      return (
        <Press icon="external" onClick={actions ? () => actions.link(button.url, button.label) : undefined}>
          {label}
        </Press>
      );
    case 'copy':
      return <Press icon="copy">{t('botflow.preview.copyOffer')}</Press>;
    case 'phone':
      return <Press icon="phone">{label}</Press>;
    case 'call':
      return <Press icon="audio">{label}</Press>;
    case 'form':
      return (
        <Press icon="form" onClick={actions ? () => actions.form(button.token) : undefined}>
          {label}
        </Press>
      );
    case 'catalog':
      return <Press icon="bag">{button.label || t('botflow.preview.viewCatalog')}</Press>;
    case 'products': {
      const items = button.sections.flatMap((section) => section.items);
      return (
        <Press icon="bag" onClick={actions && items.length ? () => actions.order(items) : undefined}>
          {button.label || t('botflow.preview.viewProducts')}
        </Press>
      );
    }
    case 'contact':
      return (
        <Press icon="users" onClick={actions?.contact}>
          {t('botflow.preview.shareContact')}
        </Press>
      );
    default:
      return <Press>{label}</Press>;
  }
}

function cardPresses(card: OutCard): OutTemplateButton[] {
  if (card.buttons) return card.buttons;
  return [...card.options.map((option): OutTemplateButton => ({ type: 'reply', id: option.id, label: option.label })), ...(card.link ? [{ type: 'link' as const, label: card.link.label, url: card.link.url, name: '', value: card.link.value }] : [])];
}

function Cards({ cards, actions }: { cards: readonly OutCard[]; actions?: BubbleActions }) {
  return (
    <div className="wa-cards">
      {cards.map((card, index) => (
        <div key={index} className="wa-card">
          <Media kind={card.video ? 'video' : 'image'} url={card.url} filename="" />
          {card.text ? (
            <p>
              <RichText text={card.text} />
            </p>
          ) : null}
          {cardPresses(card).map((button, at) => (
            <TemplatePress key={at} button={button} actions={actions} />
          ))}
        </div>
      ))}
    </div>
  );
}

function ListRows({ sections, onPick }: { sections: Extract<OutMessage, { type: 'list' }>['sections']; onPick?: (id: string, label: string) => void }) {
  return (
    <div className="wa-rows">
      {sections.map((section, index) => (
        <div key={index}>
          {section.title ? <h6>{section.title}</h6> : null}
          {section.rows.map((row) => {
            const body = (
              <>
                <span>
                  <b>{row.label || '…'}</b>
                  {row.text ? <small>{row.text}</small> : null}
                </span>
                <i aria-hidden="true" />
              </>
            );
            return onPick ? (
              <button key={row.id} type="button" className="wa-row" onClick={() => onPick(row.id, row.label)}>
                {body}
              </button>
            ) : (
              <span key={row.id} className="wa-row">
                {body}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function OutBubble({ out, actions, time, clock, expand = false, login }: { out: OutMessage; actions?: BubbleActions; time?: string; clock?: (at: number) => string; expand?: boolean; login?: { text: string; button: string } }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) rows.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const stamp = time ? <time>{time}</time> : null;
  const text = 'text' in out ? out.text : '';
  const footer = 'footer' in out ? out.footer : '';
  const header = out.type === 'template' ? <TemplateHead out={out} /> : out.type === 'media' ? <Media kind={out.media} url={out.url} filename={out.filename} /> : 'header' in out && typeof out.header === 'object' ? <Head header={out.header} /> : 'header' in out && typeof out.header === 'string' && out.header ? <strong className="wa-title">{out.header}</strong> : null;
  const press = () => {
    switch (out.type) {
      case 'buttons':
        return out.options.map((option) => (
          <Press key={option.id} icon="reply" onClick={actions ? () => actions.option(option.id, option.label) : undefined}>
            {option.label || '…'}
          </Press>
        ));
      case 'list':
        return (
          <>
            <Press icon="list" onClick={actions ? () => setOpen((value) => !value) : undefined}>
              {out.button}
            </Press>
            {open || expand ? (
              <div ref={rows}>
                <ListRows sections={out.sections} onPick={actions ? (id, label) => (setOpen(false), actions.option(id, label)) : undefined} />
              </div>
            ) : null}
          </>
        );
      case 'link':
        return (
          <Press icon="external" onClick={actions ? () => actions.link(out.url, out.label) : undefined}>
            {out.label || '…'}
          </Press>
        );
      case 'location':
        return (
          <Press icon="location" onClick={actions?.location}>
            {t('botflow.preview.sendLocation')}
          </Press>
        );
      case 'form':
        return (
          <Press icon="form" onClick={actions ? () => actions.form(out.token) : undefined}>
            {out.button || '…'}
          </Press>
        );
      case 'products': {
        const items = out.sections.flatMap((section) => section.items).filter(Boolean);
        return (
          <Press icon="bag" onClick={actions ? () => actions.order(items) : undefined}>
            {t(out.view === 'one' ? 'botflow.preview.viewProduct' : 'botflow.preview.viewProducts')}
          </Press>
        );
      }
      case 'template':
        return (
          <>
            {out.code !== null ? <Press icon="copy">{login?.button || t('botflow.preview.copyCode')}</Press> : null}
            {out.product && !out.buttons.length ? (
              <Press icon="bag" onClick={actions ? () => actions.order([out.product?.item ?? '']) : undefined}>
                {t('botflow.preview.viewProduct')}
              </Press>
            ) : null}
            {out.buttons.map((button, index) => (
              <TemplatePress key={index} button={button} actions={actions} />
            ))}
          </>
        );
      default:
        return null;
    }
  };
  const cards = out.type === 'cards' || out.type === 'template' ? out.cards : [];
  const body = out.type === 'template' && out.code !== null ? login?.text || t('botflow.preview.loginText', { code: out.code }) : text;
  return (
    <div className={cn('wa-out', cards.length && 'has-cards')}>
      {out.type === 'template' ? (
        <span className="wa-tag">
          <Icon name="template" size={11} />
          {out.name || t('botflow.kind.template')}
        </span>
      ) : null}
      <div className="wa-bubble">
        {header}
        {out.type === 'template' && out.offer ? (
          <span className="wa-offer">
            <Icon name="clock" size={13} />
            <b>{out.offer.text}</b>
            {out.offer.until && clock ? <small>{t('botflow.preview.offerUntil', { time: clock(out.offer.until) })}</small> : null}
          </span>
        ) : null}
        {body ? (
          <p>
            <RichText text={body} />
          </p>
        ) : out.type === 'template' || out.type === 'media' ? null : (
          <p className="wa-none">{t('botflow.snippet.empty')}</p>
        )}
        {footer ? <small className="wa-footer">{footer}</small> : null}
        {stamp}
      </div>
      {out.type === 'cards' ? null : <div className="wa-presses">{press()}</div>}
      {cards.length ? <Cards cards={cards} actions={actions} /> : null}
    </div>
  );
}
