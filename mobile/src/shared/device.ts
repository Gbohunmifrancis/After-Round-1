import * as Device from "expo-device";
import Storage from "expo-sqlite/kv-store";

/**
 * Device identity for the duplicate-account limits (the same headers as the web): a random id made once per install, and a light
 * fingerprint (model, OS version, screen), hashed here so only the hash leaves the phone.
 */
const KEY = "ar1-device-id";

export function deviceId(): string {
  let id = Storage.getItemSync(KEY);
  if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    id = `a_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 40);
    Storage.setItemSync(KEY, id);
  }
  return id;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

export async function deviceHeaders(): Promise<Record<string, string>> {
  const fp = [Device.manufacturer, Device.modelName, Device.osVersion, Device.totalMemory].join("|");
  return { "x-device-id": deviceId(), "x-device-fp": `m_${hash(fp)}` };
}
