"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { admin, assetSrc, type AdminBalance, type AdminPlayersView, type PresenceView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { BotBadge, Coins, EmptyState, PageHeader, SearchField, Segmented, Spinner, Unavailable, timeAgo, useAdminData, useDebounced } from "../_components/ui";

type Row = AdminPlayersView["players"][number];
const PAGE = 50;

/** Bots carry their character art as avatar; people carry an avatar id. */
function Face({ p, size = 44 }: { p: PresenceView; size?: number }) {
  if (p.avatarId?.startsWith("/")) {
    return (
      <span className="relative inline-flex shrink-0 overflow-hidden rounded-full bg-ink-soft" style={{ width: size, height: size, boxShadow: "0 0 0 2px rgba(246,199,68,.6), 0 4px 10px rgba(0,0,0,.45)" }}>
        <img src={assetSrc(p.avatarId)} alt={p.displayName} className="h-full w-full object-cover" />
      </span>
    );
  }
  return <Avatar id={p.avatarId} name={p.displayName} size={size} bot={p.isBot} />;
}

function StatusDot({ status }: { status: string }) {
  const on = status !== "Offline";
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-muted">
      <span className={`h-2 w-2 rounded-full ${on ? (status === "InMatch" ? "bg-yellow shadow-[0_0_6px_#f6c744]" : "bg-green-glow shadow-[0_0_6px_#2ed38f]") : "bg-muted/60"}`} />
      {status === "InMatch" ? "In a match" : status}
    </span>
  );
}

