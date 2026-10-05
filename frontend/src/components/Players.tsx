"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { ApiError, api } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import type { CatalogItemView, PresenceStatus, PresenceView } from "@/lib/types";

const CHARACTER_PREFIX = "char:";

/**
 * Bot characters appear in the directory once their bot has played; until then they are listed from the content
 * catalogue (playerId "char:<id>") so every character can be challenged from the start.
 */
export function withCharacters(players: PresenceView[], characters: CatalogItemView[], q = ""): PresenceView[] {
  const have = new Set(players.filter((p) => p.isBot).map((p) => p.characterId));
  const needle = q.trim().toLowerCase().replace(/^@/, "");
  const extra = characters
    .filter((c) => c.botDifficulty && !have.has(c.id) && (!needle || c.name.toLowerCase().includes(needle)))
    .map<PresenceView>((c) => ({
      playerId: `${CHARACTER_PREFIX}${c.id}`,
      displayName: c.name,
      avatarId: c.assetUrl ?? "avatar-bot",
      isBot: true,
      status: "Online",
      lastSeenAt: c.updatedAt,
      level: 1,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      characterId: c.id,
      botDifficulty: c.botDifficulty,
    }));
  return [...players, ...extra];
}

export const STATUS_LOOK: Record<PresenceStatus, { label: string; dot: string; text: string }> = {
  Online: { label: "Online", dot: "bg-green-glow shadow-[0_0_8px_#2ed38f]", text: "text-green-glow" },
  InMatch: { label: "In a match", dot: "bg-yellow shadow-[0_0_8px_#f6c744]", text: "text-yellow" },
  Spectating: { label: "Spectating", dot: "bg-sky shadow-[0_0_8px_#38bdf8]", text: "text-sky" },
  Offline: { label: "Offline", dot: "bg-muted/60", text: "text-muted" },
};

/** Avatar with a presence dot (Online / InMatch / Spectating / Offline). */
export function PresenceAvatar({ p, size = 44 }: { p: PresenceView; size?: number }) {
  const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
  return (
    <span className="relative inline-flex shrink-0">
      <Avatar id={p.avatarId} name={p.displayName} size={size} bot={p.isBot} ring={p.isBot ? "#c79bff" : undefined} />
      <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-ink-deep ${look.dot}`} aria-hidden />
    </span>
  );
}

/** Merges a pushed PresenceChanged into a directory list (new players go on top). */
export function mergePresence(list: PresenceView[], p: PresenceView, keepOffline = true): PresenceView[] {
  const i = list.findIndex((x) => x.playerId === p.playerId);
  if (!keepOffline && p.status === "Offline") return i >= 0 ? list.filter((x) => x.playerId !== p.playerId) : list;
  if (i < 0) return [p, ...list];
  const next = list.slice();
  next[i] = p;
  return next;
}

/**
 * Challenge someone: a bot always says yes (the match starts at once); a person gets a challenge on their lobby.
 * Returns a short status line for the row.
 */
export function useChallenge() {
  const router = useRouter();
  const [sent, setSent] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  async function challenge(p: PresenceView) {
    setBusy(p.playerId);
    try {
      if (p.playerId.startsWith(CHARACTER_PREFIX)) {
        // A character that has never played yet: a computer match at its difficulty.
        const env = await api.computerMatch(p.botDifficulty ?? "Sharp", 5, false);
        sfx("whoosh");
        router.push(`/match/${env.match.matchId}`);
        return;
      }
      const r = await gameApi.invite({ toPlayerId: p.playerId, kind: "duel", scoreTarget: 5, useAuction: false });
      if (r.matchId) {
        sfx("whoosh");
        router.push(`/match/${r.matchId}`);
        return;
      }
      sfx("notify");
      setSent((s) => ({ ...s, [p.playerId]: "Challenge sent" }));
    } catch (e) {
      sfx("error");
      setSent((s) => ({ ...s, [p.playerId]: e instanceof ApiError ? e.message : "Could not challenge." }));
    } finally {
      setBusy(null);
    }
  }
  return { challenge, sent, busy };
}

export function PlayerRow({ p, me, onChallenge, note, busy }: { p: PresenceView; me?: string; onChallenge: (p: PresenceView) => void; note?: string; busy?: boolean }) {
  const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
  const watch = (p.status === "InMatch" || p.status === "Spectating") && p.matchId;
  return (
    <li className={`panel flat flex items-center gap-3 p-2.5 ${p.isBot ? "!bg-[linear-gradient(180deg,rgba(74,26,140,.75),rgba(24,12,56,.92))]" : ""}`}>
      <PresenceAvatar p={p} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-black">{p.playerId === me ? "You" : p.displayName}</span>
          {p.isBot && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#2a0b5c] px-1.5 text-[9px] font-black uppercase tracking-wider text-[#e7b6ff] shadow-[0_0_0_1px_#c79bff]">
              <Icon name="robot" size={10} /> Character
            </span>
          )}
        </div>
        <div className="truncate text-[11px] font-bold text-muted">
          <span className={look.text}>{p.isBot ? `Bot · ${p.botDifficulty ?? "Sharp"}` : look.label}</span>
          {p.username ? ` · @${p.username}` : ""} · Lv {p.level} · {p.wins}W {p.losses}L
        </div>
        {note && <div className="truncate text-[11px] font-black text-green-glow">{note}</div>}
      </div>
      {watch && !p.isBot ? (
        <Link href={`/match/${p.matchId}`} className="btn3d dark sm !min-h-9 !px-3 !text-sm" aria-label={`Watch ${p.displayName}`}>
          <Icon name="eye" size={16} /> Watch
        </Link>
      ) : (
        p.playerId !== me && (
          <button className={`btn3d ${p.isBot ? "coral" : "yellow"} sm !min-h-9 !px-3 !text-sm`} disabled={busy} onClick={() => onChallenge(p)} data-sfx="none">
            {busy ? "…" : p.isBot ? "Play" : "Challenge"}
          </button>
        )
      )}
    </li>
  );
}
