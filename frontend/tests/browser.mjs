// A small stand-in for the browser, for modules that look at window, document and storage when they are used.

class Storage {
  #items = new Map();
  getItem = (k) => (this.#items.has(k) ? this.#items.get(k) : null);
  setItem = (k, v) => void this.#items.set(k, String(v));
  removeItem = (k) => void this.#items.delete(k);
  get length() {
    return this.#items.size;
  }
}

/**
 * Makes this process look like a page. `framedBy`: the origins around the frame, nearest first (null: not framed). `lists`: whether the
 * browser names them (Chrome and Safari do, Firefox does not; Vatar's frame sends no referrer). `after`: the page of the same tab this
 * one replaces (a reload keeps the storage). Returns the page, with what was written and requested.
 */
export function openPage({ framedBy = null, lists = true, storage = true, path = "/", after = null } = {}) {
  const listeners = new Map();
  const on = (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  const page = { cookies: [], requests: [], answers: {}, localStorage: after?.localStorage ?? new Storage(), sessionStorage: after?.sessionStorage ?? new Storage() };
  const root = { dataset: {} };
  const document = {
    referrer: "",
    visibilityState: "visible",
    documentElement: root,
    addEventListener: on,
    removeEventListener() {},
    get cookie() {
      return page.cookies.join("; ");
    },
    set cookie(c) {
      page.cookies.push(c.split(";")[0]);
    },
  };
  const location = { protocol: "https:", pathname: path, origin: "https://afterround1.tech", ...(framedBy && lists ? { ancestorOrigins: framedBy } : {}) };
  const window = { document, location, addEventListener: on, removeEventListener() {}, dispatchEvent() {} };
  window.self = window;
  // A page of another site around us: looking into it throws.
  const stranger = new Proxy(
    {},
    {
      get() {
        throw new Error("Blocked a frame from accessing a cross-origin frame.");
      },
    },
  );
  window.top = window.parent = framedBy ? stranger : window;
  const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  put("window", window);
  put("document", document);
  put("location", location);
  put("screen", { width: 375, height: 812, colorDepth: 24 });
  put("fetch", async (url, init = {}) => {
    const { pathname } = new URL(url);
    const headers = Object.fromEntries(new Headers(init.headers));
    page.requests.push({ path: pathname, headers, body: init.body ? JSON.parse(init.body) : null });
    const answer = Object.entries(page.answers).find(([end]) => pathname.endsWith(end))?.[1];
    return answer ? Response.json(answer) : Response.json({ code: "NOT_FOUND" }, { status: 404 });
  });
  for (const s of ["localStorage", "sessionStorage"]) {
    const get = () => {
      if (!storage) throw Object.assign(new Error("Storage is blocked in this frame"), { name: "SecurityError" });
      return page[s];
    };
    for (const where of [globalThis, window]) Object.defineProperty(where, s, { configurable: true, get });
  }
  return Object.assign(page, { window, location, root });
}

let copy = 0;
/** A page's own copy of some of the app's modules (they remember things for as long as a page is open). */
export async function load(...names) {
  const page = `?page=${++copy}`;
  return Object.assign({}, ...(await Promise.all(names.map((n) => import(new URL(`../src/${n}${page}`, import.meta.url).href)))));
}
