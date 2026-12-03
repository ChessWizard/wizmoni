/**
 * How many instances a queue needs, from what was measured.
 *
 * Throughput per instance is only a measurement while the queue is backed up: a worker
 * that is idle half the time processes what arrives, not what it could. So a rate taken
 * from an idle queue is a lower bound, and the instance count derived from it an upper
 * bound — and the screen says which one it is showing.
 */
export type RateSource = 'measured' | 'configured' | 'lower-bound' | 'unknown';

export interface CapacityInput {
  arrivalRate: number | null;
  ackRate: number | null;
  backlog: number;
  instances: number | null;
  concurrency: number;
  configuredRate?: number;
  saturated: boolean;
  targetUtilization: number;
  maxInstances?: number | null;
}

export interface CapacityEstimate {
  perInstanceRate: number | null;
  rateSource: RateSource;
  capacity: number | null;
  utilization: number | null;
  requiredInstances: number | null;
  requiredIsUpperBound: boolean;
  exceedsMax: boolean;
  littlesLawInFlight: number | null;
}

export function estimateCapacity(input: CapacityInput): CapacityEstimate {
  const instances = input.instances && input.instances > 0 ? input.instances : null;
  const target = Math.min(Math.max(input.targetUtilization, 0.1), 1);

  let perInstanceRate: number | null = null;
  let rateSource: RateSource = 'unknown';
  if (input.saturated && instances && input.ackRate !== null && input.ackRate > 0) {
    perInstanceRate = input.ackRate / instances;
    rateSource = 'measured';
  } else if (input.configuredRate && input.configuredRate > 0) {
    perInstanceRate = input.configuredRate;
    rateSource = 'configured';
  } else if (instances && input.ackRate !== null && input.ackRate > 0) {
    perInstanceRate = input.ackRate / instances;
    rateSource = 'lower-bound';
  }

  const capacity = perInstanceRate !== null && instances ? perInstanceRate * instances : null;
  const utilization =
    capacity && input.arrivalRate !== null && capacity > 0 ? input.arrivalRate / capacity : null;

  let requiredInstances: number | null = null;
  if (perInstanceRate !== null && perInstanceRate > 0 && input.arrivalRate !== null) {
    requiredInstances = Math.max(1, Math.ceil(input.arrivalRate / (perInstanceRate * target)));
  }

  const inFlightPerInstance = input.concurrency;
  const littlesLawInFlight =
    perInstanceRate !== null && perInstanceRate > 0 && input.arrivalRate !== null
      ? (input.arrivalRate / perInstanceRate) * inFlightPerInstance
      : null;

  return {
    perInstanceRate,
    rateSource,
    capacity,
    utilization,
    requiredInstances,
    requiredIsUpperBound: rateSource === 'lower-bound',
    exceedsMax:
      requiredInstances !== null &&
      input.maxInstances !== null &&
      input.maxInstances !== undefined &&
      requiredInstances > input.maxInstances,
    littlesLawInFlight,
  };
}
