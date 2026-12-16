export interface RegressionEvent {
  projectId: string;
  deployId: string;
  resourceId: string;
  checkId: string;
}

type Listener = (event: RegressionEvent) => Promise<void> | void;

const listeners: Listener[] = [];

export function onRegression(listener: Listener): void {
  if (!listeners.includes(listener)) listeners.push(listener);
}

export async function emitRegression(event: RegressionEvent): Promise<void> {
  for (const listener of listeners) {
    try {
      await listener(event);
    } catch {
      continue;
    }
  }
}
