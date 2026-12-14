'use client';

import type { ReactNode } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';

export type SkeletonLayout = 'list' | 'tiles' | 'chart' | 'form' | 'detail' | 'cards';

const WIDTHS = [92, 74, 86, 63, 80, 70, 95, 58, 77, 66];

function widthAt(index: number, offset = 0): string {
  return `${WIDTHS[(index + offset) % WIDTHS.length]}%`;
}

function times(count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => index);
}

export function Skeleton({ width, height, radius, className }: { width?: number | string; height?: number | string; radius?: number | string; className?: string }) {
  return <span className={cn('sk', className)} style={{ width, height, borderRadius: radius }} aria-hidden="true" />;
}

function Busy({ className, children }: { className?: string; children: ReactNode }) {
  const t = useTranslator();
  return (
    <div className={cn('sk-area', className)} role="status" aria-busy="true">
      <span className="sk-label">{t('common.loading')}</span>
      {children}
    </div>
  );
}

export function SkeletonLines({ lines = 3, mono, offset = 0 }: { lines?: number; mono?: boolean; offset?: number }) {
  return (
    <div className={cn('sk-lines', mono && 'is-mono')}>
      {times(lines).map((index) => (
        <Skeleton key={index} className="sk-line" width={widthAt(index, offset)} />
      ))}
    </div>
  );
}

function Tiles({ count }: { count: number }) {
  return (
    <div className="sk-tiles">
      {times(count).map((index) => (
        <div key={index} className="panel tile sk-tile">
          <Skeleton width={84} height={10} />
          <Skeleton width={`${46 + (index % 3) * 14}%`} height={28} />
          <Skeleton width={widthAt(index, 3)} height={10} />
        </div>
      ))}
    </div>
  );
}

function Rows({ rows, columns }: { rows: number; columns: number }) {
  return (
    <div className="sk-rows">
      {times(rows).map((row) => (
        <div key={row} className="sk-row">
          <Skeleton className="sk-avatar" width={26} height={26} radius="50%" />
          <div className="sk-main">
            <Skeleton width={widthAt(row)} height={11} />
            <Skeleton width={widthAt(row, 4)} height={9} className="sk-soft" />
          </div>
          {times(columns - 1).map((column) => (
            <Skeleton key={column} className="sk-cell" width={`${48 + ((row + column) % 4) * 12}%`} height={10} />
          ))}
        </div>
      ))}
    </div>
  );
}

function PanelHead({ action = true }: { action?: boolean }) {
  return (
    <div className="panel-head">
      <Skeleton width={168} height={14} />
      {action ? <Skeleton width={88} height={26} radius={8} /> : null}
    </div>
  );
}

function ListPanel({ rows = 6, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="panel sk-panel">
      <PanelHead />
      <Rows rows={rows} columns={columns} />
    </div>
  );
}

function ChartPanel({ height = 220 }: { height?: number }) {
  return (
    <div className="panel sk-panel">
      <PanelHead />
      <div className="sk-chart-wrap">
        <Skeleton className="sk-chart" height={height} />
      </div>
    </div>
  );
}

function FormPanel({ fields = 4 }: { fields?: number }) {
  return (
    <div className="panel sk-panel">
      <PanelHead action={false} />
      <div className="sk-form">
        {times(fields).map((index) => (
          <div key={index} className="sk-field">
            <Skeleton width={110 + (index % 3) * 30} height={10} />
            <Skeleton height={34} radius={8} />
          </div>
        ))}
        <Skeleton width={120} height={32} radius={8} />
      </div>
    </div>
  );
}

function Cards({ count = 6 }: { count?: number }) {
  return (
    <div className="sk-cards">
      {times(count).map((index) => (
        <div key={index} className="panel sk-card">
          <div className="sk-row is-flat">
            <Skeleton className="sk-avatar" width={30} height={30} radius={8} />
            <div className="sk-main">
              <Skeleton width={widthAt(index)} height={12} />
              <Skeleton width={widthAt(index, 5)} height={9} className="sk-soft" />
            </div>
          </div>
          <SkeletonLines lines={2} offset={index} />
        </div>
      ))}
    </div>
  );
}

function Body({ layout }: { layout: SkeletonLayout }) {
  if (layout === 'tiles') {
    return (
      <>
        <Tiles count={4} />
        <ListPanel rows={5} />
      </>
    );
  }
  if (layout === 'chart') {
    return (
      <>
        <Tiles count={4} />
        <ChartPanel />
        <ListPanel rows={4} />
      </>
    );
  }
  if (layout === 'form') return <FormPanel />;
  if (layout === 'cards') return <Cards />;
  if (layout === 'detail') {
    return (
      <div className="sk-split">
        <div className="panel sk-panel">
          <PanelHead />
          <div className="sk-pad">
            <SkeletonLines lines={7} />
          </div>
        </div>
        <ListPanel rows={5} columns={2} />
      </div>
    );
  }
  return <ListPanel rows={7} />;
}

export function BodySkeleton({ layout = 'list' }: { layout?: SkeletonLayout }) {
  return (
    <Busy className="sk-body">
      <Body layout={layout} />
    </Busy>
  );
}

export function PageSkeleton({ layout = 'tiles', tabs = 0, head = true }: { layout?: SkeletonLayout; tabs?: number; head?: boolean }) {
  return (
    <div className="page sk-page">
      <Busy className="sk-body">
        {head ? (
          <div className="sk-head">
            <Skeleton width={90} height={10} />
            <Skeleton width={280} height={26} />
            <Skeleton width={440} height={12} className="sk-soft" />
          </div>
        ) : null}
        {tabs ? (
          <div className="sk-tabs">
            {times(tabs).map((index) => (
              <Skeleton key={index} width={86 + (index % 3) * 18} height={14} />
            ))}
          </div>
        ) : null}
        <Body layout={layout} />
      </Busy>
    </div>
  );
}

export function InlineSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <Busy className="sk-inline">
      <SkeletonLines lines={lines} />
    </Busy>
  );
}

export function TableSkeleton({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <Busy className="sk-inline">
      <Rows rows={rows} columns={columns} />
    </Busy>
  );
}

export function ChartSkeleton({ height = 220, fit }: { height?: number; fit?: boolean }) {
  return (
    <Busy className={cn('sk-inline', fit && 'is-fit')}>
      <Skeleton className="sk-chart" height={fit ? undefined : height} />
    </Busy>
  );
}

export function LogSkeleton({ lines = 12 }: { lines?: number }) {
  return (
    <Busy className="sk-inline sk-log">
      <SkeletonLines lines={lines} mono />
    </Busy>
  );
}
