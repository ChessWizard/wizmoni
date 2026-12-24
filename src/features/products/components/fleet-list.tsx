'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { FleetRow } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Panel } from '@/shared/ui/primitives';
import { ACCESS_ICON, ChannelChip, LicenceChip, SupportChip, UpgradeChip, useSince } from '@/features/onprem/components/onprem-bits';

const FILTERS = ['all', 'behind', 'licence', 'security'] as const;
type Filter = (typeof FILTERS)[number];

const LICENCE_WORRY = new Set(['expiring', 'expired', 'withdrawn']);

function matches(row: FleetRow, filter: Filter): boolean {
  if (filter === 'behind') return row.newest !== null && row.version !== null;
  if (filter === 'licence') return row.licence === null || LICENCE_WORRY.has(row.licence.state);
  return filter === 'security' ? row.security !== null : true;
}

function FleetLine({ row, withProduct }: { row: FleetRow; withProduct: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const since = useSince();
  return (
    <li>
      <Link className="op-fleet-row" href={`/p/${row.project.slug}/onprem`}>
        <span className="op-fleet-name">
          <strong className="break">{row.customer}</strong>
          <span className="xs muted break">{withProduct ? `${row.product.name} · ${row.project.name}` : row.project.name}</span>
        </span>
        <span className="op-fleet-cell">
          <span className="op-fleet-label xs muted">{t('products.fleet.version')}</span>
          <span className="row wrap">
            <span className="mono small">{row.version ?? t('onprem.tile.unknown')}</span>
            <SupportChip state={row.support} />
            <ChannelChip channel={row.channel} />
          </span>
        </span>
        <span className="op-fleet-cell">
          <span className="op-fleet-label xs muted">{t('products.fleet.next')}</span>
          <span className="row wrap">
            {row.open ? (
              <>
                <span className="mono small">{row.open.to}</span>
                <UpgradeChip state={row.open.state} />
              </>
            ) : row.newest ? (
              <>
                <span className="mono small">{row.newest}</span>
                {row.security ? <Chip tone="crit">{t('products.releaseKind.security')}</Chip> : null}
              </>
            ) : (
              <span className="small muted">{t(row.version ? 'products.fleet.upToDate' : 'products.fleet.noRelease')}</span>
            )}
          </span>
        </span>
        <span className="op-fleet-cell">
          <span className="op-fleet-label xs muted">{t('products.fleet.licence')}</span>
          <span className="row wrap">
            {row.licence ? <LicenceChip state={row.licence.state} /> : <Chip tone="warn">{t('onprem.tile.none')}</Chip>}
            {row.licence?.expiresAt ? <span className="xs muted">{format.day(row.licence.expiresAt)}</span> : null}
          </span>
        </span>
        <span className="op-fleet-cell">
          <span className="op-fleet-label xs muted">{t('products.fleet.servers')}</span>
          <span className="row wrap small">
            <Icon name={ACCESS_ICON[row.access]} size={13} aria-label={t(`onprem.access.${row.access}`)} />
            {row.access === 'connected' ? t('onprem.tile.connected', { connected: row.servers.connected, total: row.servers.total }) : format.number(row.servers.total)}
            {row.lastSeenAt ? <span className="xs muted">{since(row.lastSeenAt)}</span> : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function FleetList({ rows, hidden, withProduct }: { rows: FleetRow[]; hidden: number; withProduct: boolean }) {
  const t = useTranslator();
  const [filter, setFilter] = useState<Filter>('all');
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((name) => [name, rows.filter((row) => matches(row, name)).length])) as Record<Filter, number>, [rows]);
  const shown = rows.filter((row) => matches(row, filter));
  return (
    <Panel title={t('products.fleet.title')} icon="server" bodyClassName="op-flush" actions={rows.length > 1 ? <Segmented value={filter} onChange={setFilter} options={FILTERS.map((name) => ({ value: name, label: t(`products.fleet.filter.${name}`, { count: counts[name] }) }))} /> : null}>
      {shown.length ? (
        <ul className="op-fleet">
          <li className="op-fleet-row op-fleet-head xs muted" aria-hidden="true">
            <span>{t('products.fleet.customer')}</span>
            <span>{t('products.fleet.version')}</span>
            <span>{t('products.fleet.next')}</span>
            <span>{t('products.fleet.licence')}</span>
            <span>{t('products.fleet.servers')}</span>
          </li>
          {shown.map((row) => (
            <FleetLine key={row.id} row={row} withProduct={withProduct} />
          ))}
        </ul>
      ) : (
        <p className="small muted op-pad">{t(rows.length ? 'products.fleet.noMatch' : 'products.fleet.empty')}</p>
      )}
      {hidden ? <p className="xs muted op-pad">{t('products.fleet.hidden', { count: hidden })}</p> : null}
    </Panel>
  );
}
