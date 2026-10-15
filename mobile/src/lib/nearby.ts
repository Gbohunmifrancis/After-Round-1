import { PermissionsAndroid, Platform, type Permission } from "react-native";

/**
 * Nearby play without internet: Google Nearby Connections (Bluetooth and Wi-Fi Direct, picked by the phone) through
 * expo-nearby-connections. Loaded only when the nearby screen opens: the module talks to native code as soon as it is imported, which
 * an app build without it (an older install) doesn't have.
 */
export type NearbyModule = typeof import("expo-nearby-connections");

let mod: NearbyModule | null | undefined;

export function nearby(): NearbyModule | null {
  if (mod !== undefined) return mod;
  try {
    // A plain require on purpose: loaded on first use, inside the try (an import would load it with the app).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("expo-nearby-connections") as NearbyModule;
  } catch {
    mod = null;
  }
  return mod;
}

/** Bluetooth, nearby Wi-Fi and location (older Androids find nearby phones through it): what Nearby Connections needs to run. */
function needed(): Permission[] {
  const v = typeof Platform.Version === "number" ? Platform.Version : parseInt(String(Platform.Version), 10);
  const P = PermissionsAndroid.PERMISSIONS;
  const list: Permission[] = [P.ACCESS_FINE_LOCATION];
  if (v >= 31) list.push(P.BLUETOOTH_SCAN, P.BLUETOOTH_ADVERTISE, P.BLUETOOTH_CONNECT);
  if (v >= 33) list.push(P.NEARBY_WIFI_DEVICES);
  return list;
}

export type PermissionResult = "granted" | "denied" | "blocked";

/** Asks for whatever is missing. "blocked": the player said never ask again, so only Settings can turn it on. */
export async function askNearbyPermissions(): Promise<PermissionResult> {
  if (Platform.OS !== "android") return "denied";
  const results = await PermissionsAndroid.requestMultiple(needed());
  const values = Object.values(results);
  if (values.every((r) => r === PermissionsAndroid.RESULTS.GRANTED)) return "granted";
  return values.some((r) => r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? "blocked" : "denied";
}

/** Nearby Connections is part of Google Play services. */
export async function nearbyReady(): Promise<boolean> {
  const m = nearby();
  if (!m) return false;
  try {
    return await m.isPlayServicesAvailable();
  } catch {
    return false;
  }
}
