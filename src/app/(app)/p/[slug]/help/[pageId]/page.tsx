import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { helpCenterOf, pageDetailOf, pageOf } from '@/services/help/centers';
import { helpUrl } from '@/services/help/public';
import { loadProject } from '@/features/projects/load';
import { HelpEditor } from '@/features/help/components/help-editor';

export default async function HelpPageEditor({ params, searchParams }: { params: Promise<{ slug: string; pageId: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ slug, pageId }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const [center, row] = await Promise.all([helpCenterOf(project.id), pageOf(project.id, pageId)]);
  if (!center || !row) notFound();
  const page = pageDetailOf(row);
  const language = center.languages.find((code) => code === query.lang) ?? center.language;
  const translation = page.translations.find((item) => item.language === language) ?? null;
  const live = language === center.language ? page.live : Boolean(translation?.live);
  return (
    <HelpEditor
      key={`${page.id}:${language}:${page.updatedAt}:${translation?.updatedAt ?? 0}`}
      data={{
        project: { id: project.id, slug: project.slug },
        center: { title: center.title, enabled: center.enabled, language: center.language, languages: center.languages },
        language,
        sections: center.sections,
        pages: center.pages.map((item) => ({ id: item.id, slug: item.slug, title: item.title })),
        page,
        liveUrl: center.enabled && live ? helpUrl(center, page.slug, language === center.language ? null : language) : null,
        canOperate: can(project.role, 'operate'),
      }}
    />
  );
}
