import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { helpCenterOf, pageDetailOf, pageOf } from '@/services/help/centers';
import { helpUrl } from '@/services/help/public';
import { loadProjectArea } from '@/features/projects/load';
import { HelpEditor } from '@/features/help/components/help-editor';

export default async function HelpPageEditor({ params, searchParams }: { params: Promise<{ slug: string; centerId: string; pageId: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ slug, centerId, pageId }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'help')]);
  const [center, row] = await Promise.all([helpCenterOf(centerId), pageOf(centerId, pageId)]);
  if (!center || center.projectId !== project.id || !row) notFound();
  const page = pageDetailOf(row);
  const language = center.languages.find((code) => code === query.lang) ?? center.language;
  const translation = page.translations.find((item) => item.language === language) ?? null;
  const live = language === center.language ? page.live : Boolean(translation?.live);
  return (
    <HelpEditor
      key={`${page.id}:${language}:${page.updatedAt}:${translation?.updatedAt ?? 0}`}
      data={{
        project: { id: project.id, slug: project.slug },
        center: { id: center.id, title: center.title, enabled: center.enabled, language: center.language, languages: center.languages },
        language,
        sections: center.sections,
        pages: center.pages.map((item) => ({ id: item.id, slug: item.slug, title: item.title })),
        page,
        liveUrl: center.enabled && live ? helpUrl(center.route, { kind: 'page', page: page.slug }, language) : null,
        canOperate: permits(project.access, 'help', 'operate'),
      }}
    />
  );
}
