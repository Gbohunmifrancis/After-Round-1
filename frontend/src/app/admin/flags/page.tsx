"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { admin, type FeatureFlagsView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { PageHeader, Spinner, Toggle, Unavailable, useAdminData } from "../_components/ui";

type FlagKey = keyof FeatureFlagsView;

const GAME: { key: FlagKey; label: string; icon: IconName; on: string; off: string }[] = [
  { key: "powersEnabled", label: "Diabolical powers", icon: "bolt", on: "Characters and hands with powers can use them in casual rooms (never ranked).", off: "Every power is switched off in every room. Items keep their powers for when you switch back." },
  { key: "slapDuelEnabled", label: "End-of-match slap duels", icon: "target", on: "The winner gets a slap duel against the losers; coins move to the slapper.", off: "Duels are skipped everywhere and no coins move." },
];

const OTHER: { key: FlagKey; label: string; icon: IconName; on: string; off: string }[] = [
  { key: "auctionEnabled", label: "Number auctions", icon: "gift", on: "Players can bid coins on numbers during rounds.", off: "No auctions; rounds run without bidding." },
  { key: "botsEnabled", label: "Computer opponents", icon: "robot", on: "Bots are offered while players wait, and can be played.", off: "No computer matches; bots stop being dealt." },
  { key: "oneVsOneEnabled", label: "One-vs-one matches", icon: "users", on: "Players can queue for head-to-head matches.", off: "The 1v1 matchmaking queue is closed." },
  { key: "paymentsEnabled", label: "Coin pack payments", icon: "lock", on: "Players can buy coin packs through Bachs checkout.", off: "New coin pack orders are refused. Orders already paid still settle." },
];

export default function FlagsPage() {
  const { toast, confirm } = useAdmin();
  const flags = useAdminData(() => admin.flags(), "flags");
  const [busy, setBusy] = useState<FlagKey | null>(null);

  async function flip(key: FlagKey, label: string, next: boolean, game: boolean) {
    const reason = await confirm({
      title: `${next ? "Turn on" : "Turn off"} ${label.toLowerCase()}?`,
      body: next ? "This takes effect for new rounds straight away." : "This takes effect straight away for every player. Matches already running may notice it on the next round.",
      confirmLabel: next ? "Turn on" : "Turn off",
      tone: next ? "green" : "coral",
      reason: { label: "Reason (for the audit log)", placeholder: next ? "e.g. fixed the bug, back on" : "e.g. investigating a report" },
    });
    if (reason === null) return;
    setBusy(key);
    try {
      const body = { [key]: next, reason };
      const res = game ? await admin.setGameFlags(body) : await admin.setFeatureFlags(body);
      flags.setData((prev) => ({ ...(prev as FeatureFlagsView), ...res }));
      toast(`${label} ${next ? "on" : "off"}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't change the flag.", false);
    } finally {
      setBusy(null);
    }
  }

  const section = (title: string, sub: string, rows: typeof GAME, game: boolean) => (
    <section className="panel flat p-4">
      <h2 className="title-3d text-2xl">{title}</h2>
      <p className="mb-3 text-xs font-bold text-muted">{sub}</p>
      <ul className="space-y-2">
        {rows.map((r) => {
          const on = !!flags.data?.[r.key];
          return (
            <li key={r.key} className={`flex items-center gap-3 rounded-2xl p-3 transition ${on ? "bg-green/10 shadow-[inset_0_0_0_1.5px_rgba(46,211,143,.35)]" : "bg-ink-deep/60 shadow-[inset_0_0_0_1.5px_rgba(240,93,78,.35)]"}`}>
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${on ? "bg-green/20 text-green-glow" : "bg-coral/15 text-coral"}`}>
                <Icon name={r.icon} size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="heading text-lg leading-tight">{r.label}</span>
                  <span className={`rounded-full px-1.5 py-px text-[10px] font-black uppercase tracking-wider ${on ? "bg-green text-ink" : "bg-coral text-ink"}`}>{on ? "On" : "Off"}</span>
                </span>
                <span className="block text-xs font-semibold text-muted">{on ? r.on : r.off}</span>
              </span>
              <Toggle on={on} disabled={busy !== null} onChange={(v) => flip(r.key, r.label, v, game)} label={`${on ? "Turn off" : "Turn on"} ${r.label}`} />
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div>
      <PageHeader eyebrow="Flags" title="Switches" sub="Kill switches for the game. Each change asks for a reason and is logged." right={<button className="btn3d dark sm" onClick={flags.reload}><Icon name="refresh" size={16} /> Refresh</button>} />
      {flags.error !== undefined && !flags.data ? (
        <Unavailable error={flags.error} what="Flags" onRetry={flags.reload} />
      ) : !flags.data ? (
        <Spinner />
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {section("Game rules", "Powers and slap duels.", GAME, true)}
          {section("Features", "Auctions, bots, 1v1 and payments.", OTHER, false)}
        </div>
      )}
    </div>
  );
}
