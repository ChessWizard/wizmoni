import { visibleProjectIds } from '@/services/auth/access';
import { holdsPermission } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { listProjects } from '@/services/projects/repo';
import { ProjectsScreen } from '@/features/projects/components/projects-screen';

export default async function ProjectsPage() {
  const [user, t] = await Promise.all([requireUser(), serverTranslator()]);
  const [projects, canConfigure] = await Promise.all([visibleProjectIds(user).then(listProjects), holdsPermission(user, 'configure')]);
  return <ProjectsScreen projects={projects} canConfigure={canConfigure} t={t} />;
}
