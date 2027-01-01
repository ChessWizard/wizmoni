'use client';

import { useState, useSyncExternalStore } from 'react';
import type { StageView } from './session';
import { LabSession } from './session';

export function useLabSession(): { session: LabSession; view: StageView } {
  const [session] = useState(() => new LabSession());
  return { session, view: useSyncExternalStore(session.subscribe, session.read, session.read) };
}
