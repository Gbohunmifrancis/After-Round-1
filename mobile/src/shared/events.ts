/** App-wide events that the web dispatches on window (verify-email sheet, banned screen, suspended notice, menus). */
type Handler = (payload?: unknown) => void;
const handlers = new Map<string, Set<Handler>>();

export function emit(event: string, payload?: unknown) {
  handlers.get(event)?.forEach((h) => {
    try {
      h(payload);
    } catch {
      /* a listener must never break the caller */
    }
  });
}

export function on(event: string, handler: Handler): () => void {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(handler);
  return () => {
    handlers.get(event)?.delete(handler);
  };
}
