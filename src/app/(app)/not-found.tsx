import { serverTranslator } from '@/services/panel/translator';
import { ButtonLink, Empty, Panel } from '@/shared/ui/primitives';

export default async function MissingPage() {
  const t = await serverTranslator();
  return (
    <div className="page">
      <Panel>
        <Empty
          title={t('page.missing.title')}
          body={t('page.missing.body')}
          action={
            <ButtonLink href="/projects" icon="layers">
              {t('nav.projects')}
            </ButtonLink>
          }
        />
      </Panel>
    </div>
  );
}
