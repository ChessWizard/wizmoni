import { z } from 'zod';
import { stateOf } from '../docker/containers';
import type { VmHost } from '../resources/kinds';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';

const amount = z.number().finite().min(0).nullable().catch(null);

function text(max: number) {
  return z
    .string()
    .catch('')
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max));
}

function listOf<T extends z.ZodType>(item: T, max: number) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((values) =>
      values.slice(0, max).flatMap((value) => {
        const parsed = item.safeParse(value);
        return parsed.success ? [parsed.data as z.output<T>] : [];
      }),
    );
}

const diskSchema = z.object({ name: text(40), total: z.number().finite().positive(), free: z.number().finite().min(0), inodes: amount, inodesFree: amount });

const containerSchema = z.object({
  name: text(200),
  service: text(80),
  image: text(300),
  state: text(30),
  health: text(30),
  restart: text(30),
  restarts: z.number().int().min(0).catch(0),
  exitCode: z.number().int().nullable().catch(null),
  startedAt: z.string().max(60).nullable().catch(null),
  cores: amount,
  memory: amount,
  memoryLimit: amount,
  id: text(80).optional(),
  project: text(80).optional(),
  cpuLimit: amount.optional(),
  memoryCap: amount.optional(),
  ports: listOf(text(40), 20).optional(),
  oom: z.boolean().optional().catch(undefined),
  problem: text(300).optional(),
});

export const machineReadingSchema = z.object({
  at: z.number().finite(),
  name: text(120),
  kernel: text(80),
  arch: text(20),
  cores: z.number().int().min(1).max(4096),
  uptimeSec: amount,
  load: z.tuple([z.number(), z.number(), z.number()]).nullable().catch(null),
  cpu: z.object({ busy: amount, steal: amount }).catch({ busy: null, steal: null }),
  memory: z.object({ total: amount, available: amount, swapTotal: amount, swapFree: amount }).catch({ total: null, available: null, swapTotal: null, swapFree: null }),
  disks: listOf(diskSchema, 20),
  containers: listOf(containerSchema, 200),
});
export type MachineReading = z.output<typeof machineReadingSchema>;

export type ContainerTrouble = 'stopped' | 'restarting' | 'unhealthy';

export interface MachineDisk {
  name: string;
  total: number;
  free: number;
  usedPct: number;
  inodesPct: number | null;
}

export interface MachineContainer {
  name: string;
  service: string;
  image: string;
  state: string;
  health: string;
  restarts: number;
  exitCode: number | null;
  startedAt: number | null;
  cores: number | null;
  memory: number | null;
  memoryLimit: number | null;
  trouble: ContainerTrouble | null;
  restart?: string;
  id?: string;
  project?: string;
  cpuLimit?: number | null;
  memoryCap?: number | null;
  ports?: string[];
  oom?: boolean;
  problem?: string;
}

/** What the cloud of a virtual machine tells that the machine itself would not. */
export interface MachineCloud {
  host: VmHost;
  state: InstanceState;
  detail: string;
  size: string;
  zone: string;
  privateAddress: string;
  publicAddress: string;
}

export interface MachineDerived {
  kind: 'machine';
  at: number;
  name: string;
  kernel: string;
  arch: string;
  cores: number;
  uptimeSec: number | null;
  latencyMs: number;
  load: [number, number, number] | null;
  cpuPct: number | null;
  stealPct: number | null;
  memory: { total: number | null; used: number | null; usedPct: number | null; swapTotal: number | null; swapUsed: number | null };
  disks: MachineDisk[];
  containers: MachineContainer[];
  cloud?: MachineCloud;
}

const ENDED = new Set(['exited', 'dead']);
const KEEPS_RUNNING = new Set(['always', 'unless-stopped']);

export function troubleOf(container: { state: string; health: string; restart: string; exitCode: number | null }): ContainerTrouble | null {
  if (container.state === 'restarting') return 'restarting';
  if (container.state === 'running') return container.health === 'unhealthy' ? 'unhealthy' : null;
  if (!ENDED.has(container.state)) return null;
  return KEEPS_RUNNING.has(container.restart) || (container.exitCode ?? 0) !== 0 ? 'stopped' : null;
}

function share(part: number | null, whole: number | null): number | null {
  return part === null || !whole ? null : Math.max(0, Math.min(100, (part / whole) * 100));
}

