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

export interface DeployEvent {
  projectId: string;
  deployId: string;
  resourceId: string | null;
}

type DeployListener = (event: DeployEvent) => Promise<void> | void;

const deployListeners: DeployListener[] = [];

export function onDeploy(listener: DeployListener): void {
  if (!deployListeners.includes(listener)) deployListeners.push(listener);
}

export async function emitDeploy(event: DeployEvent): Promise<void> {
  for (const listener of deployListeners) {
    try {
      await listener(event);
    } catch {
      continue;
    }
  }
}
