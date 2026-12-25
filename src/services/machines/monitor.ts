import type { MachineReading } from '@/core/machines/derive';
import { machineReadingSchema } from '@/core/machines/derive';
import type { MachineConfig } from '@/core/resources/kinds';
import { httpCall } from '@/services/net/http';

const TIMEOUT_MS = 20_000;

export async function readMachine(config: MachineConfig): Promise<{ reading: MachineReading; latencyMs: number }> {
  const started = performance.now();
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
