import type { HistoryFrame } from './types';

/** A straight line fitted to a metric's recent readings: how fast it moves and how well a line explains it. */
export interface Trend {
  /** Change per second. */
  slope: number;
  /** The share of the variation the line explains, from 0 to 1. */
  fit: number;
  points: number;
  spanSec: number;
  latest: number;
  latestAt: number;
}

/** The parameters every forecast rule shares. */
export interface ForecastParams {
  [key: string]: number;
  warnHours: number;
  critHours: number;
  windowFrames: number;
  minSpanMin: number;
  minFit: number;
}

export const FORECAST_DEFAULTS: ForecastParams = { warnHours: 24, critHours: 6, windowFrames: 120, minSpanMin: 30, minFit: 0.6 };

/** The fewest readings a forecast is made from, whatever the window. */
export const FORECAST_MIN_POINTS = 6;

/** The last `count` readings of a key with their times, oldest first. */
export function readingsOf(history: HistoryFrame[], key: string, count: number): { at: number; value: number }[] {
  const readings: { at: number; value: number }[] = [];
  for (let index = history.length - 1; index >= 0 && readings.length < count; index -= 1) {
    const value = history[index].values[key];
    if (typeof value === 'number' && Number.isFinite(value)) readings.unshift({ at: history[index].at, value });
  }
  return readings;
}

/** A least-squares line through the readings; null with fewer than three or when they share one moment. */
export function trendOf(readings: { at: number; value: number }[]): Trend | null {
  if (readings.length < 3) return null;
  const start = readings[0].at;
  const xs = readings.map((reading) => (reading.at - start) / 1000);
  const meanX = xs.reduce((total, value) => total + value, 0) / xs.length;
  const meanY = readings.reduce((total, reading) => total + reading.value, 0) / readings.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  readings.forEach((reading, index) => {
    const dx = xs[index] - meanX;
    const dy = reading.value - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  });
  if (sxx === 0) return null;
  const last = readings[readings.length - 1];
  return { slope: sxy / sxx, fit: syy === 0 ? 0 : (sxy * sxy) / (sxx * syy), points: readings.length, spanSec: xs[xs.length - 1], latest: last.value, latestAt: last.at };
}

/** Hours until the line reaches `target` from the latest reading, or null when it is not heading there. */
export function hoursToReach(trend: Trend, target: number): number | null {
  if (trend.slope === 0) return null;
  const seconds = (target - trend.latest) / trend.slope;
  return seconds > 0 && Number.isFinite(seconds) ? seconds / 3600 : null;
}

/**
 * A forecast a rule may raise: enough readings over a long enough window, a line that explains
 * them well, and the target reached within `warnHours`. Anything less stays silent: a short
 * burst or a noisy metric is no basis for a date.
 */
export function forecastTo(history: HistoryFrame[], key: string, target: number, params: ForecastParams): { hours: number; trend: Trend } | null {
  const trend = trendOf(readingsOf(history, key, Math.max(FORECAST_MIN_POINTS, Math.round(params.windowFrames))));
  if (!trend || trend.points < FORECAST_MIN_POINTS || trend.spanSec < params.minSpanMin * 60 || trend.fit < params.minFit) return null;
  const hours = hoursToReach(trend, target);
  return hours === null || hours > params.warnHours ? null : { hours, trend };
}

/** The evidence a forecast finding keeps, in plain units. */
export function trendEvidence(trend: Trend): Record<string, number> {
  return {
    slopePerHour: trend.slope * 3600,
    fit: Math.round(trend.fit * 100) / 100,
    points: trend.points,
    windowMin: Math.round(trend.spanSec / 60),
    latest: trend.latest,
    latestAt: trend.latestAt,
  };
}
