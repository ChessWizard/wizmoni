import Link from 'next/link';
import type { ReactNode } from 'react';
import { Fragment } from 'react';
import { cn } from '@/shared/lib/cn';
import type { IconName } from './icons';
import { EmptyArt, Icon } from './icons';
import { PageTabs } from './page-frame';

export function Panel({
  title,
  icon,
  actions,
  children,
  className,
  bodyClassName,
  glow,
}: {
  title?: ReactNode;
  icon?: IconName;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  glow?: boolean;
}) {
  return (
    <section className={cn('panel', glow && 'glow', className)}>
      {title || actions ? (
        <header className="panel-head">
          <h3>
            {icon ? <Icon name={icon} size={16} /> : null}
            {title}
          </h3>
          {actions ? <div className="row wrap">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn('panel-body', bodyClassName)}>{children}</div>
    </section>
  );
}

export function PageHead({ eyebrow, title, lede, actions }: { eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; actions?: ReactNode }) {
  return (
    <>
      <div className="page-head">
        <div className="page-title">
          {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
          <h1>{title}</h1>
          {lede ? <p className="lede">{lede}</p> : null}
        </div>
        {actions ? <div className="row wrap">{actions}</div> : null}
      </div>
      <PageTabs />
    </>
  );
}

export interface TrailStep {
  label: ReactNode;
  href?: string;
}

export function Trail({ steps }: { steps: TrailStep[] }) {
  return (
    <span className="trail">
      {steps.map((step, index) => (
        <Fragment key={index}>
          {index ? <Icon name="chevron" size={11} /> : null}
          {step.href ? <Link href={step.href}>{step.label}</Link> : <span>{step.label}</span>}
        </Fragment>
      ))}
    </span>
  );
}

export type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'accent' | 'muted';

export function Chip({ tone = 'muted', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={cn('chip', tone !== 'muted' && tone)} title={title}>
      {children}
    </span>
  );
}

export function Empty({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <EmptyArt />
      <h3>{title}</h3>
      {body ? <p className="small">{body}</p> : null}
      {action}
    </div>
  );
}

export function Kv({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([key, value], index) => (
        <div key={index} style={{ display: 'contents' }}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ButtonLink({ href, children, variant = 'default', icon, small }: { href: string; children: ReactNode; variant?: 'default' | 'primary' | 'ghost'; icon?: IconName; small?: boolean }) {
  return (
    <Link href={href} className={cn('btn', variant === 'primary' && 'btn-primary', variant === 'ghost' && 'btn-ghost', small && 'btn-sm')}>
      {icon ? <Icon name={icon} size={small ? 14 : 16} /> : null}
      {children}
    </Link>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'crit' | 'ok'; children: ReactNode }) {
  return <div className={cn('notice', tone !== 'info' && tone)}>{children}</div>;
}
