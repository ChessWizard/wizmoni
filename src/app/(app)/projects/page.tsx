import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { listProjects } from '@/services/projects/repo';
import { ProjectsScreen } from '@/features/projects/components/projects-screen';

export default async function ProjectsPage() {
  const [user, projects, t] = await Promise.all([requireUser(), listProjects(), serverTranslator()]);
  return <ProjectsScreen projects={projects} user={user} t={t} />;
}
