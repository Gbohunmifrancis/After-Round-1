"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { fmtMoney } from "@/lib/format";

/** Local stand-in for the Bachs hosted checkout page. Only reachable when the API runs with the fake Bachs client. */
export default function SandboxCheckoutPage() {
  return (
    <Suspense fallback={null}>
      <SandboxCheckout />
    </Suspense>
  );
}

function SandboxCheckout() {
  const params = useSearchParams();
  const router = useRouter();
  const orderId = params.get("reference") ?? "";
  const checkoutId = params.get("checkout_id");
  const amount = params.get("amount");
  const currency = params.get("currency");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function finish(type: string) {
    setBusy(true);
    try {
      await api.simulateWebhook(orderId, type);
      // Mirror Bachs: the success URL gets ?checkout_id= appended; the cancel URL carries our order id.
      const success = checkoutId ? `/checkout/return?checkout_id=${encodeURIComponent(checkoutId)}` : `/checkout/return?order_id=${encodeURIComponent(orderId)}`;
      router.replace(type === "collection.succeeded" ? success : `/checkout/cancel?order_id=${encodeURIComponent(orderId)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Simulation failed.");
      setBusy(false);
    }
  }

  return (
    <Shell nav={false}>
      <TopBar title="Sandbox checkout" />
      <section className="card p-5">
        <span className="chip !bg-yellow !text-ink">Development only</span>
        <h2 className="title-3d mt-2 text-xl">Bachs hosted checkout (simulated)</h2>
        <p className="mt-1 text-sm text-muted">
          In production you would be on checkout.bachs.io. Here, pressing a button signs and delivers the matching webhook to the API, which is the only thing that fulfils the order.
        </p>
        <div className="mt-3 rounded-xl bg-ink-soft p-3 text-sm">
          <div className="flex justify-between">
            <span>Reference</span>
            <b className="font-mono text-xs">{orderId}</b>
          </div>
          <div className="flex justify-between">
            <span>Amount</span>
            <b>
              {fmtMoney(amount, currency)}
            </b>
          </div>
        </div>
        {error && <p className="mt-2 text-sm text-coral">{error}</p>}
        <button className="btn3d mt-4 w-full" disabled={busy} onClick={() => finish("collection.succeeded")}>
          Simulate successful payment
        </button>
        <button className="btn btn-ghost mt-2 w-full" disabled={busy} onClick={() => finish("collection.failed")}>
          Simulate failed payment
        </button>
      </section>
    </Shell>
  );
}
