import { notFound } from 'next/navigation';
import { allows, permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { attackDetail } from '@/services/security/attacks';
import { securitySettings } from '@/services/security/scan';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { loadProjectFeature } from '@/features/projects/load';
import { AttackView } from '@/features/security/components/attack-view';
import { SecurityClaude } from '@/features/security/components/security-claude';

export default async function AttackPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectFeature(slug, 'security.attacks'), serverTranslator()]);
  const [detail, settings] = await Promise.all([attackDetail(project.id, project.slug, id), securitySettings(project.id)]);
  if (!detail) notFound();
  const shown = { ...detail, logs: allows(project.access, 'resources.logs') ? detail.logs : null, finding: permits(project.access, 'insights', 'view') ? detail.finding : null };
  return (
    <div className="page">
      <PageHead
        eyebrow={
          <Trail
            steps={[
              { label: t('security.title'), href: `/p/${project.slug}/security` },
              { label: t('security.tab.attacks'), href: `/p/${project.slug}/security?tab=attacks` },
            ]}
          />
        }
        title={t('attack.title', { type: t(`attack.type.${detail.attack.type}`), resource: detail.attack.resourceName })}
        lede={t('attack.lede')}
      />
      <AttackView projectId={project.id} slug={project.slug} detail={shown} blocking={settings.blocking} extra={<SecurityClaude projectId={project.id} slug={project.slug} subject={{ type: 'attack', id: detail.attack.id }} title={t('attack.title', { type: t(`attack.type.${detail.attack.type}`), resource: detail.attack.resourceName })} />} />
    </div>
  );
}
