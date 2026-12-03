import { serverTranslator } from '@/services/panel/translator';
import { requireUser } from '@/services/auth/guard';
import { PageHead, Panel } from '@/shared/ui/primitives';
import { ProjectForm } from '@/features/projects/components/project-form';

export default async function NewProjectPage() {
  await requireUser();
  const t = await serverTranslator();
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.projects')} title={t('project.create')} lede={t('project.createLede')} />
      <Panel>
        <ProjectForm />
      </Panel>
    </div>
  );
}
