'use client';

import { useEffect, useMemo, useState } from 'react';
import type { DashboardRange, DashboardSources, Widget } from '@/core/dashboards/model';
import { DASHBOARD_RANGES } from '@/core/dashboards/model';
import type { ShareDenial } from '@/core/dashboards/share';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { sourceNames, useWidgetTitle } from './labels';
import { WidgetContent } from './widget-content';
import { WidgetSourceProvider } from './widget-source';
import { KIND_ICON } from './widget-editor';

const SHARED_PROJECT = { id: 'shared', slug: 'shared' };
const FORMATS = ['pdf', 'xlsx', 'csv'] as const;

export interface SharedBoardProps {
  token: string;
  board: { name: string; description: string | null; widgets: Widget[] };
  sources: DashboardSources;
  initialRange: DashboardRange;
  allowRange: boolean;
  allowExport: boolean;
  brandName: string;
  openedAt: number;
}

function ExportLinks({ token, range }: { token: string; range: DashboardRange }) {
  const t = useTranslator();
  const timeZone = useTimeZone();
  return (
    <div className="shared-export" role="group" aria-label={t('dashboards.report.download')}>
      {FORMATS.map((format) => (
        <a key={format} className="btn btn-sm" href={withBasePath(`/api/shared/${encodeURIComponent(token)}/export?format=${format}&range=${range}&tz=${encodeURIComponent(timeZone)}`)} download>
          <Icon name="download" size={13} />
          {t(`dashboards.report.format.${format}`)}
        </a>
      ))}
    </div>
  );
}

export function SharedBoard({ token, board, sources, initialRange, allowRange, allowExport, brandName, openedAt }: SharedBoardProps) {
  const t = useTranslator();
  const format = useFormat();
  const titleOf = useWidgetTitle();
  const [range, setRange] = useState<DashboardRange>(initialRange);
  const names = useMemo(() => sourceNames(sources), [sources]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('range') === range || (!url.searchParams.has('range') && range === initialRange)) return;
    url.searchParams.set('range', range);
    window.history.replaceState(null, '', url);
  }, [range, initialRange]);

  return (
    <WidgetSourceProvider share={token}>
      <div className="shared-page">
        <header className="shared-head">
          <div className="shared-heading">
            <span className="shared-brand">
              <Icon name="dashboard" size={14} />
              {brandName}
            </span>
            <h1>{board.name}</h1>
            {board.description ? <p className="muted">{board.description}</p> : null}
          </div>
          <div className="shared-actions">
            {allowRange ? (
              <Segmented<DashboardRange> value={range} options={DASHBOARD_RANGES.map((value) => ({ value, label: value }))} onChange={setRange} />
            ) : (
              <span className="chip" title={t('dashboards.share.fixedRange')}>
                <Icon name="clock" size={12} />
                {range}
              </span>
            )}
            {allowExport ? <ExportLinks token={token} range={range} /> : null}
          </div>
        </header>
        {board.widgets.length ? (
          <main className="dash-grid shared-grid">
            {board.widgets.map((widget) => (
              <section key={widget.id} className={cn('panel dash-widget', `kind-${widget.kind}`)} style={{ gridColumn: `span ${widget.w}`, gridRow: `span ${widget.h}` }} aria-label={titleOf(widget, sources)}>
                <header className="dash-widget-head">
                  <span className="widget-kind">
                    <Icon name={KIND_ICON[widget.kind]} size={14} />
                  </span>
                  <h3 className="trunc grow">{titleOf(widget, sources)}</h3>
                </header>
                <div className="dash-widget-body">
                  <WidgetContent widget={widget} project={SHARED_PROJECT} range={range} names={names} />
                </div>
              </section>
            ))}
          </main>
        ) : (
          <main className="shared-empty muted">{t('dashboards.share.emptyBoard')}</main>
        )}
        <footer className="shared-foot">
          <span>{t('dashboards.share.footer', { brand: brandName })}</span>
          <span>{t('dashboards.share.opened', { time: format.dateTime(openedAt) })}</span>
        </footer>
      </div>
    </WidgetSourceProvider>
  );
}

export function ShareDenied({ reason, signIn, brandName }: { reason: Exclude<ShareDenial, 'off'>; signIn: string | null; brandName: string }) {
  const t = useTranslator();
  return (
    <div className="shared-page shared-denied">
      <div className="panel shared-denied-card">
        <span className="shared-brand">
          <Icon name="dashboard" size={14} />
          {brandName}
        </span>
        <Icon name={reason === 'expired' ? 'clock' : 'lock'} size={28} />
        <h1>{t(`dashboards.share.denied.${reason}.title`)}</h1>
        <p className="muted">{t(`dashboards.share.denied.${reason}.body`)}</p>
        {signIn ? (
          <a className="btn btn-primary" href={withBasePath(signIn)}>
            {t('dashboards.share.signIn')}
          </a>
        ) : null}
      </div>
    </div>
  );
}
