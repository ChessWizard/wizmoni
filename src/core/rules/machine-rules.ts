import { CONFIRM_INTERMITTENT, CONFIRM_STATE } from '../insights/confirm';
import type { MachineDerived } from '../machines/derive';
import { machineStopped } from '../machines/derive';
import { downRule, unreadableRule } from './failure';
import type { RuleDefinition } from './types';
import { lastValues } from './types';

const GB = 1024 ** 3;
const DISKS = ['app', 'docker', 'system'];

function machine(derived: unknown): MachineDerived | null {
  return derived && (derived as { kind?: string }).kind === 'machine' ? (derived as MachineDerived) : null;
}

function hasOwnFinding(container: { name: string; service: string }, watched?: ReadonlySet<string>): boolean {
  return watched?.has(container.service || container.name) ?? false;
}

function round(value: number, digits = 0): number {
  return Number(value.toFixed(digits));
}

export const machineDown = downRule('machine', 3);
export const machineUnreadable = unreadableRule('machine', 2);

export const machineDisk: RuleDefinition<{ warnPct: number; critPct: number }> = {
  key: 'machine.disk.full',
  appliesTo: 'machine',
  category: 'capacity',
  defaults: { warnPct: 85, critPct: 95 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = machine(derived);
    if (!current) return [];
    return current.disks.flatMap((disk) => {
      const pct = Math.max(disk.usedPct, disk.inodesPct ?? 0);
      if (pct < params.warnPct) return [];
      return [
        {
          subject: disk.name,
          severity: pct >= params.critPct ? ('CRIT' as const) : ('WARN' as const),
          params: { disk: DISKS.includes(disk.name) ? `msg:rule.machine.disk.full.disk.${disk.name}` : disk.name, pct: round(pct), freeGb: round(disk.free / GB, 1), totalGb: round(disk.total / GB), what: `msg:rule.machine.disk.full.what.${pct > disk.usedPct ? 'inodes' : 'space'}` },
          evidence: { ...disk },
        },
      ];
    });
  },
};

export const machineMemory: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'machine.memory.high',
  appliesTo: 'machine',
  category: 'capacity',
  defaults: { warnPct: 90, critPct: 96, windowFrames: 5 },
  fixes: 3,
  confirm: CONFIRM_INTERMITTENT,
  evaluate({ derived, history, params }) {
    const current = machine(derived);
    const recent = lastValues(history, 'machine.mem_pct', params.windowFrames);
    if (!current || current.memory.usedPct === null || recent.length < params.windowFrames) return [];
    const lowest = Math.min(...recent);
    if (lowest < params.warnPct) return [];
    const largest = [...current.containers].sort((a, b) => (b.memory ?? 0) - (a.memory ?? 0))[0];
    return [
      {
        subject: 'memory',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: round(current.memory.usedPct), totalGb: round((current.memory.total ?? 0) / GB, 1), ...(largest?.memory ? { container: 'msg:rule.machine.memory.high.container', largest: largest.service || largest.name, largestGb: round(largest.memory / GB, 1) } : { container: '' }) },
        evidence: { memory: current.memory, recent },
      },
    ];
  },
};

export const machineCpu: RuleDefinition<{ pct: number; windowFrames: number }> = {
  key: 'machine.cpu.high',
  appliesTo: 'machine',
  category: 'capacity',
  defaults: { pct: 90, windowFrames: 10 },
  fixes: 3,
  confirm: CONFIRM_INTERMITTENT,
  evaluate({ derived, history, params }) {
    const current = machine(derived);
    const recent = lastValues(history, 'machine.cpu_pct', params.windowFrames);
    if (!current || current.cpuPct === null || recent.length < params.windowFrames || Math.min(...recent) < params.pct) return [];
    const busiest = [...current.containers].sort((a, b) => (b.cores ?? 0) - (a.cores ?? 0))[0];
    return [
      {
        subject: 'cpu',
        severity: 'WARN',
        params: { pct: round(current.cpuPct), frames: params.windowFrames, cores: current.cores, what: `msg:rule.machine.cpu.high.what.${current.cores ? 'cores' : 'processor'}`, ...(busiest?.cores ? { container: 'msg:rule.machine.cpu.high.container', busiest: busiest.service || busiest.name, busiestCores: round(busiest.cores, 1) } : { container: '' }) },
        evidence: { recent, load: current.load, stealPct: current.stealPct },
      },
    ];
  },
};

export const machineContainer: RuleDefinition<{ _: boolean }> = {
  key: 'machine.container.down',
  appliesTo: 'machine',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, watched }) {
    const current = machine(derived);
    if (!current) return [];
    return current.containers.flatMap((container) =>
      container.trouble === 'unhealthy' || (container.trouble && !hasOwnFinding(container, watched))
        ? [
            {
              subject: container.name,
              severity: container.trouble === 'unhealthy' ? ('WARN' as const) : ('CRIT' as const),
              params: { container: container.name, state: `msg:rule.machine.container.down.state.${container.trouble}`, code: container.exitCode ?? '—' },
              evidence: { ...container },
            },
          ]
        : [],
    );
  },
};

export const machineRestarts: RuleDefinition<{ restarts: number; windowFrames: number }> = {
  key: 'machine.container.restarting',
  appliesTo: 'machine',
  category: 'availability',
  defaults: { restarts: 3, windowFrames: 30 },
  fixes: 3,
  evaluate({ derived, history, params, watched }) {
    const current = machine(derived);
    if (!current) return [];
    return current.containers.flatMap((container) => {
      if (hasOwnFinding(container, watched)) return [];
      const recent = lastValues(history, `container.${container.name}.restarts`, params.windowFrames);
      const grown = recent.length > 1 ? container.restarts - Math.min(...recent) : 0;
      if (grown < params.restarts) return [];
      return [{ subject: container.name, severity: 'WARN' as const, params: { container: container.name, count: grown, frames: recent.length }, evidence: { restarts: container.restarts, recent } }];
    });
  },
};

/** The cloud says that the machine is switched off, or that its own checks of it fail. */
export const machineState: RuleDefinition<{ _: boolean }> = {
  key: 'machine.cloud.state',
  appliesTo: 'machine',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = machine(derived);
    if (!current?.cloud) return [];
    const stopped = machineStopped(current);
    if (!stopped && current.cloud.state !== 'unhealthy') return [];
    return [{ subject: 'machine', severity: 'CRIT', params: { state: `msg:instance.state.${current.cloud.state}`, detail: current.cloud.detail || '—' }, evidence: { cloud: current.cloud } }];
  },
};

export const MACHINE_RULES: RuleDefinition[] = [machineDown, machineUnreadable, machineState, machineDisk, machineMemory, machineCpu, machineContainer, machineRestarts] as RuleDefinition[];
