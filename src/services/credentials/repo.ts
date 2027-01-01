import { prisma } from '@/services/db/client';
import { encryptSecret } from '@/services/auth/crypto';
import { describeKeyFile } from '@/services/gcp/auth';

export interface CredentialSummary {
  id: string;
  name: string;
  kind: string;
  label: string;
  project: string | null;
  /** The cloud connection a cluster signs in through. */
  through: string | null;
  createdAt: Date;
}

export async function listCredentials(projectId: string): Promise<CredentialSummary[]> {
  const rows = await prisma.credential.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  return rows.map((row) => {
    const meta = (row.meta ?? {}) as { label?: string; project?: string | null; kubernetes?: { through?: { credentialId?: string } } };
    return { id: row.id, name: row.name, kind: row.kind, label: meta.label ?? '', project: meta.project ?? null, through: meta.kubernetes?.through?.credentialId ?? null, createdAt: row.createdAt };
  });
}

/** A key file (service account or ADC) is stored encrypted; the metadata server needs nothing. */
export async function createCredential(projectId: string, input: { name: string; source: 'key' | 'metadata'; keyText?: string; quotaProject?: string }) {
  if (input.source === 'metadata') {
    return prisma.credential.create({
      data: { projectId, name: input.name.trim(), kind: 'gcp-metadata', meta: { label: 'metadata server', project: null } },
    });
  }
  const text = (input.keyText ?? '').trim();
  const described = describeKeyFile(text);
  return prisma.credential.create({
    data: {
      projectId,
      name: input.name.trim(),
      kind: described.kind,
      secret: encryptSecret(text),
      meta: { label: described.label, project: described.project, quotaProject: input.quotaProject || described.project },
    },
  });
}

export async function deleteCredential(id: string): Promise<void> {
  await prisma.credential.delete({ where: { id } });
}
