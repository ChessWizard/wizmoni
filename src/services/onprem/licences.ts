import type { Installation, Licence, Prisma, Product } from '@prisma/client';
import type { LicenceDates, LicenceInput, LicenceLimit } from '@/core/onprem/licence';
import { entitlementOf, licenceDates, licencePayload, licenceState, plansOf, toldAtIssue } from '@/core/onprem/licence';
import type { Entitlement } from '@/core/onprem/release';
import { prisma } from '@/services/db/client';
import { newSerial, signLicence } from './crypto';
import { OnpremError } from './errors';
import { signingKey } from './keys';
import { lockInstallation } from './locks';

export interface CoveredMachine {
  id: string;
  name: string;
  machine: string;
}

export interface ToldDays {
  expiry: number | null;
  updates: number | null;
}

export function datesOf(licence: Pick<Licence, 'state' | 'startsAt' | 'expiresAt' | 'updatesUntil'>): LicenceDates {
  return { state: licence.state, startsAt: licence.startsAt.getTime(), expiresAt: licence.expiresAt?.getTime() ?? null, updatesUntil: licence.updatesUntil?.getTime() ?? null };
}

export function machinesOf(value: unknown): CoveredMachine[] {
  return Array.isArray(value) ? value.filter((item): item is CoveredMachine => Boolean(item) && typeof item === 'object' && typeof (item as CoveredMachine).machine === 'string') : [];
}

export function limitsOf(value: unknown): LicenceLimit[] {
  return Array.isArray(value) ? value.filter((item): item is LicenceLimit => Boolean(item) && typeof item === 'object' && typeof (item as LicenceLimit).key === 'string' && typeof (item as LicenceLimit).value === 'number') : [];
}

export function toldOf(value: unknown): ToldDays {
  const told = (value ?? {}) as Partial<ToldDays>;
  return { expiry: typeof told.expiry === 'number' ? told.expiry : null, updates: typeof told.updates === 'number' ? told.updates : null };
}

export function currentLicence(installationId: string): Promise<Licence | null> {
  return prisma.licence.findFirst({ where: { installationId, state: 'active' }, orderBy: { createdAt: 'desc' } });
}

export function entitlementFor(licence: Licence | null, now = Date.now()): Entitlement {
  return entitlementOf(licence ? datesOf(licence) : null, now);
}

export async function issueLicence(installation: Installation & { product: Product }, input: LicenceInput, actor: string | null, now = Date.now()): Promise<{ licence: Licence; replaced: Licence | null }> {
  const plan = plansOf(installation.product.plans).find((item) => item.key === input.plan);
  const chosen = input.serverIds.length ? await prisma.installationServer.findMany({ where: { installationId: installation.id, id: { in: input.serverIds } }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }) : [];
  if (chosen.length !== input.serverIds.length) throw new OnpremError('onprem.error.serverMissing');
  const unknown = chosen.find((server) => !server.machine);
  if (unknown) throw new OnpremError('onprem.error.serverMachine', unknown.name);
  const machines = chosen.map((server): CoveredMachine => ({ id: server.id, name: server.name, machine: server.machine ?? '' }));
  const key = await signingKey(installation.productId);
  const serial = newSerial();
  const planKey = plan?.key ?? 'custom';
  const settled: LicenceInput = { ...input, plan: planKey, servers: chosen.length ? chosen.length : input.servers };
  const payload = licencePayload({ product: installation.product.slug, installation: installation.id, serial, customer: installation.customer, issuedAt: now, input: settled, machines: machines.map((item) => item.machine) });
  const dates = licenceDates(input);
  const told: ToldDays = { expiry: toldAtIssue(dates.expiresAt?.getTime() ?? null, now), updates: toldAtIssue(dates.updatesUntil?.getTime() ?? null, now) };
  return prisma.$transaction(async (tx) => {
    await lockInstallation(tx, installation.id);
    const replaced = await tx.licence.findFirst({ where: { installationId: installation.id, state: 'active' }, orderBy: { createdAt: 'desc' } });
    await tx.licence.updateMany({ where: { installationId: installation.id, state: 'active' }, data: { state: 'replaced', endedAt: new Date(now) } });
    const licence = await tx.licence.create({
      data: {
        installationId: installation.id,
        serial,
        plan: planKey,
        planName: plan?.name ?? '',
        contract: input.contract,
        servers: settled.servers,
        machines: machines as unknown as Prisma.InputJsonValue,
        limits: input.limits as unknown as Prisma.InputJsonValue,
        features: input.features,
        ...dates,
        token: signLicence(payload, key.kid, key.privateKey),
        keyId: key.kid,
        told: told as unknown as Prisma.InputJsonValue,
        createdBy: actor,
        createdAt: new Date(now),
      },
    });
    return { licence, replaced };
  });
}

export async function withdrawLicence(installationId: string, id: string, reason: string): Promise<Licence> {
  const licence = await prisma.licence.findFirst({ where: { id, installationId } });
  if (!licence || licence.state !== 'active') throw new OnpremError('onprem.error.licenceMissing');
  if (!reason.trim()) throw new OnpremError('onprem.error.withdrawReason');
  return prisma.licence.update({ where: { id }, data: { state: 'withdrawn', reason: reason.trim().slice(0, 500), endedAt: new Date() } });
}

export async function markDelivered(licence: Pick<Licence, 'id' | 'deliveredAt'>): Promise<void> {
  if (!licence.deliveredAt) await prisma.licence.update({ where: { id: licence.id }, data: { deliveredAt: new Date() } });
}

export async function markInstalled(installationId: string, serial: string | null): Promise<void> {
  if (serial) await prisma.licence.updateMany({ where: { installationId, serial, installedAt: null }, data: { installedAt: new Date() } });
}

export function stateNow(licence: Licence, now = Date.now()): ReturnType<typeof licenceState> {
  return licenceState(datesOf(licence), now);
}
