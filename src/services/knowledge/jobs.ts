import { embedStale } from './store';

let running = false;

export async function knowledgeTick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let round = 0; round < 8; round += 1) {
      const { embedded } = await embedStale(64);
      if (embedded < 64) break;
    }
  } finally {
    running = false;
  }
}
