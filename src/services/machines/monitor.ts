import type { MachineCloud, MachineReading } from '@/core/machines/derive';
import { machineReadingSchema } from '@/core/machines/derive';
import { vmCloud, vmReading } from '@/core/machines/virtual';
import type { MachineConfig, VmHost } from '@/core/resources/kinds';
import { cloudMachine } from '@/services/hosts/platform';
import { httpCall } from '@/services/net/http';

const TIMEOUT_MS = 20_000;

export interface MachineAnswer {
  reading: MachineReading;
  latencyMs: number;
  cloud?: MachineCloud;
}

/** A machine as the agent on it answers, or as its cloud describes it. */
export async function readMachine(config: MachineConfig, credentialId: string | null): Promise<MachineAnswer> {
  const started = performance.now();
  const vm = await cloudMachine(config, credentialId);
  if (vm) return { reading: vmReading(vm, Date.now()), latencyMs: Math.round(performance.now() - started), cloud: vmCloud(vm, config.host as VmHost) };
  const answer = await httpCall(`http://${config.address}/machine`, { timeoutMs: TIMEOUT_MS });
  const latencyMs = Math.round(performance.now() - started);
  if (answer.status !== 200) throw new Error(messageOf(answer.body) || `${config.address} answered ${answer.status}`);
  return { reading: machineReadingSchema.parse(JSON.parse(answer.body)), latencyMs };
}

function messageOf(body: string): string {
  try {
    const { message } = JSON.parse(body) as { message?: unknown };
    return typeof message === 'string' ? message.slice(0, 500) : '';
  } catch {
    return '';
  }
}