export function deriveMachine(reading: MachineReading, latencyMs: number, cloud?: MachineCloud): MachineDerived {
  const { memory } = reading;
  const used = memory.total === null || memory.available === null ? null : Math.max(0, memory.total - memory.available);
  return {
    kind: 'machine',
    at: reading.at,
    name: reading.name,
    kernel: reading.kernel,
    arch: reading.arch,
    cores: reading.cores,
    uptimeSec: reading.uptimeSec,
    latencyMs,
    load: reading.load,
    cpuPct: reading.cpu.busy === null ? null : Math.min(100, reading.cpu.busy * 100),
    stealPct: reading.cpu.steal === null ? null : Math.min(100, reading.cpu.steal * 100),
    memory: {
      total: memory.total,
      used,
      usedPct: share(used, memory.total),
      swapTotal: memory.swapTotal,
      swapUsed: memory.swapTotal === null || memory.swapFree === null ? null : Math.max(0, memory.swapTotal - memory.swapFree),
    },
    disks: reading.disks.map((disk) => ({
      name: disk.name,
      total: disk.total,
      free: disk.free,
      usedPct: Math.max(0, Math.min(100, (1 - disk.free / disk.total) * 100)),
      inodesPct: disk.inodes === null || disk.inodesFree === null ? null : share(Math.max(0, disk.inodes - disk.inodesFree), disk.inodes),
    })),
    containers: reading.containers
      .map(({ startedAt, ...container }) => ({ ...container, startedAt: startedAt ? Date.parse(startedAt) || null : null, trouble: troubleOf(container) }))
      .sort((a, b) => Number(b.trouble !== null) - Number(a.trouble !== null) || a.service.localeCompare(b.service) || a.name.localeCompare(b.name)),
    ...(cloud ? { cloud } : {}),
  };
}

const NOT_RUNNING: ReadonlySet<InstanceState> = new Set(['stopped', 'failed', 'paused']);

/** Whether its cloud says that the machine is switched off or broken. */
export function machineStopped(derived: Pick<MachineDerived, 'cloud'>): boolean {
  return derived.cloud !== undefined && NOT_RUNNING.has(derived.cloud.state);
}

/** An older agent gives the whole server's memory where a container has no limit of its own. */
function capOf(container: MachineContainer, total: number | null): number | null {
  if (container.memoryCap !== undefined) return container.memoryCap;
  return container.memoryLimit !== null && total !== null && container.memoryLimit < total * 0.98 ? container.memoryLimit : null;
}

/** The containers of a machine the way every other platform shows its instances. */
export function machineInstances(derived: MachineDerived): PlatformInstance[] {
  return derived.containers.map((container) => {
    const cpuLimit = container.cpuLimit ?? null;
    const memoryLimit = capOf(container, derived.memory.total);
    const health = container.health === 'none' ? undefined : container.health;
    return {
      ...EMPTY_INSTANCE,
      id: container.id || container.name,
      name: container.name,
      state: stateOf(container.state, health, { exitCode: container.exitCode, restart: container.restart ?? (container.trouble === 'stopped' ? 'always' : ''), oom: container.oom }),
      detail: container.problem ?? '',
      startedAt: container.startedAt,
      restarts: container.restarts,
      exitCode: container.state === 'running' ? null : container.exitCode,
      oom: container.oom === true,
      cores: container.cores,
      cpuLimit,
      cpuShare: shareOf(container.cores, cpuLimit ?? derived.cores),
      memory: container.memory,
      memoryLimit,
      memoryShare: shareOf(container.memory, memoryLimit ?? derived.memory.total),
      image: container.image,
      ports: (container.ports ?? []).join(', '),
    };
  });
}

export function fullestDisk(derived: MachineDerived): MachineDisk | null {
  return derived.disks.reduce<MachineDisk | null>((worst, disk) => (!worst || disk.usedPct > worst.usedPct ? disk : worst), null);
}

export function troubledContainers(derived: MachineDerived): MachineContainer[] {
  return derived.containers.filter((container) => container.trouble !== null);
}

export function withoutContainers(derived: MachineDerived): boolean {
  return derived.containers.length > 0 && derived.containers.every((container) => container.image === 'systemd');
}
