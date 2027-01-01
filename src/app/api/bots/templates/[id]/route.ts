import { apiAnyFeature } from '@/services/auth/guard';
import { botById } from '@/services/bots/repo';
import { flowTemplates, templateAccounts } from '@/services/bots/templates';

export const dynamic = 'force-dynamic';

const JUST_NOW_MS = 5_000;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAnyFeature(['bots.flows.edit', 'bots.try.live', 'bots.conversations.reply']))) return new Response('unauthorized', { status: 401 });
  if (!(await botById(id))) return new Response('bots.error.missing', { status: 404 });
  const fresh = new URL(request.url).searchParams.get('fresh') === '1';
  const accounts = await templateAccounts(id, fresh ? JUST_NOW_MS : undefined);
  return Response.json({ accounts, flows: accounts.some((account) => account.templates === null) ? await flowTemplates(id) : [] }, { headers: { 'cache-control': 'no-store' } });
}
