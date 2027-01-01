'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { FormEvent } from 'react';
import type { BoardPeriod, DashboardRange, DashboardSources, Widget } from '@/core/dashboards/model';
import { DASHBOARD_RANGES, isDashboardWindow } from '@/core/dashboards/model';
import { arrange } from '@/core/dashboards/layout';
import type { ShareDenial } from '@/core/dashboards/share';
import { SHARE_PASSWORD_MAX } from '@/core/dashboards/share';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { ThemeChoice } from '@/shared/lib/preferences';
import { applyTheme } from '@/shared/lib/preferences';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { ChartSkeleton } from '@/shared/ui/skeleton';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import type { CustomPeriod } from './board-period';
import { PeriodModal, resolvePeriod, usePeriodText, useShortPeriod } from './board-period';
import { cellOf } from './cells';
import { sourceNames, useWidgetTitle } from './labels';
import { WidgetContent } from './widget-content';
import { WidgetSourceProvider } from './widget-source';
import { KIND_ICON } from './kind-gallery';

const SHARED_PROJECT = { id: 'shared', slug: 'shared' };
const FORMATS = ['pdf', 'xlsx', 'csv'] as const;
const THEMES: { id: ThemeChoice; icon: IconName }[] = [
  { id: 'light', icon: 'sun' },
  { id: 'dark', icon: 'moon' },
  { id: 'system', icon: 'settings' },
];

export interface SharedBoardProps {
  token: string;
  board: { name: string; description: string | null; widgets: Widget[] };
  sources: DashboardSources;
  initialRange: DashboardRange;
  initialPeriod: { startDate: string; endDate: string } | null;
  allowRange: boolean;
  allowExport: boolean;
  brandName: string;
  theme: ThemeChoice;
  openedAt: number;
}

function ThemeSwitch({ initial }: { initial: ThemeChoice }) {
  const t = useTranslator();
  const [choice, setChoice] = useState<ThemeChoice>(initial);
  return (
    <div className="theme-choice shared-theme" role="radiogroup" aria-label={t('settings.theme')}>
      {THEMES.map((item) => (
        <button
          key={item.id}
          type="button"
          role="radio"
          aria-checked={choice === item.id}
          className={cn('theme-option', choice === item.id && 'is-on')}
          title={t(`settings.theme.${item.id}`)}
          aria-label={t(`settings.theme.${item.id}`)}
          onClick={() => {
            setChoice(item.id);
            applyTheme(item.id);
          }}
        >
          <Icon name={item.icon} size={14} />
        </button>
      ))}
    </div>
  );
}

function SharedPreferences({ theme }: { theme: ThemeChoice }) {
  return (
    <div className="shared-prefs">
      <LanguageSwitch />
      <ThemeSwitch initial={theme} />
    </div>
  );
}

function ExportLinks({ token, range, custom }: { token: string; range: DashboardRange; custom: CustomPeriod | null }) {
  const t = useTranslator();
  const timeZone = useTimeZone();
  const params = new URLSearchParams({ range, tz: timeZone });
  if (custom) {
    params.set('startDate', custom.startDate);
    params.set('endDate', custom.endDate);
  }
  return (
    <div className="shared-export" role="group" aria-label={t('dashboards.report.download')}>
      {FORMATS.map((format) => (
        <a key={format} className="btn btn-sm" href={withBasePath(`/api/shared/${encodeURIComponent(token)}/export?format=${format}&${params.toString()}`)} download>
          <Icon name="download" size={13} />
          {t(`dashboards.report.format.${format}`)}
        </a>
      ))}
    </div>
  );
}

