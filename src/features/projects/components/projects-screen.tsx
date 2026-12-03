import Link from 'next/link';
import { can } from '@/core/auth/roles';
import type { ProjectSummary } from '@/services/projects/repo';
import type { SignedInUser } from '@/services/auth/session';
import type { Translator } from '@/shared/i18n/translate';
import type { ResourceKind } from '@/core/resources/kinds';
import { providerById } from '@/core/providers/registry';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { ResourceMark, TechLogo } from '@/shared/ui/tech-logos';
import { ButtonLink, Chip, Empty, PageHead } from '@/shared/ui/primitives';

export function ProjectsScreen({ projects, user, t }: { projects: ProjectSummary[]; user: SignedInUser; t: Translator }) {
  const canConfigure = can(user.role, 'configure');
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.console')}
        title={t('projects.title')}
        lede={t('projects.lede')}
        actions={canConfigure ? <ButtonLink href="/projects/new" variant="primary" icon="plus">{t('project.create')}</ButtonLink> : null}
      />
      {projects.length === 0 ? (
        <div className="panel">
          <Empty
            title={t('projects.empty.title')}
            body={t('projects.empty.body')}
            action={canConfigure ? <ButtonLink href="/projects/new" variant="primary" icon="plus">{t('project.create')}</ButtonLink> : null}
          />
        </div>
      ) : (
        <div className="grid cols-3">
          {projects.map((project) => {
            const health = project.openFindings.CRIT ? 'crit' : project.openFindings.WARN ? 'warn' : 'ok';
            return (
              <Link key={project.id} href={`/p/${project.slug}`} className="panel pad stack" style={{ color: 'inherit', textDecoration: 'none' }}>
                <div className="row spread">
                  <div className="row">
                    <span className={`dot ${health}`} />
                    <h3>{project.name}</h3>
                  </div>
                  <Chip tone="accent">{t(`project.env.${project.environment}`)}</Chip>
                </div>
                {project.description ? <p className="muted small">{project.description}</p> : null}
                {project.providers.length ? (
                  <div className="row wrap" style={{ gap: 8 }}>
                    {project.providers.map((id) => {
                      const provider = providerById(id);
                      return provider?.tech ? (
                        <span key={id} className="row xs muted" style={{ gap: 5 }}>
                          <TechLogo tech={provider.tech} size={14} />
                          {t(`provider.${id}` as MessageKey)}
                        </span>
                      ) : null;
                    })}
                  </div>
                ) : null}
                <div className="row wrap">
                  {Object.entries(project.kinds).map(([kind, count]) => (
                    <Chip key={kind}>
                      <ResourceMark kind={kind as ResourceKind} platform={null} size={12} />
                      {count} {t(`kind.${kind}` as MessageKey)}
                    </Chip>
                  ))}
                  {!project.resources ? (
                    <Chip>
                      <Icon name="resources" size={12} />
                      {t('projects.resources', { count: 0 })}
                    </Chip>
                  ) : null}
                  {project.openFindings.CRIT ? <Chip tone="crit">{t('projects.crit', { count: project.openFindings.CRIT })}</Chip> : null}
                  {project.openFindings.WARN ? <Chip tone="warn">{t('projects.warn', { count: project.openFindings.WARN })}</Chip> : null}
                  {!project.openFindings.CRIT && !project.openFindings.WARN ? <Chip tone="ok">{t('projects.healthy')}</Chip> : null}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
