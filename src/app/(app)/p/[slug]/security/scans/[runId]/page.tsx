import { notFound } from 'next/navigation';
import { CHECK_STATES } from '@/core/security/checks';
import { failingIn } from '@/core/security/scans';
import { requireUser } from '@/services/auth/guard';
import { getLocale } from '@/services/panel/locale';
import { serverTranslator } from '@/services/panel/translator';
import { subjectsFor } from '@/services/security/guides';
import { scanRunDetail } from '@/services/security/scans';
import { translateDynamic } from '@/shared/i18n/translate';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { loadProjectFeature } from '@/features/projects/load';
import { GuideSubjects } from '@/features/security/components/problem-parts';
import { ScanRunView } from '@/features/security/components/scan-run-view';
import { SecurityClaude } from '@/features/security/components/security-claude';

export default async function ScanRunPage({ params, searchParams }: { params: Promise<{ slug: string; runId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, runId }, search] = await Promise.all([params, searchParams]);
  const [, project, t, locale] = await Promise.all([requireUser(), loadProjectFeature(slug, 'security.scans'), serverTranslator(), getLocale()]);
  const detail = await scanRunDetail(project.id, runId);
  if (!detail) notFound();
  const subjects = await subjectsFor(project.id, failingIn(detail.results));
  const state = CHECK_STATES.find((item) => item === search.state) ?? 'all';
  return (
    <div className="page">
      <PageHead
        eyebrow={
          <Trail
            steps={[
              { label: t('security.title'), href: `/p/${project.slug}/security` },
              { label: t('security.tab.scans'), href: `/p/${project.slug}/security?tab=scans` },
            ]}
          />
        }
        title={translateDynamic(locale, detail.run.name, undefined, detail.run.name)}
        lede={t('security.run.lede')}
      />
      <GuideSubjects subjects={subjects}>
        <ScanRunView projectId={project.id} slug={project.slug} run={detail.run} results={detail.results} initialState={state} extra={detail.run.status === 'RUNNING' ? null : <SecurityClaude projectId={project.id} slug={project.slug} subject={{ type: 'scan', id: detail.run.id }} title={t('security.claude.chatTitle.scan')} />} />
      </GuideSubjects>
    </div>
  );
}
