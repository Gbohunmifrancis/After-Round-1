"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { ApiError } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import type { PresenceStatus, PresenceView } from "@/lib/types";

export const STATUS_LOOK: Record<PresenceStatus, { label: string; dot: string; text: string }> = {
  Online: { label: "Online", dot: "bg-green-glow shadow-[0_0_8px_var(--color-green-glow)]", text: "text-green-glow" },
  InMatch: { label: "In a match", dot: "bg-yellow shadow-[0_0_8px_var(--color-yellow)]", text: "text-yellow" },
  Spectating: { label: "Spectating", dot: "bg-sky shadow-[0_0_8px_var(--color-sky)]", text: "text-sky" },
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
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#2a0b5c] px-1.5 text-[10px] font-black uppercase tracking-wider text-[#e7b6ff] shadow-[0_0_0_1px_#c79bff]">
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
          <button className={`btn3d ${p.isBot ? "coral" : "yellow"} sm !min-h-9 !px-3 !text-sm`} disabled={busy} aria-busy={busy} onClick={() => onChallenge(p)} data-sfx="none">
            {busy ? (p.isBot ? "Starting…" : "Sending…") : p.isBot ? "Play" : "Challenge"}
          </button>
        )
      )}
    </li>
  );
}

/**
 * A list of players where everyone in the same game is one row: who's playing whom, and one Watch for the table (a group game used to
 * be a row and a Watch per player). People in a game can't be challenged or invited; everyone else gets their own row.
 */
export function PlayerItems({ players, me, onChallenge, sent, busy }: { players: PresenceView[]; me?: string; onChallenge: (p: PresenceView) => void; sent: Record<string, string>; busy: string | null }) {
  const out: ReactNode[] = [];
  const games = new Map<string, PresenceView[]>();
  for (const p of players) {
    const playing = !p.isBot && (p.status === "InMatch" || p.status === "Spectating") && p.matchId;
    if (!playing) {
      out.push(<PlayerRow key={p.playerId} p={p} me={me} onChallenge={onChallenge} note={sent[p.playerId]} busy={busy === p.playerId} />);
      continue;
    }
    const seen = games.get(p.matchId!);
    if (seen) {
      seen.push(p);
      continue;
    }
    const group = [p];
    games.set(p.matchId!, group);
    out.push(<GameRow key={`game:${p.matchId}`} matchId={p.matchId!} group={group} me={me} />);
  }
  return <>{out}</>;
}

/** One game in a players list: the people at the table (from the list, plus the others the server says are with them) and one Watch. */
function GameRow({ matchId, group, me }: { matchId: string; group: PresenceView[]; me?: string }) {
  const seats = new Map<string, { playerId: string; displayName: string; avatarId: string; isBot: boolean }>();
  for (const p of group) seats.set(p.playerId, { playerId: p.playerId, displayName: p.displayName, avatarId: p.avatarId, isBot: p.isBot });
  for (const p of group) for (const w of p.playingWith ?? []) if (!seats.has(w.playerId)) seats.set(w.playerId, w);
  const all = [...seats.values()];
  const name = (x: (typeof all)[number]) => (x.playerId === me ? "You" : x.displayName);
  const title = all.length === 2 ? `${name(all[0])} vs ${name(all[1])}` : all.length > 3 ? `${all.slice(0, 2).map(name).join(", ")} and ${all.length - 2} more` : all.map(name).join(", ");
  return (
    <li className="panel flat flex items-center gap-3 p-2.5">
      <span className="flex shrink-0 -space-x-3">
        {all.slice(0, 3).map((x) => (
          <span key={x.playerId} className="rounded-full ring-2 ring-ink-deep">
            <Avatar id={x.avatarId} name={x.displayName} size={34} bot={x.isBot} />
          </span>
        ))}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-black">{title}</div>
        <div className="truncate text-[11px] font-bold">
          <span className={STATUS_LOOK.InMatch.text}>In a game</span>
          <span className="text-muted"> · {all.length === 2 ? "1v1" : `${all.length} at the table`} · can&apos;t be invited until it&apos;s over</span>
        </div>
      </div>
      <Link href={`/match/${matchId}`} className="btn3d dark sm !min-h-9 !px-3 !text-sm" aria-label={`Watch ${title}`}>
        <Icon name="eye" size={16} /> Watch
      </Link>
    </li>
  );
}
