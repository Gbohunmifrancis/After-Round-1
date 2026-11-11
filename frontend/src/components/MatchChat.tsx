"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { ApiError } from "@/lib/http";
import { gameApi } from "@/lib/game-api";
import type { MatchController } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import type { MatchChatMessage, MatchView } from "@/lib/types";
import { kv } from "@/lib/kv";

/** Quick lines: one tap, no typing mid-round. */
const QUICK = ["Oya now! 🔥", "Gbege! 😱", "Na wa o 😂", "You go see! 😤", "Well played 👏", "Lucky! 🍀", "E don do! 🙌", "Rematch? 🔁", "gg 🤝"];
const MUTED = "ar1-chat-muted";
/** "New" on the chat button until the player has opened it once (the feature launch highlight). */
export const CHAT_SEEN = "ar1-new-seen:match-chat";

function readFlag(key: string): boolean {
  try {
    return kv.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    if (on) kv.setItem(key, "1");
    else kv.removeItem(key);
  } catch {
    // Storage blocked (Lagos Life's frame can be strict): it holds for this visit only.
  }
}

/** Whether this table has a chat: the server says so (a game between at least two people; never the computer, bots never chat). */
export function chatPossible(match: MatchView): boolean {
  return match.chat === true && !match.vsComputer && !match.story;
}

/**
 * Chat at the table: a button in the match header (with the unread count), a panel that slides up over the bottom of the screen
 * with quick lines and a short text box, and a speech bubble for each new line while the panel is closed. Watchers read along but
 * can't write. The game keeps going underneath: nothing here pauses or blocks it.
 */
