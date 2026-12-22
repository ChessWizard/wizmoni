'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ExposedPort } from '@/core/security/ports';
import type { SecuritySettings } from '@/core/security/settings';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import type { SecurityRow } from '@/services/security/scan';
import { AcceptControls, AcceptDialog, AcceptedNote, StateChip } from './shared';

function firewallUrl(project: string, rule: string): string {
  return `https://console.cloud.google.com/networking/firewalls/details/${encodeURIComponent(rule)}?project=${encodeURIComponent(project)}`;
}

function instanceUrl(project: string, zone: string, instance: string): string {
  return `https://console.cloud.google.com/compute/instancesDetail/zones/${encodeURIComponent(zone)}/instances/${encodeURIComponent(instance)}?project=${encodeURIComponent(project)}`;
}

export function ExposureView({
  projectId,
  slug,
  rows,
  settings,
  resources,
  canOperate,
}: {
  projectId: string;
  slug: string;
  rows: SecurityRow[];
  settings: SecuritySettings;
  resources: Record<string, string>;
  canOperate: boolean;
}) {
  const t = useTranslator();
  const [accepting, setAccepting] = useState<SecurityRow | null>(null);
  const [showAccepted, setShowAccepted] = useState(false);
  const accepted = rows.filter((row) => row.accepted).length;
  const shown = showAccepted ? rows : rows.filter((row) => !row.accepted);

  return (
    <div className="stack-lg">
      <Panel title={t('security.exposure.title')} icon="globe" bodyClassName="stack">
        <p className="small muted">{t('security.exposure.lede')}</p>
        {!settings.exposureScan ? <Notice tone="info">{t('security.exposureOff')}</Notice> : null}
        {accepted ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowAccepted(!showAccepted)}>
            <Icon name="eye" size={13} />
            {showAccepted ? t('security.hideAccepted') : t('security.showAccepted', { count: accepted })}
          </button>
        ) : null}
      </Panel>

      {shown.length === 0 ? (
        <Panel>
          <Empty title={t('security.exposure.empty')} body={settings.lastScan ? t('security.exposure.emptyBody') : t('security.exposure.notScanned')} />
        </Panel>
      ) : (
        shown.map((row) => {
          const detail = row.detail;
          const project = String(detail.project ?? row.account);
          const zone = String(detail.zone ?? '');
          const rule = String(detail.rule ?? '');
          const ports = (Array.isArray(detail.ports) ? detail.ports : []) as ExposedPort[];
          const owned = (Array.isArray(detail.resourceIds) ? (detail.resourceIds as string[]) : []).filter((id) => resources[id]);
          return (
            <Panel
              key={row.id}
              title={
                <span className="row" style={{ gap: 8 }}>
                  <Icon name="server" size={15} />
                  {row.name}
                  <span className="xs faint">
                    {zone} · {project}
                  </span>
                </span>
              }
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <StateChip row={row} />
                  <AcceptControls projectId={projectId} row={row} canOperate={canOperate} onAccept={setAccepting} />
                </div>
              }
            >
              <div className="row wrap" style={{ gap: 6 }}>
                {detail.allPorts ? <Chip tone="crit">{t('security.port.allPorts')}</Chip> : null}
                {ports.map((port) => (
                  <Chip key={`${port.from}-${port.to}-${port.resource ?? ''}`} tone={port.risk === 'critical' ? 'crit' : 'warn'} title={port.resource ? t('security.exposure.declaredBy', { name: port.resource }) : undefined}>
                    {port.from === port.to ? port.from : `${port.from}-${port.to}`} · {t(`security.port.${port.service}` as MessageKey)}
                  </Chip>
                ))}
              </div>
              <Kv
                items={[
                  [
                    t('security.exposure.rule'),
                    <a key="rule" href={firewallUrl(project, rule)} target="_blank" rel="noreferrer">
                      {rule} <Icon name="external" size={12} />
                    </a>,
                  ],
                  [t('security.exposure.network'), `${String(detail.network ?? '')} · ${t('security.exposure.priority', { priority: Number(detail.priority ?? 1000) })}`],
                  [t('security.exposure.sources'), (Array.isArray(detail.sources) ? (detail.sources as string[]) : []).join(', ')],
                  [t('security.exposure.addresses'), (Array.isArray(detail.externalIps) ? (detail.externalIps as string[]) : []).join(', ')],
                  [
                    t('security.exposure.instance'),
                    <a key="vm" href={instanceUrl(project, zone, row.name)} target="_blank" rel="noreferrer">
                      {row.name} {detail.status ? `(${String(detail.status)})` : ''} <Icon name="external" size={12} />
                    </a>,
                  ],
                  [
                    t('security.exposure.resources'),
                    owned.length ? (
                      <span key="res" className="row wrap" style={{ gap: 6 }}>
                        {owned.map((id) => (
                          <Link key={id} href={`/p/${slug}/resources/${id}`}>
                            {resources[id]}
                          </Link>
                        ))}
                      </span>
                    ) : (
                      t('security.exposure.noResource')
                    ),
                  ],
                ]}
              />
              <div className="stack" style={{ gap: 2 }}>
                <strong className="small">{t('security.exposure.fixTitle')}</strong>
                <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
                  <li>{t('security.exposure.fix.1')}</li>
                  <li>{t('security.exposure.fix.2')}</li>
                  <li>{t('security.exposure.fix.3')}</li>
                </ol>
              </div>
              <AcceptedNote row={row} />
            </Panel>
          );
        })
      )}
      {accepting ? <AcceptDialog projectId={projectId} row={accepting} onClose={() => setAccepting(null)} /> : null}
    </div>
  );
}
