// Runs before the app (Next.js client instrumentation). Small polyfills so older phones (iOS Safari 15.0–15.3, older Android
// WebViews) can run the app: the build targets them (package.json "browserslist"), but built-ins can't be compiled away.

if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value: function at<T>(this: T[], n: number) {
      const i = Math.trunc(n) || 0;
      const k = i < 0 ? this.length + i : i;
      return k < 0 || k >= this.length ? undefined : this[k];
    },
  });
}

if (!String.prototype.at) {
  Object.defineProperty(String.prototype, "at", {
    configurable: true,
    writable: true,
    value: function at(this: string, n: number) {
      const i = Math.trunc(n) || 0;
      const k = i < 0 ? this.length + i : i;
      return k < 0 || k >= this.length ? undefined : this.charAt(k);
    },
  });
}

if (!Object.hasOwn) {
  Object.defineProperty(Object, "hasOwn", {
    configurable: true,
    writable: true,
    value: (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key),
  });
}

if (typeof globalThis.structuredClone !== "function") {
  (globalThis as { structuredClone?: unknown }).structuredClone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
}
