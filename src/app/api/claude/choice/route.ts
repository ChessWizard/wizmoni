import { apiUser } from '@/services/auth/guard';
import { modelOptions } from '@/services/claude/models';
import { assistantSettings } from '@/services/settings/settings';

export const dynamic = 'force-dynamic';

/** What an "Analyse" button offers: the models this key can use and the defaults from Settings. */
export async function GET() {
  if (!(await apiUser('view'))) return new Response('unauthorized', { status: 401 });
  const [settings, models] = await Promise.all([assistantSettings(), modelOptions()]);
  const options = [...models.models];
  if (!options.some((option) => option.id === settings.analysis.model)) options.unshift({ id: settings.analysis.model, name: settings.analysis.model });
  return Response.json({ engine: settings.analysis.engine, defaultModel: settings.analysis.model, defaultEffort: settings.analysis.effort, options });
}
