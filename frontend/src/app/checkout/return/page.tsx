"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Confetti } from "@/components/Confetti";
import { Shell, TopBar } from "@/components/Shell";
import { api, refreshBalance, type PaymentOrderState, type PaymentOrderView } from "@/lib/api";
import { sound, sfx } from "@/lib/sound";
import { fmtMoney } from "@/lib/format";

const MAX_POLLS = 40;

export default function CheckoutReturnPage() {
  return (
    <Suspense fallback={null}>
      <CheckoutReturn />
    </Suspense>
  );
}

function stateOf(o: PaymentOrderView | null): PaymentOrderState {
  if (!o) return "processing";
  if (o.state) return o.state;
  switch (o.status) {
    case "Fulfilled":
      return "fulfilled";
    case "Failed":
      return "failed";
    case "Expired":
      return "expired";
    case "Cancelled":
      return "cancelled";
    case "NeedsReview":
      return "review";
    case "Refunded":
      return "refunded";
    case "Disputed":
      return "disputed";
    default:
      return "processing";
  }
}

function CheckoutReturn() {
  const params = useSearchParams();
  // Bachs appends ?checkout_id= to the success URL; order_id is kept for older links and the local sandbox.
  const checkoutId = params.get("checkout_id");
  const orderId = params.get("order_id");
  const [order, setOrder] = useState<PaymentOrderView | null>(null);
  const [polls, setPolls] = useState(0);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [celebrated, setCelebrated] = useState<number | null>(null);
  const rang = useRef(false);
  const router = useRouter();

  // The redirect is not proof of payment: poll until the verified webhook has decided the order.
  useEffect(() => {
    if (!checkoutId && !orderId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let next: PaymentOrderView | null = null;
      try {
        next = checkoutId ? await api.orderByCheckout(checkoutId) : await api.order(orderId!, true);
      } catch {
        if (active && polls >= 5) setLookupFailed(true);
      }

      if (!active) return;
      if (next) {
        setOrder(next);
        setLookupFailed(false);
        if (stateOf(next) === "fulfilled") {
          await refreshBalance();
          // Ka-ching once the payment is confirmed (browsers may hold the sound until the first tap: "Collect coins" plays it too).
          if (!rang.current) {
            rang.current = true;
            sound.unlock();
            sfx("checkout");
            setCelebrated(Date.now());
          }
          return;
        }

        if (stateOf(next) !== "processing") return;
      }

      if (polls < MAX_POLLS) timer = setTimeout(() => setPolls((p) => p + 1), Math.min(1500 + polls * 250, 5000));
    };
    tick();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [checkoutId, orderId, polls]);

  const state = stateOf(order);
  const gaveUp = state === "processing" && polls >= MAX_POLLS;
  const missing = !checkoutId && !orderId;

  const icon = { fulfilled: "🎉", failed: "😬", expired: "⌛", cancelled: "🙂", review: "🔎", refunded: "↩️", disputed: "⚠️", processing: "⏳" }[state];
  const title = missing
    ? "Nothing to confirm"
    : {
        fulfilled: "Coins don land!",
        failed: "Payment failed",
        expired: "Checkout expired",
        cancelled: "Payment cancelled",
        review: "We're checking your payment",
        refunded: "Payment refunded",
        disputed: "Payment under dispute",
        processing: "Confirming your payment…",
      }[state];
  const body = missing
    ? "This page is opened by the payment provider after checkout. Head back to the shop to buy coins."
    : lookupFailed && !order
      ? "We couldn't find this payment yet. If you were charged, your coins will arrive as soon as the payment provider confirms it."
      : {
          fulfilled: `${order?.productName ?? "Your purchase"} has been added to your wallet.`,
          failed: order?.failureReason ?? "Your bank did not approve it. Nothing was added.",
          expired: "The checkout timed out before payment. Nothing was charged. You can start a new purchase from the shop.",
          cancelled: "The payment was cancelled. Nothing was charged.",
          review: "The amount we received did not match this order, so our team will review it. You won't lose money: we'll credit the coins or refund you.",
          refunded: "This purchase was refunded.",
          disputed: "This payment is being disputed with your bank. The coins are on hold until it is resolved.",
          processing: gaveUp
            ? "Still waiting for the payment provider. You can leave this page: coins are credited automatically once the payment is confirmed."
            : "We only credit coins after your payment provider confirms it. This usually takes a few seconds.",
        }[state];

  return (
    <Shell>
      <TopBar title="Payment" />
      <section className="card p-5 text-center" aria-live="polite">
        <div className="text-5xl" aria-hidden>
          {missing ? "🛒" : icon}
        </div>
        <h2 className="title-3d mt-2 text-2xl">{title}</h2>
        <p className="text-sm text-muted">{body}</p>
        {order && (
          <p className="mt-2 font-mono text-xs text-muted">
            {fmtMoney(order.amount, order.currency)} · {order.id}
          </p>
        )}
        {state === "fulfilled" ? (
          <button
            className="btn3d yellow mt-4 w-full"
            data-sfx="none"
            onClick={() => {
              sound.unlock();
              sfx("checkout");
              setTimeout(() => router.push("/shop"), 900);
            }}
          >
            🪙 Collect coins
          </button>
        ) : (
          <Link href="/shop" className="btn3d mt-4 w-full">
            Back to shop
          </Link>
        )}
      </section>
      <Confetti fireKey={celebrated} />
    </Shell>
  );
}
