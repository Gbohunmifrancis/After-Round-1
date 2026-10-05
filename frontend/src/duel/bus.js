// A small synchronous event bus, one per duel screen (SPEC.md §5 lists the events).
export function createBus() {
  const handlers = new Map();
  const bus = {
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      return () => handlers.get(type)?.delete(fn);
    },
    emit(type, payload) {
      for (const fn of [...(handlers.get(type) || [])]) {
        try {
          fn(payload);
        } catch (e) {
          console.error(`[duel] handler for ${type} threw`, e);
        }
      }
    },
    clear() {
      handlers.clear();
    },
  };
  return bus;
}
