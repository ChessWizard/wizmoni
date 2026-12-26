const store = globalThis as unknown as { wizmoniReplies?: Map<string, AbortController> };
const replies = (store.wizmoniReplies ??= new Map());

export function startReply(sessionId: string): AbortController {
  const controller = new AbortController();
  replies.set(sessionId, controller);
  return controller;
}

export function endReply(sessionId: string, controller: AbortController): void {
  if (replies.get(sessionId) === controller) replies.delete(sessionId);
}

export function isReplying(sessionId: string): boolean {
  return replies.has(sessionId);
}

export function stopReply(sessionId: string): boolean {
  const controller = replies.get(sessionId);
  controller?.abort();
  return Boolean(controller);
}