export function SharedBoard({ token, board, sources, initialRange, initialPeriod, allowRange, allowExport, brandName, theme, openedAt }: SharedBoardProps) {
  const t = useTranslator();
  const format = useFormat();
  const titleOf = useWidgetTitle();
  const periodText = usePeriodText();
  const shortPeriod = useShortPeriod();
  const [range, setRange] = useState<DashboardRange>(initialRange);
  const [custom, setCustom] = useState<CustomPeriod | null>(null);
  const [resolving, setResolving] = useState(Boolean(initialPeriod));
  const [picking, setPicking] = useState(false);
  const names = useMemo(() => sourceNames(sources), [sources]);
  const placed = useMemo(() => arrange(board.widgets), [board.widgets]);
  const period: BoardPeriod = custom ?? range;
  const askedStart = initialPeriod?.startDate ?? null;
  const askedEnd = initialPeriod?.endDate ?? null;

  useEffect(() => {
    if (!askedStart || !askedEnd) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const asked = resolvePeriod(askedStart, askedEnd, zone, Date.now());
    queueMicrotask(() => {
      if (!('error' in asked)) setCustom(asked);
      setResolving(false);
    });
  }, [askedStart, askedEnd]);

  useEffect(() => {
    if (resolving) return;
    const url = new URL(window.location.href);
    if (custom || (!url.searchParams.has('range') && range === initialRange)) url.searchParams.delete('range');
    else url.searchParams.set('range', range);
    if (custom) {
      url.searchParams.set('startDate', custom.startDate);
      url.searchParams.set('endDate', custom.endDate);
    } else {
      url.searchParams.delete('startDate');
      url.searchParams.delete('endDate');
    }
    showAddress(url);
  }, [range, initialRange, custom, resolving]);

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
              <Segmented<DashboardRange | 'custom'>
                value={custom ? 'custom' : range}
                options={[
                  ...DASHBOARD_RANGES.map((value) => ({ value, label: value })),
                  {
                    value: 'custom' as const,
                    label: (
                      <span className="row" style={{ gap: 4 }} title={custom ? t('dashboards.report.period.summary', periodText(custom)) : undefined}>
                        <Icon name="calendar" size={12} />
                        {custom ? shortPeriod(custom) : t('dashboards.period.custom')}
                      </span>
                    ),
                  },
                ]}
                onChange={(value) => {
                  if (value === 'custom') {
                    setPicking(true);
                    return;
                  }
                  setCustom(null);
                  setRange(value);
                }}
              />
            ) : (
              <span className="chip" title={t('dashboards.share.fixedRange')}>
                <Icon name="clock" size={12} />
                {isDashboardWindow(period) ? shortPeriod(period) : period}
              </span>
            )}
            {allowExport ? <ExportLinks token={token} range={range} custom={custom} /> : null}
            <SharedPreferences theme={theme} />
          </div>
        </header>
        {placed.length ? (
          <main className="dash-grid shared-grid">
            {placed.map((widget) => (
              <section key={widget.id} className={cn('panel dash-widget', `kind-${widget.kind}`)} style={cellOf(widget)} aria-label={titleOf(widget, sources)}>
                <header className="dash-widget-head">
                  <span className="widget-kind">
                    <Icon name={KIND_ICON[widget.kind]} size={14} />
                  </span>
                  <h3 className="trunc grow">{titleOf(widget, sources)}</h3>
                </header>
                <div className="dash-widget-body">{resolving ? <ChartSkeleton fit /> : <WidgetContent widget={widget} project={SHARED_PROJECT} range={period} names={names} />}</div>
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
      {picking ? (
        <PeriodModal
          current={custom}
          fallback={range}
          onClose={() => setPicking(false)}
          onApply={(next) => {
            setCustom(next);
            setPicking(false);
          }}
        />
      ) : null}
    </WidgetSourceProvider>
  );
}

function UnlockForm({ token }: { token: string }) {
  const t = useTranslator();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, start] = useTransition();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(withBasePath(`/api/shared/${encodeURIComponent(token)}/unlock`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (response.ok) {
        start(() => router.refresh());
        return;
      }
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      const key = typeof body?.error === 'string' && hasKey(body.error) ? (body.error as MessageKey) : 'dashboards.share.unlock.failed';
      setError(key);
      setPassword('');
    } catch {
      setError('dashboards.share.unlock.failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack shared-unlock" onSubmit={(event) => void submit(event)}>
      <div className="field">
        <label htmlFor="share-unlock-password">{t('dashboards.share.unlock.label')}</label>
        <input
          id="share-unlock-password"
          className="input"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          maxLength={SHARE_PASSWORD_MAX}
          value={password}
          aria-invalid={error ? true : undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      {error ? (
        <span className="xs error-text" role="alert">
          {t(error as MessageKey)}
        </span>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={!password || busy || refreshing}>
        {busy || refreshing ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="lock" size={14} />}
        {t('dashboards.share.unlock.submit')}
      </button>
    </form>
  );
}

export function ShareDenied({ reason, token, signIn, brandName, theme }: { reason: Exclude<ShareDenial, 'off'>; token: string; signIn: string | null; brandName: string; theme: ThemeChoice }) {
  const t = useTranslator();
  return (
    <div className="shared-page shared-denied">
      <div className="shared-denied-prefs">
        <SharedPreferences theme={theme} />
      </div>
      <div className="panel shared-denied-card">
        <span className="shared-brand">
          <Icon name="dashboard" size={14} />
          {brandName}
        </span>
        <Icon name={reason === 'expired' ? 'clock' : 'lock'} size={28} />
        <h1>{t(`dashboards.share.denied.${reason}.title`)}</h1>
        <p className="muted">{t(`dashboards.share.denied.${reason}.body`)}</p>
        {reason === 'password' ? <UnlockForm token={token} /> : null}
        {signIn ? (
          <a className="btn btn-primary" href={withBasePath(signIn)}>
            {t('dashboards.share.signIn')}
          </a>
        ) : null}
      </div>
    </div>
  );
}