export function MatchChat({ ctl, match, me, compact = false }: { ctl: MatchController; match: MatchView; me: string; compact?: boolean }) {
  const matchId = match.matchId;
  const [messages, setMessages] = useState<MatchChatMessage[]>([]);
  const [open, setOpen] = useState(false);
  const [canSend, setCanSend] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const [maxLength, setMaxLength] = useState(80);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState(0);
  const [unread, setUnread] = useState(0);
  const [bubble, setBubble] = useState<MatchChatMessage | null>(null);
  const [muted, setMuted] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    openRef.current = open;
    mutedRef.current = muted;
  }, [open, muted]);

  useEffect(() => {
    queueMicrotask(() => {
      setMuted(readFlag(MUTED));
      setFresh(!readFlag(CHAT_SEEN));
    });
  }, []);

  // Every line seen so far: a line can come over the socket and in a poll, and must count (and bubble) once.
  const seen = useRef(new Set<string>());
  const add = useCallback(
    (m: MatchChatMessage) => {
      if (seen.current.has(m.id)) return;
      seen.current.add(m.id);
      setMessages((list) => [...list, m].slice(-40));
      if (m.playerId === me) return;
      if (!openRef.current) {
        setUnread((n) => n + 1);
        if (!mutedRef.current) {
          setBubble(m);
          sfx("notify");
        }
      }
    },
    [me],
  );

  const load = useCallback(async () => {
    try {
      const v = await gameApi.matchChat(matchId);
      setChatOpen(v.open);
      setCanSend(v.canSend);
      setMaxLength(v.maxLength);
      if (v.availableAt) setWaitUntil(Date.parse(v.availableAt));
      // The first load is history (no bubbles, no unread); later polls are new lines.
      const first = seen.current.size === 0;
      const extra = v.messages.filter((m) => !seen.current.has(m.id));
      if (first) {
        extra.forEach((m) => seen.current.add(m.id));
        if (extra.length) setMessages(extra.slice(-40));
      } else {
        extra.forEach(add);
      }
    } catch {
      // The match may be gone (finished long ago): keep what we have.
    }
  }, [matchId, add]);

  // Lines arrive on the match's live connection; on the polling fallback, fetch them every few seconds.
  useEffect(() => {
    queueMicrotask(() => void load());
    return ctl.subscribe((evt) => {
      if (evt.type === "ChatMessage") add(evt.payload as MatchChatMessage);
    });
  }, [ctl, load, add]);
  useEffect(() => {
    if (ctl.status === "live") return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [ctl.status, load]);

  // A speech bubble shows for a few seconds.
  useEffect(() => {
    if (!bubble) return;
    const t = setTimeout(() => setBubble(null), 3800);
    return () => clearTimeout(t);
  }, [bubble]);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    list.current?.scrollTo({ top: list.current.scrollHeight });
    return () => clearInterval(t);
  }, [open, messages.length]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    sfx(next ? "open" : "close");
    if (next) {
      setUnread(0);
      setBubble(null);
      setError(null);
      void load();
      if (fresh) {
        writeFlag(CHAT_SEEN, true);
        setFresh(false);
      }
    }
  };

  const send = useCallback(
    async (line: string) => {
      const t = line.trim();
      if (!t || Date.now() < waitUntil) return;
      setError(null);
      try {
        const m = await gameApi.sendMatchChat(matchId, t);
        add(m);
        setText("");
        setWaitUntil(Date.now() + 3000);
        sfx("tap");
      } catch (e) {
        sfx("error");
        if (e instanceof ApiError && e.retryAfterSeconds) setWaitUntil(Date.now() + e.retryAfterSeconds * 1000);
        setError(e instanceof Error ? e.message : "Couldn't send that.");
        if (e instanceof ApiError && e.code === "CHAT_CLOSED") setChatOpen(false);
      }
    },
    [waitUntil, matchId, add],
  );

  const wait = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  const nameOf = (id: string) => (id === me ? "You" : (match.players.find((p) => p.playerId === id)?.displayName ?? "Player"));

  return (
    <>
      <button className="icon-btn relative" onClick={toggle} aria-label={unread ? `Chat, ${unread} new` : "Chat"} aria-expanded={open} title="Chat" data-sfx="none">
        <Icon name="chat" size={compact ? 18 : 20} />
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-coral px-1 text-center text-[11px] font-black leading-[18px] text-white">{unread > 9 ? "9+" : unread}</span>
        ) : (
          fresh && <span className="anim-pulse-big absolute -right-2 -top-2 rounded-full bg-yellow px-1.5 text-[9px] font-black uppercase leading-4 text-ink">New</span>
        )}
      </button>

      {/* A new line while the panel is closed: a speech bubble under the header, tap to open the chat. */}
      {bubble && !open && (
        <button
          className="anim-pop fixed left-1/2 top-[7.5rem] z-[45] flex max-w-[min(92vw,26rem)] -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/15 bg-ink-deep/95 px-3 py-2 text-left shadow-xl"
          onClick={toggle}
          aria-live="polite"
        >
          <Avatar id={bubble.avatarId} name={bubble.displayName} size={28} />
          <span className="min-w-0 text-sm">
            <b className="text-yellow">{bubble.displayName}:</b> <span className="text-cream">{bubble.text}</span>
          </span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-[45]" onClick={toggle} aria-hidden>
          <div
            className="anim-pop absolute inset-x-0 bottom-0 mx-auto flex max-h-[62svh] max-w-xl flex-col rounded-t-3xl border-t border-white/15 bg-ink-deep/97 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Table chat"
            aria-hidden={false}
          >
            <div className="flex items-center gap-2">
              <span className="heading text-lg">Table chat</span>
              <span className="chip !py-0.5 text-[11px]">People only</span>
              <button
                className="ml-auto text-[12px] font-black text-muted underline"
                onClick={() => {
                  setMuted(!muted);
                  writeFlag(MUTED, !muted);
                }}
              >
                {muted ? "Bubbles off" : "Bubbles on"}
              </button>
              <button className="icon-btn" onClick={toggle} aria-label="Close chat">
                <Icon name="x" size={18} />
              </button>
            </div>

            <div ref={list} className="mt-2 min-h-[5rem] flex-1 space-y-1.5 overflow-y-auto pr-1" aria-live="polite">
              {messages.length === 0 ? (
                <p className="py-4 text-center text-sm font-bold text-muted">{canSend ? "Say something to the table. Keep it friendly!" : chatOpen ? "Nobody's said anything yet." : "The chat for this game is closed."}</p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className={`flex items-end gap-2 ${m.playerId === me ? "flex-row-reverse" : ""}`}>
                    <Avatar id={m.avatarId} name={m.displayName} size={24} />
                    <div className={`max-w-[78%] rounded-2xl px-3 py-1.5 text-sm ${m.playerId === me ? "bg-green-glow/20 text-cream" : "bg-white/10 text-cream"}`}>
                      <div className="text-[10px] font-black uppercase tracking-wider text-muted">{nameOf(m.playerId)}</div>
                      {m.text}
                    </div>
                  </div>
                ))
              )}
            </div>

            {canSend ? (
              <>
                <div className="-mx-3 mt-2 flex gap-1.5 overflow-x-auto px-3 pb-1" role="group" aria-label="Quick lines">
                  {QUICK.map((q) => (
                    <button key={q} className="chip shrink-0 whitespace-nowrap !py-1 text-[13px]" disabled={wait > 0} onClick={() => void send(q)}>
                      {q}
                    </button>
                  ))}
                </div>
                <form
                  className="mt-1.5 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(text);
                  }}
                >
                  <input
                    className="field min-w-0 flex-1"
                    value={text}
                    maxLength={maxLength}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={wait > 0 ? `Wait ${wait}s…` : "Type a message"}
                    aria-label="Message"
                    enterKeyHint="send"
                  />
                  <button className="btn3d sm" disabled={!text.trim() || wait > 0} aria-label="Send">
                    <Icon name="send" size={18} />
                  </button>
                </form>
                {error && (
                  <p className="mt-1 text-[12px] font-bold text-coral" role="alert">
                    {error}
                  </p>
                )}
                <p className="mt-1 text-center text-[10px] font-bold text-muted">No links or numbers. Strong words get starred out. Bots don&apos;t chat.</p>
              </>
            ) : (
              <p className="mt-2 text-center text-[12px] font-bold text-muted">{chatOpen ? "You're watching: only the players can write." : "The chat for this game is closed."}</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
