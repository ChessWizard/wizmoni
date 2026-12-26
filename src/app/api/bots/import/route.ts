import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { allows } from '@/core/auth/claims';
import { BOT_PARTS, IMPORT_FEATURE, MAX_BOT_FILE_BYTES, importChoicesSchema, parseBotFile } from '@/core/bots/transfer';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { holdsPermission } from '@/services/auth/claims';
import { apiFeature } from '@/services/auth/guard';
import { FlowProblem } from '@/services/bots/flows';
import { syncSource } from '@/services/bots/sources';
import { TransferProblem, importBot } from '@/services/bots/transfer';
import { readCapped } from '@/services/ingest/body';

export const dynamic = 'force-dynamic';

const CHOICES_BYTES = 500_000;

const bodySchema = z.object({ choices: importChoicesSchema, file: z.unknown() });

const refused = (status: number, error: string, params: Record<string, string | number> = {}) => Response.json({ error, params }, { status });

function readBody(data: Buffer): unknown {
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const user = await apiFeature(['bots.manage', 'bots.transfer']);
  if (!user) return refused(403, 'bots.transfer.error.forbidden');
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return refused(415, 'bots.transfer.error.file');
  const data = await readCapped(request, MAX_BOT_FILE_BYTES + CHOICES_BYTES);
  if (!data) return refused(413, 'bots.transfer.error.size', { limit: MAX_BOT_FILE_BYTES / 1_000_000 });
  const body = bodySchema.safeParse(readBody(data));
  if (!body.success) {
    const message = body.error.issues[0]?.message ?? '';
    return refused(422, message.startsWith('bots.') ? message : 'bots.transfer.error.file');
  }
  const read = parseBotFile(body.data.file);
  if ('error' in read) return refused(422, read.error, read.params);
  const admin = await holdsPermission(user, 'admin');
  const parts = BOT_PARTS.filter((part) => body.data.choices.parts.includes(part) && (part === 'access' ? admin : allows(user.access, IMPORT_FEATURE[part])));
  try {
    const made = await importBot(read.file, { ...body.data.choices, parts }, user.id, { publish: allows(user.access, 'bots.flows.publish'), secrets: allows(user.access, 'bots.flows.secrets') });
    await audit('bots.imported', { bot: made.name, from: read.file.bot.name, ...made.counts }, { userId: user.id });
    if (made.sync.length) {
      after(async () => {
        for (const id of made.sync) await syncSource(id).catch((error: unknown) => console.error(`[wizmoni] source sync: ${describeError(error)}`));
      });
    }
    revalidatePath('/bots');
    return Response.json({ id: made.id, name: made.name, notes: made.notes });
  } catch (error) {
    if (error instanceof TransferProblem || error instanceof FlowProblem) return refused(422, error.message);
    throw error;
  }
}
