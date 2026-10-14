"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { ORDER_STATUSES, admin, type AdminOrderView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { EmptyState, ErrorNote, PageHeader, Spinner, Toggle, Unavailable, copyText, fmtTime, timeAgo, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
/** State colours always ship with a text label. */
const STATE_COLOR: Record<string, string> = {
  fulfilled: palette.greenGlow,
  processing: palette.sky,
  review: palette.yellow,
  refunded: "#b8c0dc",
  disputed: palette.coral,
  failed: palette.coral,
  expired: palette.muted,
  cancelled: palette.muted,
};

function StateChip({ o }: { o: AdminOrderView }) {
  const c = STATE_COLOR[o.state] ?? palette.muted;
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider" style={{ color: c, background: `${c}1f`, boxShadow: `inset 0 0 0 1.5px ${c}88` }} title={`Status: ${o.status}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {o.state === "review" ? "Needs review" : o.state}
    </span>
  );
}

const money = (o: AdminOrderView) => `${o.currency === "NGN" ? "₦" : `${o.currency} `}${Number(o.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
const refundable = (o: AdminOrderView) => (o.status === "Fulfilled" || o.status === "NeedsReview") && !["requested", "processing", "paid"].includes(o.refundStatus ?? "");

export default function OrdersPage() {
  const { toast, confirm } = useAdmin();
  const [status, setStatus] = useState("");
  const [flagged, setFlagged] = useState(false);
  const orders = useAdminData(() => admin.orders(status || undefined, flagged || undefined, 200), `${status}|${flagged}`);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const replace = (o: AdminOrderView) => orders.setData((prev = []) => prev.map((x) => (x.id === o.id ? o : x)));

  async function reconcile(o: AdminOrderView) {
    setBusy(o.id);
    try {
      const next = await admin.reconcile(o.id);
      replace(next);
      toast(`Re-read from Bachs: ${next.state}${next.checkoutStatus ? ` (checkout ${next.checkoutStatus})` : ""}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Reconcile failed.", false);
    } finally {
      setBusy(null);
    }
  }

  async function refund(o: AdminOrderView) {
    const reason = await confirm({
      title: `Refund ${money(o)}?`,
      body: (
        <>
          Asks Bachs to return the money for order <code className="text-[11px]">{o.id}</code>. The {o.coinsGranted.toLocaleString("en-NG")} coins it granted are reversed when the refund webhook arrives. This can&apos;t be undone.
        </>
      ),
      confirmLabel: "Request refund",
      reason: { label: "Reason", placeholder: "e.g. player charged twice" },
    });
    if (reason === null) return;
    setBusy(o.id);
    try {
      const next = await admin.refund(o.id, reason);
      replace(next);
      toast(`Refund requested (${next.refundStatus ?? "requested"}).`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Refund failed.", false);
    } finally {
      setBusy(null);
    }
  }

  const list = orders.data ?? [];
  const current = open ? list.find((o) => o.id === open) : undefined;

  return (
    <div>
      <PageHeader eyebrow="Orders" title="Coin pack payments" sub="Bachs checkouts. Coins are only granted on a verified webhook; reconcile re-reads the checkout but never fulfils." right={<button className="btn3d dark sm" onClick={orders.reload}><Icon name="refresh" size={16} /> Refresh</button>} />

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <select className="field !h-11 sm:!w-56" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === "NeedsReview" ? "Needs review" : s === "CheckoutOpen" ? "Checkout open" : s}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 rounded-2xl bg-ink-deep/60 px-3 py-2 text-sm font-black">
          <Toggle size="sm" on={flagged} onChange={setFlagged} label="Flagged only" /> Flagged only
        </label>
        {orders.data && <span className="text-xs font-bold text-muted sm:ml-auto">{list.length} shown</span>}
      </div>

      {orders.error !== undefined && !orders.data ? (
        <Unavailable error={orders.error} what="Orders" onRetry={orders.reload} />
      ) : !orders.data ? (
        <Spinner />
      ) : list.length === 0 ? (
        <EmptyState icon="bag" title="No orders here">
          {status || flagged ? "Nothing matches these filters." : "When players buy coin packs, their orders show up here."}
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {list.map((o) => (
            <li key={o.id} className={`panel flat p-3 ${o.flagged ? "shadow-[0_0_0_2px_var(--color-yellow),0_10px_24px_rgba(0,0,0,.45)]" : ""}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="title-3d digits text-xl text-yellow">{money(o)}</span>
                <StateChip o={o} />
                {o.flagged && (
                  <span className="chip !bg-yellow/15 !py-0.5 text-[10px] text-yellow" title={o.reviewReason ?? ""}>
                    <Icon name="shield" size={11} /> Flagged
                  </span>
                )}
                {o.refundStatus && <span className="chip !py-0.5 text-[10px]">Refund {o.refundStatus}</span>}
                {o.disputeStatus && <span className="chip !bg-coral/15 !py-0.5 text-[10px] text-coral">Dispute {o.disputeStatus}</span>}
                <span className="ml-auto text-[11px] font-bold text-muted">{timeAgo(o.createdAt)}</span>
              </div>
              <div className="mt-1.5 grid gap-x-4 gap-y-0.5 text-[11px] font-bold text-muted sm:grid-cols-3">
                <span className="truncate">
                  {o.productId} · <span className="text-soft">{o.coinsGranted.toLocaleString("en-NG")}</span> coins granted
                </span>
                <span className="truncate font-mono" title={o.playerId}>
                  player {o.playerId}
                </span>
                <span className="truncate font-mono" title={o.id}>
                  {o.id}
                </span>
              </div>
              {(o.reviewReason || o.failureReason) && <p className="mt-1.5 rounded-lg bg-ink-deep/60 px-2 py-1 text-[11px] font-bold text-cream/80">{o.reviewReason ?? o.failureReason}</p>}
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button className="btn3d dark sm !min-h-9" onClick={() => setOpen(o.id)}>
                  <Icon name="eye" size={14} /> Details
                </button>
                <button className="btn3d blue sm !min-h-9" onClick={() => reconcile(o)} disabled={busy === o.id || !o.checkoutId}>
                  <Icon name="refresh" size={14} /> Reconcile
                </button>
                <button className="btn3d coral sm !min-h-9" onClick={() => refund(o)} disabled={busy === o.id || !refundable(o)} title={refundable(o) ? "Refund through Bachs" : "Only fulfilled or under-review orders without a refund can be refunded"}>
                  Refund
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!current} onClose={() => setOpen(null)} title={current && <h2 className="title-3d text-2xl">{money(current)}</h2>}>
        {current && <OrderDetail o={current} />}
      </Modal>
    </div>
  );
}

function OrderDetail({ o }: { o: AdminOrderView }) {
  const { toast } = useAdmin();
  const detail = useAdminData(() => admin.order(o.id), `order-${o.id}-${o.updatedAt}`);
  const rows: [string, string | number | boolean | null | undefined][] = [
    ["Order", o.id],
    ["Status", `${o.status} (${o.state})`],
    ["Player", o.playerId],
    ["Product", o.productId],
    ["Checkout", o.checkoutId ? `${o.checkoutId} · ${o.checkoutStatus ?? "?"}` : null],
    ["Payment", o.paymentStatus],
    ["Provider", o.providerStatus],
    ["Charge", o.chargeId],
    ["Received", o.amountReceived],
    ["Coins granted", o.coinsGranted],
    ["Coins reversed", o.coinsReversed || null],
    ["Coins debt", o.coinsDebt || null],
    ["Coins frozen", o.coinsFrozen ? o.coinsFrozenAmount : null],
    ["Refund", o.refundId ? `${o.refundId} · ${o.refundStatus ?? ""}` : o.refundStatus],
    ["Refund reason", o.refundReason],
    ["Dispute", o.disputeId ? `${o.disputeId} · ${o.disputeStatus ?? ""}` : null],
    ["Created", fmtTime(o.createdAt)],
    ["Fulfilled", o.fulfilledAt ? fmtTime(o.fulfilledAt) : null],
    ["Expires", o.expiresAt ? fmtTime(o.expiresAt) : null],
    ["Reconciled", o.lastReconciledAt ? fmtTime(o.lastReconciledAt) : null],
  ];
  return (
    <div>
      <dl className="space-y-1 rounded-xl bg-ink-deep/60 p-3 text-xs">
        {rows
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="shrink-0 font-black text-muted">{k}</dt>
              <dd className="min-w-0 truncate text-right font-mono text-[11px]" title={String(v)}>
                {String(v)}
              </dd>
            </div>
          ))}
      </dl>
      <button className="btn btn-ghost mt-2 !min-h-9 w-full text-xs" onClick={async () => toast((await copyText(o.id)) ? "Order id copied." : "Couldn't copy.")}>
        Copy order id
      </button>
      <h3 className="heading mb-1.5 mt-4 text-lg">Webhooks</h3>
      {detail.error !== undefined ? (
        <ErrorNote error={detail.error} />
      ) : !detail.data ? (
        <Spinner />
      ) : detail.data.webhooks.length === 0 ? (
        <p className="text-xs font-bold text-muted">No webhooks received for this order yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {detail.data.webhooks.map((w) => (
            <li key={w.eventId} className="rounded-xl bg-ink-deep/60 px-3 py-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="font-black">{w.type}</span>
                <span className="shrink-0 text-muted">{fmtTime(w.processedAt)}</span>
              </div>
              <div className="font-bold text-muted">
                {w.outcome}
                {w.deliveries > 1 ? ` · delivered ${w.deliveries}×` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
