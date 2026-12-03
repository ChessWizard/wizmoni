'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { formatPairingCode } from '@/core/agent/protocol';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { cancelPairing, openPairing, renameAgent, revokeAgent } from '@/services/agent/registry';

/** A pairing code for the signed-in person's own machine. Shown once; only its HMAC is kept. */
export async function openPairingAction(label?: string): Promise<{ code: string; expiresAt: number }> {
  const user = await requirePermission('operate');
  const name = z.string().trim().max(80).optional().parse(label);
  const offer = await openPairing(user.id, name);
  await audit('agent.pairing.opened', { label: name ?? '' }, { userId: user.id });
  return { code: formatPairingCode(offer.code), expiresAt: offer.expiresAt.getTime() };
}

export async function cancelPairingAction(): Promise<void> {
  const user = await requirePermission('operate');
  await cancelPairing(user.id);
  revalidatePath('/settings');
}

export async function revokeAgentAction(agentId: string): Promise<void> {
  const user = await requirePermission('operate');
  if (await revokeAgent(user.id, agentId)) await audit('agent.revoked', { agentId }, { userId: user.id });
  revalidatePath('/settings');
}

export async function renameAgentAction(agentId: string, name: string): Promise<void> {
  const user = await requirePermission('operate');
  const value = z.string().trim().min(1).max(80).parse(name);
  await renameAgent(user.id, agentId, value);
  revalidatePath('/settings');
}
