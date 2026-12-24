import { audit } from '@/services/audit/log';
import { readCapped } from '@/services/ingest/body';
import { addressOf } from '@/services/onprem/api';
import { PAGE_HEADERS, approvalPage, closedPage } from '@/services/onprem/approval-page';
import { approvalDecided } from '@/services/onprem/notices';
import { approvalFor, decideApproval } from '@/services/onprem/upgrades';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { token } = await params;
  const approval = await approvalFor(token);
  return new Response(approval ? approvalPage(approval) : closedPage(), { status: approval ? 200 : 404, headers: PAGE_HEADERS });
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { token } = await params;
  const approval = await approvalFor(token);
  if (!approval) return new Response(closedPage(), { status: 404, headers: PAGE_HEADERS });
  const form = new URLSearchParams((await readCapped(request, 4096))?.toString('utf8') ?? '');
  const decision = form.get('decision');
  const name = (form.get('name') ?? '').trim();
  if (decision !== 'approve' && decision !== 'decline') return new Response(approvalPage(approval), { status: 400, headers: PAGE_HEADERS });
  if (!name) return new Response(approvalPage(approval, new Date(), true), { status: 400, headers: PAGE_HEADERS });
  if (await decideApproval(approval, decision, name)) {
    await audit(decision === 'approve' ? 'onprem.upgrade.approved' : 'onprem.upgrade.declined', { version: approval.toVersion, by: name.slice(0, 120), address: addressOf(request) }, { projectId: approval.installation.projectId });
    await approvalDecided(approval.installation, approval, decision, name.slice(0, 120));
  }
  return new Response(null, { status: 303, headers: { ...PAGE_HEADERS, location: token } });
}
