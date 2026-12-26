'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InvalidResource } from '@/services/resources/repo';
import { useTranslator } from '@/shared/i18n/provider';
import { ButtonLink, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';

export function InvalidResourcesNotice({ slug, resources }: { slug: string; resources: InvalidResource[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  if (!resources.length) return null;
  return (
    <Notice tone="warn">
      <div className="stack-xs">
        <strong>{t('resources.invalid.title', { count: resources.length })}</strong>
        <span className="small">{t(allowed('resources.manage') ? 'resources.invalid.body' : 'resources.invalid.bodyViewer')}</span>
        <ul className="invalid-resources">
          {resources.map((resource) => (
            <li key={resource.id}>
              {allowed('resources.manage') ? <Link href={`/p/${slug}/resources/${resource.id}/edit`}>{resource.name}</Link> : <strong>{resource.name}</strong>}
              <span className="xs muted mono">{resource.issue}</span>
            </li>
          ))}
        </ul>
      </div>
    </Notice>
  );
}

export function InvalidResourceGate({ slug, resource, children }: { slug: string; resource: InvalidResource; children: ReactNode }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const segment = useSelectedLayoutSegment();
  if (segment === 'edit' && allowed('resources.manage')) return <>{children}</>;
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }, { label: t('resources.invalid.eyebrow') }]} />} title={resource.name} />
      <Panel>
        <div className="stack">
          <Notice tone="warn">
            <div className="stack-xs">
              <strong>{t('resources.invalid.one')}</strong>
              <span className="xs mono">{resource.issue}</span>
            </div>
          </Notice>
          <p className="small muted">{t(allowed('resources.manage') ? 'resources.invalid.oneBody' : 'resources.invalid.bodyViewer')}</p>
          {allowed('resources.manage') ? (
            <div className="row">
              <ButtonLink href={`/p/${slug}/resources/${resource.id}/edit`} variant="primary" icon="settings">
                {t('resources.invalid.fix')}
              </ButtonLink>
            </div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}
