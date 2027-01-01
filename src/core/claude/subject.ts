import { z } from 'zod';

export const CHAT_SUBJECT_KINDS = ['run', 'pull', 'workflow', 'conflict'] as const;
export type ChatSubjectKind = (typeof CHAT_SUBJECT_KINDS)[number];

export const SUBJECT_CONTEXT_LIMIT = 200_000;

export const chatSubjectSchema = z.object({
  kind: z.enum(CHAT_SUBJECT_KINDS),
  ref: z.string().min(1).max(200),
  label: z.string().max(200),
  href: z.string().max(400).nullable().default(null),
  context: z.string().max(SUBJECT_CONTEXT_LIMIT),
});
export type ChatSubject = z.infer<typeof chatSubjectSchema>;

export function chatSubjectOf(value: unknown): ChatSubject | null {
  const parsed = chatSubjectSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function fitSubjectContext(text: string): string {
  return text.length > SUBJECT_CONTEXT_LIMIT ? `${text.slice(0, SUBJECT_CONTEXT_LIMIT - 40)}\n[material truncated]` : text;
}

export function subjectBlock(subject: ChatSubject): string {
  const label = subject.label.replace(/"/g, "'");
  return [
    `<conversation_subject kind="${subject.kind}" label="${label}">`,
    'The person opened this conversation from the page this material describes; answer about it first and use it as evidence. It was captured when the conversation began, so newer events may be missing.',
    subject.context,
    '</conversation_subject>',
  ].join('\n');
}
