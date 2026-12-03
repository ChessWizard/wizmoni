import { z } from 'zod';
import { audit } from '@/services/audit/log';
import { acceptInvitation, InvitationError } from '@/services/auth/invitations';
import { createSession } from '@/services/auth/session';

/** Accept an invitation: create the account it names and sign the new person in. */
export const dynamic = 'force-dynamic';

const bodySchema = z.object({ token: z.string().min(1).max(200), name: z.string().max(80), password: z.string().max(200) });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'invite.error.invalid' }, { status: 400 });
  try {
    const user = await acceptInvitation(parsed.data);
    await createSession(user.id, request.headers.get('user-agent') ?? undefined);
    await audit('user.joined', { email: user.email, role: user.role }, { userId: user.id });
    return Response.json({ ok: true });
  } catch (error) {
    const key = error instanceof InvitationError ? error.message : 'invite.error.failed';
    return Response.json({ error: key }, { status: 400 });
  }
}
