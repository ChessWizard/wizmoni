import { z } from 'zod';

export const SECURITY_SUBJECTS = ['posture', 'scan', 'attack', 'resource'] as const;
export type SecuritySubjectType = (typeof SECURITY_SUBJECTS)[number];

export const securitySubjectSchema = z
  .object({ type: z.enum(SECURITY_SUBJECTS), id: z.string().trim().max(64).default('') })
  .refine((value) => value.type === 'posture' || value.id.length > 0, 'form.error.invalid')
  .transform((value) => (value.type === 'posture' ? { ...value, id: '' } : value));
export type SecuritySubject = z.output<typeof securitySubjectSchema>;

export const SECURITY_PARTS = ['overview', 'attacks', 'attack', 'scans', 'scan', 'blocks', 'inventory'] as const;
export type SecurityPart = (typeof SECURITY_PARTS)[number];
