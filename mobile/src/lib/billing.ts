import {
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  isUserCancelledError,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
} from "expo-iap";
import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { API_URL, ApiError, authFetch, errorFrom, parseJson } from "@/shared/http";
import { useSession } from "@/shared/session";
import type { Balance } from "@/shared/types";

/**
 * Coin packs through Google Play Billing (Play's rule for digital goods in an Android app). The packs, coins and prices are the same
 * as on the web; the server (POST /purchases/google) checks every purchase with Google before crediting it, once per purchase token,
 * and only then is the purchase consumed so it can be bought again. A purchase that was paid but never credited (app closed, no
 * connection) is picked up again the next time the shop opens.
 */

export type CoinProduct = { productId: string; catalogId: string; name: string; coins: number; description: string; price: string | null };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/v1${path}`, { ...init, headers: { "content-type": "application/json" } });
  } catch {
    throw new ApiError("NETWORK", "You're offline. Check your connection and try again.", 0);
  }
  const body = parseJson(await res.text());
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

type ServerProducts = { enabled: boolean; accountTag: string; products: Omit<CoinProduct, "price">[] };

async function redeem(purchase: Purchase): Promise<{ status: string; coins: number; balance: Balance } | null> {
  if (!purchase.purchaseToken) return null;
  const r = await api<{ status: string; coins: number; balance: Balance }>("/purchases/google", { method: "POST", body: JSON.stringify({ productId: purchase.productId, purchaseToken: purchase.purchaseToken }) });
  useSession.getState().setBalance(r.balance);
  if (r.status === "credited") await finishTransaction({ purchase, isConsumable: true }).catch(() => undefined);
  return r;
}

export function useCoinStore(onCredited: (coins: number) => void, onError: (message: string) => void) {
  const [products, setProducts] = useState<CoinProduct[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    let alive = true;
    const subs: { remove: () => void }[] = [];
    (async () => {
      try {
        const server = await api<ServerProducts>("/purchases/google/products");
        if (!alive) return;
        setTag(server.accountTag);
        setEnabled(server.enabled);
        setProducts(server.products.map((p) => ({ ...p, price: null })));
        await initConnection();
        subs.push(
          purchaseUpdatedListener((purchase) => {
            void redeem(purchase)
              .then((r) => {
                if (r?.status === "credited") onCredited(r.coins);
                else if (r?.status === "pending") onError("Your payment is pending. The coins arrive as soon as it completes.");
              })
              .catch((e: unknown) => onError(e instanceof Error ? e.message : "We couldn't add those coins yet. They'll be added once confirmed."))
              .finally(() => setBusy(null));
          }),
          purchaseErrorListener((e) => {
            setBusy(null);
            if (!isUserCancelledError(e)) onError("The purchase didn't go through. You weren't charged.");
          }),
        );
        const store = (await fetchProducts({ skus: server.products.map((p) => p.productId), type: "in-app" })) ?? [];
        if (!alive) return;
        setProducts(server.products.map((p) => ({ ...p, price: (store as { id: string; displayPrice: string }[]).find((x) => x.id === p.productId)?.displayPrice ?? null })));
        // Paid earlier but never credited: credit it now.
        const owed = await getAvailablePurchases().catch(() => [] as Purchase[]);
        for (const p of owed) await redeem(p).catch(() => undefined);
      } catch {
        /* no Play Store (sideloaded or emulator) or offline: the packs show, buying explains why it can't */
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
      subs.forEach((x) => x.remove());
      void endConnection().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buy = useCallback(
    async (productId: string) => {
      if (Platform.OS !== "android") return onError("Coins can be bought in the Android app or on afterround1.tech.");
      if (!enabled) return onError("Coin purchases in the app aren't switched on yet. Earn coins by playing in the meantime.");
      const p = products.find((x) => x.productId === productId);
      if (!p?.price) return onError("Buying needs the Play Store version of the app, installed from Google Play.");
      setBusy(productId);
      try {
        await requestPurchase({ type: "in-app", request: { google: { skus: [productId], obfuscatedAccountId: tag } } });
      } catch (e) {
        setBusy(null);
        if (!isUserCancelledError(e as never)) onError("The purchase didn't go through. You weren't charged.");
      }
    },
    [enabled, products, tag, onError],
  );

  return { products, enabled, ready, busy, buy };
}