export default function PlayersPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "online">("all");
  const [page, setPage] = useState(0);
  const dq = useDebounced(q.trim(), 300);
  const key = `${dq}|${status}|${page}`;
  const data = useAdminData(() => admin.players(dq || undefined, status === "all" ? undefined : status, page * PAGE, PAGE), key);
  const [viewing, setViewing] = useState<Row | null>(null);
  const [adjusting, setAdjusting] = useState<Row | null>(null);

  const updateBalance = (playerId: string, b: Partial<AdminBalance>) =>
    data.setData((prev) => (prev ? { ...prev, players: prev.players.map((r) => (r.player.playerId === playerId ? { ...r, balance: { ...r.balance, ...b } } : r)) } : prev!));

  return (
    <div>
      <PageHeader eyebrow="Players" title="The yard" sub="Everyone who has played, bots included. Look someone up, or grant and deduct Game Coins with a reason (it lands in their ledger and the audit log)." />

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <SearchField
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(0);
          }}
          placeholder="Search name or @username"
        />
        <div className="sm:w-56">
          <Segmented<"all" | "online">
            label="Status"
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(0);
            }}
            options={[
              { value: "all", label: "Everyone" },
              { value: "online", label: "Online" },
            ]}
          />
        </div>
      </div>

      {data.data && (
        <p className="mb-2 text-xs font-bold text-muted">
          {data.data.total.toLocaleString()} found · {data.data.online.toLocaleString()} online {data.loading && "· updating…"}
        </p>
      )}

      {data.error !== undefined && !data.data ? (
        <Unavailable error={data.error} what="Players" onRetry={data.reload} />
      ) : !data.data ? (
        <Spinner />
      ) : data.data.players.length === 0 ? (
        <EmptyState icon="users" title="Nobody matches">
          Guests only show up once they&apos;ve played a match.
        </EmptyState>
      ) : (
        <>
          <ul className="grid gap-2 lg:grid-cols-2">
            {data.data.players.map((r) => (
              <li key={r.player.playerId} className="panel flat flex items-center gap-3 p-3">
                <button onClick={() => setViewing(r)} className="shrink-0" aria-label={`View ${r.player.displayName}`}>
                  <Face p={r.player} />
                </button>
                <button onClick={() => setViewing(r)} className="min-w-0 flex-1 text-left">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="heading truncate text-[1.05rem]">{r.player.displayName}</span>
                    {r.player.isBot && <Icon name="robot" size={14} className="shrink-0 text-yellow" />}
                  </div>
                  <div className="truncate text-[11px] font-bold text-muted">{r.player.username ? `@${r.player.username}` : r.player.isBot ? "bot" : "guest"} · Lv {r.player.level} · {r.player.wins}W {r.player.losses}L</div>
                  <StatusDot status={r.player.status} />
                </button>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Coins value={r.balance.gameCoinsAvailable} size={15} className="text-sm" />
                  <button className="btn3d yellow sm !min-h-8 !px-2.5 !text-xs" onClick={() => setAdjusting(r)} disabled={r.player.isBot}>
                    <i className="coin" style={{ ["--s" as string]: "13px" }} /> Coins
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {data.data.total > PAGE && (
            <div className="mt-4 flex items-center justify-center gap-3">
              <button className="btn3d dark sm" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={data.loading || page === 0}>
                <Icon name="back" size={14} /> Prev
              </button>
              <span className="digits text-sm text-muted">
                {page + 1} / {Math.ceil(data.data.total / PAGE)}
              </span>
              <button className="btn3d dark sm" onClick={() => setPage((p) => p + 1)} disabled={data.loading || (page + 1) * PAGE >= data.data.total}>
                Next <Icon name="back" size={14} className="rotate-180" />
              </button>
            </div>
          )}
        </>
      )}

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={viewing && <h2 className="title-3d truncate text-2xl">{viewing.player.displayName}</h2>}>
        {viewing && (
          <div>
            <div className="flex items-center gap-3">
              <Face p={viewing.player} size={64} />
              <div className="min-w-0">
                <div className="truncate font-black">{viewing.player.username ? `@${viewing.player.username}` : viewing.player.isBot ? "Bot player" : "Guest"}</div>
                <StatusDot status={viewing.player.status} />
                {viewing.player.botDifficulty && <BotBadge difficulty={viewing.player.botDifficulty} className="mt-1" />}
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              {[
                ["Level", viewing.player.level],
                ["Wins", viewing.player.wins],
                ["Losses", viewing.player.losses],
                ["Played", viewing.player.matchesPlayed],
                ["Coins", viewing.balance.gameCoinsAvailable],
                ["Held", viewing.balance.gameCoinsHeld],
              ].map(([k, v]) => (
                <div key={k as string} className="rounded-xl bg-ink-deep/60 py-2">
                  <dd className="title-3d digits text-xl">{(v as number).toLocaleString()}</dd>
                  <dt className="text-[9px] font-black uppercase tracking-wider text-muted">{k}</dt>
                </div>
              ))}
            </dl>
            <dl className="mt-3 space-y-1 rounded-xl bg-ink-deep/60 p-3 text-xs">
              <Meta k="Player id" v={viewing.player.playerId} mono />
              <Meta k="Round Points" v={viewing.balance.roundPoints.toLocaleString()} />
              <Meta k="Last seen" v={timeAgo(viewing.player.lastSeenAt)} />
              {viewing.player.characterId && <Meta k="Character" v={viewing.player.characterId} mono />}
              {viewing.player.matchId && <Meta k="Match" v={viewing.player.matchId} mono />}
            </dl>
            {!viewing.player.isBot && (
              <button
                className="btn3d yellow mt-4 w-full"
                onClick={() => {
                  setAdjusting(viewing);
                  setViewing(null);
                }}
              >
                <i className="coin" style={{ ["--s" as string]: "18px" }} /> Grant or deduct coins
              </button>
            )}
          </div>
        )}
      </Modal>

      {adjusting && <CoinsDialog row={adjusting} onClose={() => setAdjusting(null)} onDone={(after) => updateBalance(adjusting.player.playerId, { gameCoinsAvailable: after })} />}
    </div>
  );
}

function Meta({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 font-black text-muted">{k}</dt>
      <dd className={`min-w-0 truncate text-right font-bold ${mono ? "font-mono text-[11px]" : ""}`} title={v}>
        {v}
      </dd>
    </div>
  );
}

function CoinsDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (balanceAfter: number) => void }) {
  const { toast } = useAdmin();
  const [mode, setMode] = useState<"grant" | "deduct">("grant");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(amount);
  const have = row.balance.gameCoinsAvailable;
  const valid = n > 0 && n <= 1_000_000 && reason.trim().length > 0 && (mode === "grant" || n <= have);
  const after = mode === "grant" ? have + n : have - n;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const entry = await admin.adjustCoins(row.player.playerId, mode === "grant" ? n : -n, reason.trim());
      onDone(entry.balanceAfter ?? after);
      toast(`${mode === "grant" ? "Granted" : "Deducted"} ${n.toLocaleString()} coins ${mode === "grant" ? "to" : "from"} ${row.player.displayName}.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed.");
      setStep("form");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={<h2 className="title-3d text-2xl leading-tight">{step === "confirm" ? "Sure?" : "Adjust coins"}</h2>}>
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-ink-deep/60 p-3">
        <Face p={row.player} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-black">{row.player.displayName}</div>
          <div className="text-[11px] font-bold text-muted">has</div>
        </div>
        <Coins value={have} size={18} className="text-lg" />
      </div>
      {step === "form" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) setStep("confirm");
          }}
          className="space-y-3"
        >
          <Segmented<"grant" | "deduct">
            label="Direction"
            value={mode}
            onChange={setMode}
            options={[
              { value: "grant", label: "Grant +" },
              { value: "deduct", label: "Deduct −" },
            ]}
            color={(v) => (v === "grant" ? "#2ed38f" : "#f05d4e")}
          />
          <div className="relative">
            <i className="coin pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ ["--s" as string]: "20px" }} />
            <input className="field !pl-11 digits !text-xl" inputMode="numeric" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 7))} placeholder="Amount" aria-label="Amount" />
          </div>
          <input className="field" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, goes in the audit log)" aria-label="Reason" />
          {mode === "deduct" && n > have && <p className="text-xs font-bold text-coral">They only have {have.toLocaleString()} coins.</p>}
          {n > 1_000_000 && <p className="text-xs font-bold text-coral">Up to 1,000,000 at a time.</p>}
          {error && <p className="rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral">{error}</p>}
          <button className={`btn3d w-full ${mode === "deduct" ? "coral" : ""}`} disabled={!valid}>
            Continue
          </button>
        </form>
      ) : (
        <div>
          <p className="text-sm font-semibold text-cream/90">
            {mode === "grant" ? "Grant" : "Deduct"} <span className="digits text-yellow">{n.toLocaleString()}</span> Game Coins {mode === "grant" ? "to" : "from"} <b>{row.player.displayName}</b>. Balance goes from <span className="digits">{have.toLocaleString()}</span> to{" "}
            <span className={`digits ${mode === "grant" ? "text-green-glow" : "text-coral"}`}>{after.toLocaleString()}</span>.
          </p>
          <p className="mt-2 rounded-xl bg-ink-deep/60 px-3 py-2 text-xs font-bold text-muted">Reason: {reason}</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button className="btn3d dark" onClick={() => setStep("form")} disabled={busy}>
              Back
            </button>
            <button className={`btn3d ${mode === "deduct" ? "coral" : ""}`} onClick={submit} disabled={busy}>
              {busy ? "…" : mode === "grant" ? "Grant coins" : "Deduct coins"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
