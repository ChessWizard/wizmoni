'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import { MODEL_PATTERN } from '@/core/claude/models';
import { EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { securitySubjectSchema } from '@/core/security/subjects';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { Started } from '@/services/claude/ask';
import { getLocale } from '@/services/panel/locale';
import type { SecurityThread } from '@/services/security/claude';
import { askAboutSecurity, securityThread } from '@/services/security/claude';

const pickSchema = z
  .object({
    model: z.string().trim().regex(MODEL_PATTERN).nullable().optional().catch(null),
    effort: z.enum(EFFORTS).nullable().optional().catch(null),
    language: z.enum(OUTPUT_LANGUAGES).nullable().optional().catch(null),
  })
  .catch({});

export async function securityThreadAction(projectId: string, subject: unknown): Promise<SecurityThread> {
  await requireFeature('security.claude', projectId);
  return securityThread(projectId, securitySubjectSchema.parse(subject));
}

export async function askSecurityAction(projectId: string, subject: unknown, pick: unknown): Promise<Started> {
  const user = await requireFeature('security.claude', projectId);
  const parsed = securitySubjectSchema.safeParse(subject);
  if (!parsed.success) return { error: 'claudeAsk.error.missing' };
  const started = await askAboutSecurity({ projectId, subject: parsed.data, userId: user.id, pick: pickSchema.parse(pick ?? {}), locale: await getLocale() });
  if ('id' in started) {
    await audit('security.analysis', { subject: parsed.data.type, id: parsed.data.id, analysis: started.id }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
  }
  return started;
}
