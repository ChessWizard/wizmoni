import { visibleProjectIds } from '@/services/auth/access';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { listProjects } from '@/services/projects/repo';
import { ProjectsScreen } from '@/features/projects/components/projects-screen';

export default async function ProjectsPage() {
  const [user, t] = await Promise.all([requireUser(), serverTranslator()]);
  const projects = await listProjects(await visibleProjectIds(user));
  return <ProjectsScreen projects={projects} user={user} t={t} />;
}
