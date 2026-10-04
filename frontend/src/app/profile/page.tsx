"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Hand } from "@/components/Hand";
import { PrefsToggles, Shell, TopBar } from "@/components/Shell";
import { api, refreshBalance } from "@/lib/api";
import { avatarEmoji } from "@/lib/copy";
import { useSession } from "@/lib/session";
import type { LedgerEntry } from "@/lib/types";

export default function ProfilePage() {
  const { player, balance, setPlayer, clear } = useSession();
  const [draft, setDraft] = useState<{ forId: string; value: string } | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [saved, setSaved] = useState(false);
  const router = useRouter();
  const playerId = player?.id;
  const name = draft && draft.forId === playerId ? draft.value : (player?.displayName ?? "");
  const setName = (value: string) => playerId && setDraft({ forId: playerId, value });

  useEffect(() => {
    if (!playerId) return;
    refreshBalance().catch(() => undefined);
    api.ledger().then(setLedger).catch(() => undefined);
  }, [playerId]);

  async function save(avatarId?: string) {
    const p = await api.updateProfile({ displayName: name, avatarId });
    setPlayer(p);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  if (!player) return <Shell>Loading…</Shell>;

  return (
    <Shell>
      <TopBar title="Profile" right={<PrefsToggles />} />
      <section className="card flex items-center gap-4 p-4">
        <Avatar id={player.avatarId} name={player.displayName} size={72} ring="#d9a441" />
        <div className="flex-1">
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => save()} maxLength={24} className="w-full rounded-lg bg-ink-deep px-2 py-1 text-lg font-extrabold outline-none ring-green focus:ring-2" aria-label="Display name" />
          <div className="mt-1 text-xs text-muted">
            Level {player.level} · Guest account {saved && <span className="text-green-glow">· saved</span>}
          </div>
        </div>
        <Hand fingers={5} skin={player.equippedHandSkin} size={48} />
      </section>

      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        <Stat label="Wins" value={player.wins} />
        <Stat label="Losses" value={player.losses} />
        <Stat label="Streak" value={player.winStreak} />
        <Stat label="Best" value={player.bestWinStreak} />
      </div>

      <section className="card mt-3 p-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Wallet</h2>
        <div className="mt-2 flex justify-between text-sm">
          <span>⭐ Round Points (rank, never sold)</span>
          <b>{balance?.roundPoints ?? 0}</b>
        </div>
        <div className="mt-1 flex justify-between text-sm">
          <span>🪙 Game Coins (spendable)</span>
          <b>
            {balance?.gameCoinsAvailable ?? 0}
            {balance?.gameCoinsHeld ? <span className="text-muted"> (+{balance.gameCoinsHeld} held)</span> : null}
          </b>
        </div>
      </section>

      <section className="card mt-3 p-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Pick an avatar</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {Object.keys(avatarEmoji)
            .filter((k) => k !== "avatar-bot")
            .map((k) => (
              <button key={k} className={`rounded-full ${player.avatarId === k ? "ring-2 ring-yellow" : ""}`} onClick={() => save(k)} aria-label={`Avatar ${k}`} aria-pressed={player.avatarId === k}>
                <Avatar id={k} name={k} size={44} />
              </button>
            ))}
        </div>
      </section>

      <section className="card mt-3 p-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Recent ledger</h2>
        <ul className="mt-2 divide-y divide-white/10 text-xs">
          {ledger.slice(0, 12).map((e) => (
            <li key={e.id} className="flex justify-between py-1.5">
              <span className="text-muted">
                {e.reasonCode.replaceAll("_", " ")} · {e.direction}
              </span>
              <b className={e.direction === "Credit" || e.direction === "Release" ? "text-green-glow" : "text-coral"}>
                {e.direction === "Credit" || e.direction === "Release" ? "+" : "−"}
                {e.amount} {e.currency === "RoundPoints" ? "RP" : "coins"}
              </b>
            </li>
          ))}
          {ledger.length === 0 && <li className="py-2 text-muted">No activity yet.</li>}
        </ul>
      </section>

      <button
        className="btn btn-ghost mt-4 w-full text-sm"
        onClick={() => {
          clear();
          router.push("/");
        }}
      >
        Start over as a new guest
      </button>
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="card p-2">
      <div className="display text-xl text-yellow">{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
    </div>
  );
}
