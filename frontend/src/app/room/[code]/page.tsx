"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { powerLook } from "@/components/Powers";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { avatarSrc } from "@/lib/assets";
import { gameApi, loadCharacters } from "@/lib/game-api";
import { useSession } from "@/lib/session";
import { useInVatar } from "@/lib/vatar";
import type { CatalogItemView, PresenceView, RoomView } from "@/lib/types";

type SlapMode = "Off" | "Practice" | "Stakes";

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
  const [format, setFormat] = useState<"elimination" | "rounds">("elimination");
  // Inside Lagos Life rooms are friendly: no coin stakes (the server makes those duels practice anyway).
  const vatar = useInVatar();
  const [pickedSlap, setSlapDuel] = useState<SlapMode>("Stakes");
  const slapDuel: SlapMode = vatar && pickedSlap === "Stakes" ? "Practice" : pickedSlap;
  const [powers, setPowers] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    try {
      const room = await gameApi.createRoom({
        name: name || undefined,
        mode,
        maxPlayers,
        rounds: mode === "group" && format === "rounds" ? rounds : undefined,
        scoreTarget,
        auction,
        isPublic,
        format: mode === "group" ? format : undefined,
        slapDuel,
        powers,
      });
      router.replace(`/room/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the room.");
    }
  }

  return (
    <Shell hud>
      <TopBar title="Create Room" back="/" />
      <section className="card p-4">
        <label className="text-xs font-bold text-muted" htmlFor="name">
          Room name
        </label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ludo Evening Vibes" className="mt-1 w-full rounded-xl bg-ink-deep px-3 py-2 outline-none ring-green focus:ring-2" maxLength={40} />
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className={`card p-3 ${mode === "group" ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setMode("group")} aria-pressed={mode === "group"}>
            <div className="display">Group table</div>
            <div className="text-[11px] text-muted">2–8 players at one table</div>
          </button>
          <button className={`card p-3 ${mode === "1v1" ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setMode("1v1")} aria-pressed={mode === "1v1"}>
            <div className="display">1v1 table</div>
            <div className="text-[11px] text-muted">Score to win</div>
          </button>
        </div>
        {mode === "group" ? (
          <>
            <div className="mt-3">
              <span className="eyebrow">Format</span>
              <Segmented
                value={format}
                onChange={setFormat}
                options={[
                  ["elimination", "Elimination", "Hit your number, leave the table"],
                  ["rounds", "Fixed rounds", "Top score after the rounds"],
                ]}
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Stepper label="Max players" value={maxPlayers} min={2} max={8} onChange={setMaxPlayers} />
              {format === "rounds" ? (
                <Stepper label="Rounds" value={rounds} min={1} max={10} onChange={setRounds} />
              ) : (
                <div className="rounded-xl bg-ink-soft p-2">
                  <div className="text-[11px] text-muted">Board</div>
                  <div className="heading text-lg leading-tight">0–{maxPlayers * 5}</div>
                  <div className="text-[10px] text-muted">shrinks as players escape</div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="mt-3">
            <Stepper label="First to" value={scoreTarget} min={1} max={10} onChange={setScoreTarget} />
          </div>
        )}
        <div className="mt-3">
          <span className="eyebrow">Slap duel at the end</span>
          <Segmented
            value={slapDuel}
            onChange={setSlapDuel}
            options={[
              ["Off", "Off", "No slaps"],
              ["Practice", "Practice", "Slaps, no coins"],
              ...(vatar ? [] : ([["Stakes", "Stakes", "Loser pays the slapper"]] as [SlapMode, string, string][])),
            ]}
          />
          <p className="mt-1 px-1 text-[11px] text-muted">
            {vatar
              ? "The champion slaps every loser, last place first. Friendly only in Lagos Life: no coins change hands."
              : "The champion slaps every loser, last place first. Coins only move between two people, never with bots."}
          </p>
        </div>
        <label className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>
            Diabolical powers <span className="block text-[11px] text-muted">Casual only. Characters and hands bring them; every use is announced.</span>
          </span>
          <input type="checkbox" checked={powers} onChange={(e) => setPowers(e.target.checked)} className="h-5 w-5 shrink-0 accent-green" />
        </label>
        <label className="mt-3 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>Number reservation auction</span>
          <input type="checkbox" checked={auction} onChange={(e) => setAuction(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        <label className="mt-2 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>Public room (shows on home)</span>
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        {error && <p className="mt-2 text-sm text-coral">{error}</p>}
        <button className="btn3d yellow mt-4 w-full" onClick={create}>
          Create room
        </button>
      </section>
    </Shell>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string, string][] }) {
  return (
    <div className={`mt-1 grid gap-1.5 rounded-2xl bg-ink-deep/70 p-1.5 shadow-[inset_0_2px_4px_rgba(0,0,0,.6)]`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup">
      {options.map(([v, label, sub]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          data-sfx="select"
          onClick={() => onChange(v)}
          className={`rounded-xl px-1.5 py-2 text-center transition ${value === v ? "bg-gradient-to-b from-green-glow to-green text-ink shadow-[inset_0_2px_0_rgba(255,255,255,.4),0_3px_0_#075c40]" : "text-cream/80"}`}
        >
          <span className="heading block text-[0.95rem] leading-tight">{label}</span>
          <span className={`block text-[10px] font-bold leading-tight ${value === v ? "text-ink/75" : "text-muted"}`}>{sub}</span>
        </button>
      ))}
    </div>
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
        <span className="title-3d text-xl">{value}</span>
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
  const [characters, setCharacters] = useState<CatalogItemView[]>([]);
  const [people, setPeople] = useState<PresenceView[]>([]);
  const [seating, setSeating] = useState<string | null>(null);
  const [invited, setInvited] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!me) return;
    loadCharacters()
      .then((list) => setCharacters(list.filter((c) => c.botDifficulty)))
      .catch(() => undefined);
    gameApi
      .directory({ take: 20 })
      .then((d) => setPeople(d.players))
      .catch(() => undefined);
  }, [me]);

  const seatedCharacters = new Set(room?.players.map((p) => p.characterId).filter(Boolean) ?? []);
  const humansOnline = people.filter((p) => !p.isBot && p.status !== "Offline" && !room?.players.some((x) => x.playerId === p.playerId)).slice(0, 6);
  const elimination = room?.format === "Elimination";

  async function seat(c: CatalogItemView) {
    if (!room) return;
    setSeating(c.id);
    setError(null);
    try {
      setRoom(await gameApi.addBot(room.code, { characterId: c.id, difficulty: c.botDifficulty ?? undefined }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not seat that character.");
    } finally {
      setSeating(null);
    }
  }

  async function invite(p: PresenceView) {
    if (!room) return;
    try {
      await gameApi.invite({ toPlayerId: p.playerId, kind: "room", roomCode: room.code });
      setInvited((s) => new Set(s).add(p.playerId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the invite.");
    }
  }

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
    <Shell hud>
      <TopBar title={room?.name ?? "Room"} back="/" />
      {room && (
        <>
          <section className="card p-4 text-center">
            <p className="text-[11px] uppercase tracking-[0.3em] text-muted">Room code</p>
            <p className="title-3d text-4xl tracking-[0.3em] text-yellow">{room.code}</p>
            <p className="text-xs text-muted">
              {room.mode === "Group" ? (elimination ? `Elimination · board ${room.targetMin ?? 0}–${room.targetMax ?? room.players.length * 5}` : `Group · ${room.rounds} rounds`) : `1v1 · first to ${room.scoreTarget}`} · {room.auctionEnabled ? "auction on" : "no auction"} · {room.players.length}/
              {room.maxPlayers}
              {room.slapDuel && room.slapDuel !== "Off" ? ` · slap duel ${room.slapDuel.toLowerCase()}` : ""}
              {room.powers ? " · powers on" : ""}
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
                  <div className="text-[11px] text-muted">
                    {p.isHost ? "Host" : p.isBot ? `Character · ${p.difficulty ?? "bot"}` : "Player"}
                    {!p.isBot && (p.online === false ? <span className="font-black text-coral"> · away</span> : <span className="font-black text-green-glow"> · online</span>)}
                  </div>
                </div>
              </li>
            ))}
            {Array.from({ length: Math.max(0, room.maxPlayers - room.players.length) }).map((_, i) => (
              <li key={`empty-${i}`} className="card flex items-center justify-center border-dashed p-2 text-xs text-muted">
                Waiting for a player…
              </li>
            ))}
          </ul>
          {isHost && room.status === "Open" && (
            <section className="panel mt-3 p-3" aria-label="Seat a character">
              <div className="flex items-baseline justify-between">
                <h2 className="eyebrow">Seat a character</h2>
                <span className="text-[10px] font-bold text-muted">Bots play as these characters</span>
              </div>
              <ul className="scrollbar-none -mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
                {characters.map((c) => {
                  const taken = seatedCharacters.has(c.id);
                  return (
                    <li key={c.id} className="shrink-0">
                      <button
                        data-test="add-bot"
                        className={`relative flex w-[5.6rem] flex-col items-center rounded-2xl px-1 pb-2 pt-1.5 text-center transition ${taken ? "bg-green/25 shadow-[0_0_0_2px_#2ed38f]" : "wood-tile active:brightness-90"} disabled:opacity-60`}
                        disabled={taken || seating !== null || room.players.length >= room.maxPlayers}
                        onClick={() => seat(c)}
                        aria-label={`Seat ${c.name}, ${c.botDifficulty}`}
                      >
                        <img src={avatarSrc(c.assetUrl ?? "avatar-bot", true)} alt="" className="h-14 w-14 rounded-full object-cover shadow-[0_0_0_2px_rgba(255,255,255,.25)]" />
                        <span className="mt-1 line-clamp-1 text-[11px] font-black leading-tight">{c.name}</span>
                        <span className="text-[9px] font-black uppercase tracking-wider text-yellow">{c.botDifficulty}</span>
                        {c.powers.length > 0 && (
                          <span className="absolute right-1 top-1 rounded-full bg-[#2a0b5c] px-1 text-[10px] leading-4 shadow-[0_0_0_1px_#c79bff]" title={c.powers.map((p) => p.name).join(", ")}>
                            {c.powers.map((p) => powerLook(p.kind).icon).join("")}
                          </span>
                        )}
                        <span className="mt-0.5 text-[10px] font-black text-green-glow">{taken ? "Seated" : seating === c.id ? "…" : "+ Seat"}</span>
                      </button>
                    </li>
                  );
                })}
                {characters.length === 0 &&
                  ["Chill", "Sharp", "Oga"].map((d) => (
                    <li key={d}>
                      <button className="btn btn-ghost text-xs" disabled={room.players.length >= room.maxPlayers} onClick={() => gameApi.addBot(code, { difficulty: d }).then(setRoom).catch((e) => setError(e.message))}>
                        + 🤖 {d}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          )}
          {room.status === "Open" && humansOnline.length > 0 && (
            <section className="panel flat mt-3 p-3" aria-label="Invite players">
              <h2 className="eyebrow">Invite people online</h2>
              <ul className="mt-2 space-y-1.5">
                {humansOnline.map((p) => (
                  <li key={p.playerId} className="flex items-center gap-2">
                    <Avatar id={p.avatarId} name={p.displayName} size={30} />
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{p.displayName}</span>
                    <button className="btn3d blue sm !min-h-9 !text-sm" disabled={invited.has(p.playerId)} onClick={() => invite(p)}>
                      {invited.has(p.playerId) ? "Invited" : "Invite"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {error && <p className="mt-2 text-sm text-coral">{error}</p>}
          {isHost ? (
            <button className="btn3d mt-4 w-full" disabled={room.players.length < 2} onClick={() => api.startRoom(code).then((env) => router.replace(`/match/${env.match.matchId}`)).catch((e) => setError(e.message))}>
              ▶ Start match {room.players.length < 2 ? "(need 2+ players)" : ""}
            </button>
          ) : null}
          {isHost && room.players.some((p) => !p.isBot && p.online === false) ? (
            <p className="mt-2 text-center text-xs font-bold text-coral">Players marked away aren&apos;t in the game right now. They&apos;ll be taken off the table when you start.</p>
          ) : null}
          {!isHost && <p className="mt-4 text-center text-sm text-muted">Waiting for the host to start… Keep this screen open: players who are away when the match starts are left out.</p>}
          <button className="btn btn-ghost mt-2 w-full" onClick={() => api.leaveRoom(code).then(() => router.push("/"))}>
            Leave room
          </button>
        </>
      )}
      {!room && <p className="text-sm text-muted">{error ?? "Loading room…"}</p>}
    </Shell>
  );
}
