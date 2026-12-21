import { isClaudeProcess, processEngine, resolveChoice } from '@/core/claude/processes';
import { apiAccess } from '@/services/auth/guard';
import { modelOptions } from '@/services/claude/models';
import { projectClaude } from '@/services/settings/project-claude';
import { assistantSettings } from '@/services/settings/settings';

export const dynamic = 'force-dynamic';

/** What an "Analyse" button offers: the models this key can use and the defaults from Settings. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const projectId = query.get('project');
  const asked = query.get('process');
  const process = isClaudeProcess(asked) ? asked : 'analysis';
  if (!(await apiAccess('assistant', 'view', projectId || undefined))) return new Response('unauthorized', { status: 401 });
  const [settings, models, project] = await Promise.all([assistantSettings(), modelOptions(), projectId ? projectClaude(projectId) : Promise.resolve(null)]);
  const choice = resolveChoice(settings, project, process);
  const options = [...models.models];
  if (!options.some((option) => option.id === choice.model)) options.unshift({ id: choice.model, name: choice.model });
  return Response.json({ engine: processEngine(settings, process), defaultModel: choice.model, defaultEffort: choice.effort, options, source: choice.modelFrom === 'project' || choice.effortFrom === 'project' ? 'project' : 'global' });
}
