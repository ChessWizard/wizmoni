'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ProductView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { KindChip, ReleaseChip, SupportChip } from '@/features/onprem/components/onprem-bits';
import { ReleaseDialog, UploadDialog } from './release-dialogs';

export function ProductReleases({ product }: { product: ProductView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [open, setOpen] = useState<'upload' | 'new' | null>(null);
  const actions = allowed('products.releases') ? (
    <div className="row wrap">
      <button type="button" className="btn" onClick={() => setOpen('new')}>
        <Icon name="edit" size={15} />
        {t('products.release.new')}
      </button>
      <button type="button" className="btn btn-primary" onClick={() => setOpen('upload')}>
        <Icon name="upload" size={15} />
        {t('products.upload.open')}
      </button>
    </div>
  ) : null;
  return (
    <>
      <div className="env-tools">
        <p className="small muted op-lede">{t('products.releases.lede', { count: product.supportedLines })}</p>
        {product.releases.length ? actions : null}
      </div>
      {product.releases.length ? (
        <Panel bodyClassName="op-flush">
          <ul className="op-list">
            {product.releases.map((release) => (
              <li key={release.id}>
                <Link className="op-release-row" href={`/products/${product.id}/releases/${release.id}`}>
                  <span className="op-release-version">
                    <strong className="mono">{release.version}</strong>
                    <span className="xs muted">{format.day(release.releasedAt)}</span>
                  </span>
                  <span className="row wrap">
                    <ReleaseChip state={release.state} />
                    <KindChip kind={release.kind} />
                    {release.requiredStop ? (
                      <Chip tone="info" title={t('products.release.requiredStopHint')}>
                        {t('products.release.requiredStop')}
                      </Chip>
                    ) : null}
                    {release.signed ? null : <Chip title={t('products.release.unsignedHint')}>{t('products.release.unsigned')}</Chip>}
                  </span>
                  <span className="row wrap">{release.state === 'stable' || release.installed ? <SupportChip state={release.support} /> : null}</span>
                  <span className="small muted op-release-count">{release.installed ? t('products.releases.installed', { count: release.installed }) : '—'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <div className="panel">
          <Empty title={t('products.releases.empty')} body={t('products.releases.emptyBody')} action={actions} />
        </div>
      )}
      {open === 'upload' ? <UploadDialog productId={product.id} onClose={() => setOpen(null)} /> : null}
      {open === 'new' ? <ReleaseDialog productId={product.id} release={null} onClose={() => setOpen(null)} onDone={(_, id) => router.push(`/products/${product.id}/releases/${id}`)} /> : null}
    </>
  );
}
