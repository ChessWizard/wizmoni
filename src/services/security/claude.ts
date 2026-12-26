import type { SecuritySubject } from '@/core/security/subjects';
import type { CallPick, Started } from '@/services/claude/ask';
import { startAnalysis } from '@/services/claude/analysis';
import { prisma } from '@/services/db/client';
import type { Locale } from '@/shared/i18n/config';
import { securityReport } from './report';

export interface SecurityThread {
  rootId: string | null;
  running: boolean;
  followUps: number;
  at: number | null;
}

interface StoredInput {
  followUp?: { rootId?: unknown };
}

const about = (projectId: string, subject: SecuritySubject) => ({
  projectId,
  kind: 'security',
  AND: [{ input: { path: ['subject', 'type'], equals: subject.type } }, { input: { path: ['subject', 'id'], equals: subject.id } }],
});

export async function securityThread(projectId: string, subject: SecuritySubject): Promise<SecurityThread> {
  const rows = await prisma.analysis.findMany({ where: about(projectId, subject), orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, input: true, status: true, createdAt: true } });
  const parentOf = (row: (typeof rows)[number]) => (row.input as StoredInput | null)?.followUp?.rootId ?? null;
  const root = rows.find((row) => !parentOf(row)) ?? null;
  if (!root) return { rootId: null, running: false, followUps: 0, at: null };
  const followUps = rows.filter((row) => parentOf(row) === root.id);
  return { rootId: root.id, running: root.status === 'RUNNING' || followUps.some((row) => row.status === 'RUNNING'), followUps: followUps.length, at: root.createdAt.getTime() };
}

export async function askAboutSecurity(input: { projectId: string; subject: SecuritySubject; userId: string; pick?: CallPick | null; locale: Locale }): Promise<Started> {
  const thread = await securityThread(input.projectId, input.subject);
  if (thread.rootId && thread.running) return { id: thread.rootId, reused: false };
  const language = input.pick?.language ?? input.locale;
  const built = await securityReport(input.projectId, input.subject, language);
  if (!built) return { error: 'claudeAsk.error.missing' };
  const id = await startAnalysis({
    projectId: input.projectId,
    resourceId: built.resourceId,
    userId: input.userId,
    trigger: 'manual',
    kind: 'security',
    model: input.pick?.model ?? null,
    effort: input.pick?.effort ?? null,
    language,
    report: built.report,
    label: built.label,
    subject: input.subject,
  });
  return { id, reused: false };
}
