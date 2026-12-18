/** Starts the collectors, flows, backup schedules and retention once per server process. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if ((process.env.WIZMONI_JOBS ?? 'on').toLowerCase() === 'off') return;
  const { startScheduler } = await import('./services/scheduler/runtime');
  startScheduler();
  const { startSlackBots } = await import('./features/slack/runtime');
  startSlackBots();
}
