function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power;
}

export function niceScale(low: number, high: number, count: number): { min: number; max: number; ticks: number[] } {
  const from = Number.isFinite(low) ? Math.min(low, high) : 0;
  const to = Number.isFinite(high) && high > from ? high : from + 1;
  const step = niceStep((to - from) / Math.max(1, Math.round(count)));
  const first = Math.floor(from / step + 1e-9);
  const last = Math.ceil(to / step - 1e-9);
  const ticks: number[] = [];
  for (let index = first; index <= last; index += 1) ticks.push(Number((index * step).toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}
