"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { RoomView } from "@/lib/types";

export default function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  return code === "new" ? <CreateRoom /> : <RoomLobby code={code} />;
}

function CreateRoom() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"group" | "1v1">("group");
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [rounds, setRounds] = useState(5);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [auction, setAuction] = useState(true);
  const [isPublic, setIsPublic] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    try {
      const room = await api.createRoom({ name: name || undefined, mode, maxPlayers, rounds, scoreTarget, auction, isPublic });
      router.replace(`/room/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the room.");
    }
  }

  return (
    <Shell>
      <TopBar title="Create Room" back="/" />
      <section className="card p-4">
        <label className="text-xs font-bold text-muted" htmlFor="name">
          Room name
        </label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ludo Evening Vibes" className="mt-1 w-full rounded-xl bg-ink-deep px-3 py-2 outline-none ring-green focus:ring-2" maxLength={40} />
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className={`card p-3 ${mode === "group" ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setMode("group")} aria-pressed={mode === "group"}>
            <div className="display">Group table</div>
            <div className="text-[11px] text-muted">2–8 players, fixed rounds</div>
          </button>
          <button className={`card p-3 ${mode === "1v1" ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setMode("1v1")} aria-pressed={mode === "1v1"}>
            <div className="display">1v1 table</div>
            <div className="text-[11px] text-muted">Score to win</div>
          </button>
        </div>
        {mode === "group" ? (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Stepper label="Max players" value={maxPlayers} min={2} max={8} onChange={setMaxPlayers} />
            <Stepper label="Rounds" value={rounds} min={1} max={10} onChange={setRounds} />
          </div>
        ) : (
          <div className="mt-3">
            <Stepper label="First to" value={scoreTarget} min={1} max={10} onChange={setScoreTarget} />
          </div>
        )}
        <label className="mt-3 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>Number reservation auction</span>
          <input type="checkbox" checked={auction} onChange={(e) => setAuction(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        <label className="mt-2 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>Public room (shows on home)</span>
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        {error && <p className="mt-2 text-sm text-coral">{error}</p>}
        <button className="btn btn-yellow mt-4 w-full" onClick={create}>
          Create room
        </button>
      </section>
    </Shell>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="rounded-xl bg-ink-soft p-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="flex items-center justify-between">
        <button className="btn btn-ghost !min-h-8 !px-3" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Decrease ${label}`}>
          −
        </button>
        <span className="display text-xl">{value}</span>
        <button className="btn btn-ghost !min-h-8 !px-3" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`Increase ${label}`}>
          +
        </button>
      </div>
    </div>
  );
}

function RoomLobby({ code }: { code: string }) {
  const router = useRouter();
  const me = useSession((s) => s.player);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!me) return;
    let active = true;
    const load = async () => {
      try {
        const r = await api.room(code);
        if (!active) return;
        if (!r.players.some((p) => p.playerId === me.id) && r.status === "Open") {
          setRoom(await api.joinRoom(code));
          return;
        }
        setRoom(r);
        if (r.matchId && r.status === "InMatch") router.replace(`/match/${r.matchId}`);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Room not found.");
      }
    };
    load();
    const id = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [code, me, router]);

  const isHost = room?.hostId === me?.id;

  async function share() {
    const url = `${window.location.origin}/room/${code}`;
    try {
      if (navigator.share) await navigator.share({ title: "Abeg join room", text: `Join my After Round 1 room: ${code}`, url });
      else await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      /* cancelled */
    }
  }

  return (
    <Shell>
      <TopBar title={room?.name ?? "Room"} back="/" />
      {room && (
        <>
          <section className="card p-4 text-center">
            <p className="text-[11px] uppercase tracking-[0.3em] text-muted">Room code</p>
            <p className="display text-4xl tracking-[0.3em] text-yellow">{room.code}</p>
            <p className="text-xs text-muted">
              {room.mode === "Group" ? `Group · ${room.rounds} rounds` : `1v1 · first to ${room.scoreTarget}`} · {room.auctionEnabled ? "auction on" : "no auction"} · {room.players.length}/{room.maxPlayers}
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-1">
              {room.ruleChips.map((c) => (
                <span key={c} className="chip">
                  {c}
                </span>
              ))}
            </div>
            <button className="btn btn-ghost mt-3 w-full" onClick={share}>
              📤 {copied ? "Copied!" : "Abeg join room — share link"}
            </button>
          </section>
          <ul className="mt-3 grid grid-cols-2 gap-2">
            {room.players.map((p) => (
              <li key={p.playerId} className="card flex items-center gap-2 p-2">
                <Avatar id={p.avatarId} name={p.displayName} size={36} bot={p.isBot} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">
                    {p.displayName} {p.playerId === me?.id ? "(you)" : ""}
                  </div>
                  <div className="text-[11px] text-muted">{p.isHost ? "Host" : p.isBot ? `Computer · ${p.difficulty}` : "Player"}</div>
                </div>
              </li>
            ))}
            {Array.from({ length: Math.max(0, room.maxPlayers - room.players.length) }).map((_, i) => (
              <li key={`empty-${i}`} className="card flex items-center justify-center border-dashed p-2 text-xs text-muted">
                Waiting for a player…
              </li>
            ))}
          </ul>
          {isHost && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {["Chill", "Sharp", "Oga"].map((d) => (
                <button key={d} className="btn btn-ghost text-xs" disabled={room.players.length >= room.maxPlayers} onClick={() => api.addBot(code, d).then(setRoom).catch((e) => setError(e.message))}>
                  + 🤖 {d}
                </button>
              ))}
            </div>
          )}
          {error && <p className="mt-2 text-sm text-coral">{error}</p>}
          {isHost ? (
            <button className="btn btn-primary mt-4 w-full" disabled={room.players.length < 2} onClick={() => api.startRoom(code).then((env) => router.replace(`/match/${env.match.matchId}`)).catch((e) => setError(e.message))}>
              ▶ Start match {room.players.length < 2 ? "(need 2+ players)" : ""}
            </button>
          ) : (
            <p className="mt-4 text-center text-sm text-muted">Waiting for the host to start…</p>
          )}
          <button className="btn btn-ghost mt-2 w-full" onClick={() => api.leaveRoom(code).then(() => router.push("/"))}>
            Leave room
          </button>
        </>
      )}
      {!room && <p className="text-sm text-muted">{error ?? "Loading room…"}</p>}
    </Shell>
  );
}
