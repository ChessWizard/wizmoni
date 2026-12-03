import { prisma } from '@/services/db/client';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json({ status: 'ok' });
  } catch (error) {
    return Response.json({ status: 'degraded', error: describeError(error) }, { status: 503 });
  }
}
