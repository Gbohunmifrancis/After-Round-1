// Tiny synchronous event bus shared by every module. Event names are listed in SPEC.md §5.
const handlers = new Map();
export const bus = {
  on(type, fn) {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(fn);
    return () => handlers.get(type)?.delete(fn);
  },
  emit(type, payload) {
    if (bus.debug) console.debug("[bus]", type, payload);
    for (const fn of [...(handlers.get(type) || [])]) {
      try {
        fn(payload);
      } catch (e) {
        console.error(`[bus] handler for ${type} threw`, e);
      }
    }
    for (const fn of [...(handlers.get("*") || [])]) fn({ type, payload });
  },
  debug: false,
};
