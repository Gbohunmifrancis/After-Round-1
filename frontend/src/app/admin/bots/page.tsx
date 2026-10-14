"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { DIFFICULTIES, admin, toInput, type BotDifficulty, type BotRosterEntry } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { Art, BotBadge, DIFFICULTY_COLOR, DiabolicalBadge, EmptyState, PageHeader, Spinner, TierBadge, Unavailable, timeAgo, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
export default function BotsPage() {
  const roster = useAdminData(() => admin.bots(), "bots");
  const [filter, setFilter] = useState<BotDifficulty | "all">("all");
  const shown = (roster.data ?? []).filter((b) => filter === "all" || b.character.botDifficulty === filter);

  return (
    <div>
      <PageHeader
        eyebrow="Bots"
        title="Computer opponents"
        sub="Every bot plays as a character. Rename the character and the bot is renamed everywhere, leaderboard included. Make a new bot by giving any character a difficulty."
        right={
          <Link href="/admin/catalog?tab=Character&new=1" className="btn3d">
            <Icon name="plus" size={18} /> New bot character
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)] sm:inline-flex" role="radiogroup" aria-label="Difficulty">
        {(["all", ...DIFFICULTIES] as const).map((d) => (
          <button
            key={d}
            role="radio"
            aria-checked={filter === d}
            onClick={() => setFilter(d)}
            className={`min-h-9 flex-1 whitespace-nowrap rounded-xl px-4 text-xs font-black ${filter === d ? "text-ink" : "text-muted"}`}
            style={filter === d ? { background: d === "all" ? palette.greenGlow : DIFFICULTY_COLOR[d] } : undefined}
          >
            {d === "all" ? "All" : d} {roster.data && <span className="opacity-70">{d === "all" ? roster.data.length : roster.data.filter((b) => b.character.botDifficulty === d).length}</span>}
          </button>
        ))}
      </div>

      {roster.error !== undefined && !roster.data ? (
        <Unavailable error={roster.error} what="The bot roster" onRetry={roster.reload} />
      ) : !roster.data ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <EmptyState icon="robot" title="No bots here">
          Give a character a difficulty in the catalog and it joins the roster.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((b) => (
            <li key={b.character.id}>
              <BotCard entry={b} onSaved={(next) => roster.setData((prev = []) => prev.map((x) => (x.character.id === next.character.id ? next : x)))} onReload={roster.reload} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BotCard({ entry, onSaved, onReload }: { entry: BotRosterEntry; onSaved: (e: BotRosterEntry) => void; onReload: () => void }) {
  const { toast, confirm } = useAdmin();
  const c = entry.character;
  const bot = entry.botPlayer;
  const [name, setName] = useState(c.name);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== c.name;

  async function save(patch: { name?: string; botDifficulty?: BotDifficulty | "" }) {
    setBusy(true);
    try {
      const next = await admin.updateItem(c.id, { ...toInput(c), ...patch });
      onSaved({ character: next, botPlayer: bot ? { ...bot, displayName: next.name, botDifficulty: next.botDifficulty ?? bot.botDifficulty } : bot });
      setName(next.name);
      toast(patch.name ? `Renamed to ${next.name}. The bot is renamed everywhere.` : `${next.name} is now ${next.botDifficulty ? `a ${next.botDifficulty} bot` : "not a bot"}.`);
      if (patch.botDifficulty === "") onReload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  async function changeDifficulty(d: BotDifficulty | "") {
    if (d === (c.botDifficulty ?? "")) return;
    if (d === "") {
      const ok = await confirm({ title: `Retire ${c.name} as a bot?`, body: "The character stays in the catalog, but stops being dealt as a computer opponent. Its record is kept.", confirmLabel: "Retire bot" });
      if (ok === null) return;
    }
    save({ botDifficulty: d });
  }

  const tone = DIFFICULTY_COLOR[c.botDifficulty ?? ""] ?? palette.muted;

  return (
    <article className={`panel flat flex h-full flex-col p-3.5 ${c.enabled ? "" : "opacity-70"}`}>
      <div className="flex gap-3">
        <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full bg-ink-soft" style={{ boxShadow: `0 0 0 3px ${tone}, 0 6px 14px rgba(0,0,0,.5)` }}>
          <Art url={c.assetUrl} alt={c.name} className="h-full w-full" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {c.botDifficulty && <BotBadge difficulty={c.botDifficulty} />}
            <TierBadge tier={c.tier} />
            {c.diabolical && <DiabolicalBadge />}
            {!c.enabled && <span className="chip !bg-coral/20 !py-0.5 !text-coral">Disabled</span>}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (dirty && name.trim().length >= 2) save({ name: name.trim() });
            }}
          >
            <input className="field !h-10 min-w-0 flex-1 !rounded-xl font-black" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} aria-label={`Name of ${c.name}`} />
            <button className="btn3d sm !min-h-10 shrink-0" disabled={!dirty || busy || name.trim().length < 2}>
              {busy ? "…" : "Rename"}
            </button>
          </form>
          <code className="mt-1 block truncate text-[10px] text-muted">{c.id}</code>
        </div>
      </div>

      {c.powers.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {c.powers.map((p) => (
            <li key={p.kind} className="chip !bg-coral/15 !py-0.5 text-[11px] text-[#ff8f80]" title={p.description}>
              <Icon name="bolt" size={11} /> {p.name} ×{p.usesPerMatch}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 rounded-2xl bg-ink-deep/60 p-3">
        {bot ? (
          <>
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-muted">
              <span className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${bot.status === "Offline" ? "bg-muted" : "bg-green-glow shadow-[0_0_6px_var(--color-green-glow)]"}`} />
                {bot.status}
                {bot.matchId ? " · at a table" : ""}
              </span>
              <span>seen {timeAgo(bot.lastSeenAt)}</span>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2 text-center">
              <Num label="Level" v={bot.level} />
              <Num label="Wins" v={bot.wins} color="#4cf0a8" />
              <Num label="Losses" v={bot.losses} color="#ff8a7a" />
              <Num label="Played" v={bot.matchesPlayed} />
            </div>
            <code className="mt-2 block truncate text-[10px] text-muted">player {bot.playerId}</code>
          </>
        ) : (
          <p className="text-xs font-bold text-muted">No bot player yet. It&apos;s created the first time this character is dealt into a match, then keeps its record.</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-1 gap-1 rounded-xl bg-ink-deep/70 p-1" role="radiogroup" aria-label="Difficulty">
          {DIFFICULTIES.map((d) => (
            <button
              key={d}
              role="radio"
              aria-checked={c.botDifficulty === d}
              disabled={busy}
              onClick={() => changeDifficulty(d)}
              className={`min-h-8 flex-1 rounded-lg text-[11px] font-black ${c.botDifficulty === d ? "text-ink" : "text-muted hover:text-soft"}`}
              style={c.botDifficulty === d ? { background: DIFFICULTY_COLOR[d] } : undefined}
            >
              {d}
            </button>
          ))}
          <button disabled={busy} onClick={() => changeDifficulty("")} className="min-h-8 rounded-lg px-2 text-[11px] font-black text-muted hover:text-coral" title="Stop dealing this character as a bot">
            Retire
          </button>
        </div>
        <Link href={`/admin/catalog?tab=Character&edit=${encodeURIComponent(c.id)}`} className="btn3d dark sm !min-h-10">
          <Icon name="settings" size={14} /> Edit in catalog
        </Link>
      </div>
    </article>
  );
}

function Num({ label, v, color }: { label: string; v: number; color?: string }) {
  return (
    <div>
      <div className="title-3d digits text-xl leading-none" style={color ? { color } : undefined}>
        {v.toLocaleString("en-NG")}
      </div>
      <div className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-muted">{label}</div>
    </div>
  );
}
