"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Shell, TopBar } from "@/components/Shell";
import { api, refreshBalance } from "@/lib/api";
import type { OrderView } from "@/lib/types";

export default function CheckoutReturnPage() {
  return (
    <Suspense fallback={null}>
      <CheckoutReturn />
    </Suspense>
  );
}

function CheckoutReturn() {
  const params = useSearchParams();
  const orderId = params.get("order_id");
  const [order, setOrder] = useState<OrderView | null>(null);
  const [tries, setTries] = useState(0);

  // The redirect is not proof of payment: poll the order until the verified webhook has fulfilled it.
  useEffect(() => {
    if (!orderId) return;
    let active = true;
    const tick = async () => {
      try {
        const o = await api.order(orderId);
        if (!active) return;
        setOrder(o);
        if (o.status === "Fulfilled") await refreshBalance();
        else if (tries < 20 && !["Failed", "Cancelled", "Expired"].includes(o.status)) setTimeout(() => setTries((t) => t + 1), 1500);
      } catch {
        /* retry */
      }
    };
    tick();
    return () => {
      active = false;
    };
  }, [orderId, tries]);

  const done = order?.status === "Fulfilled";
  return (
    <Shell>
      <TopBar title="Payment" />
      <section className="card p-5 text-center">
        <div className="text-5xl" aria-hidden>
          {done ? "🎉" : order?.status === "Failed" ? "😬" : "⏳"}
        </div>
        <h2 className="display mt-2 text-2xl">{done ? "Coins don land!" : order?.status === "Failed" ? "Payment failed" : "Confirming your payment…"}</h2>
        <p className="text-sm text-muted">
          {done ? `${order?.productName} has been added to your wallet.` : order?.status === "Failed" ? order.failureReason ?? "Your bank did not approve it." : "We only credit coins after your payment provider confirms it. This usually takes a few seconds."}
        </p>
        <Link href="/shop" className="btn btn-primary mt-4 w-full">
          Back to shop
        </Link>
      </section>
    </Shell>
  );
}
