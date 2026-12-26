"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { powerLook } from "@/components/Powers";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { avatarSrc } from "@/lib/assets";
import { gameApi, loadCharacters } from "@/lib/game-api";
import { useBusy } from "@/lib/busy";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { mergePresence } from "@/components/Players";
import type { CatalogItemView, PresenceView, RoomView } from "@/lib/types";
import { useConfirm } from "@/components/ConfirmSheet";
import { inVatar, isPlaygama } from "@/lib/host";
import { useHosted } from "@/lib/hosted";
import { useInVatar } from "@/lib/vatar";

type SlapMode = "Off" | "Practice" | "Stakes";

/** The invite list follows who's online live (the lobby's presence pushes), and reloads now and then in case a push was missed. */
const PRESENCE: LobbyTopic[] = ["presence"];
const PEOPLE_RELOAD_MS = 20_000;

const INVITE_LOOK: Record<string, { label: string; className: string }> = {
  Pending: { label: "Invited · waiting…", className: "text-sky" },
  Accepted: { label: "Joined ✓", className: "text-green-glow" },
  Declined: { label: "Said not now", className: "text-coral" },
  NoAnswer: { label: "No answer", className: "text-muted" },
};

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
  // Shown inside another site slaps are never for coins (the server plays them as practice): no Stakes choice there.
  const hosted = useHosted();
  const [slapDuel, setSlapDuel] = useState<SlapMode>(() => (isPlaygama() || inVatar() ? "Practice" : "Stakes"));
  const [powers, setPowers] = useState(true);
  const [clock, setClock] = useState<"3" | "5" | "10">("5");
  const [error, setError] = useState<string | null>(null);
  const [creating, runCreate] = useBusy();

  const create = () =>
    runCreate(async () => {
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
        timeLimitMinutes: Number(clock) as 3 | 5 | 10,
      });
      router.replace(`/room/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the room.");
    }
    });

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
          <span className="eyebrow">Match clock</span>
          <Segmented
            value={clock}
            onChange={setClock}
            options={[
              ["3", "3 min", "Quick"],
              ["5", "5 min", "Standard"],
              ["10", "10 min", "Long"],
            ]}
          />
          <p className="mt-1 px-1 text-[11px] text-muted">When time runs out, whoever is ahead wins. Level at the top is a draw: the win prize is shared equally and nobody gets slapped.</p>
        </div>
        <div className="mt-3">
          <span className="eyebrow">Slap duel at the end</span>
          <Segmented
            value={slapDuel}
            onChange={setSlapDuel}
            options={[
              ["Off", "Off", "No slaps"],
              ["Practice", "Practice", "Slaps, no coins"],
              ...(hosted ? [] : [["Stakes", "Stakes", "Loser pays the slapper"] as [SlapMode, string, string]]),
            ]}
          />
          <p className="mt-1 px-1 text-[11px] text-muted">The champion slaps every loser, last place first. {hosted ? "No coins change hands." : "Coins only move between two people, never with bots."}</p>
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
        {error && (
          <p role="alert" className="mt-2 text-sm text-coral">
            {error}
          </p>
        )}
        <button className="btn3d yellow mt-4 w-full" onClick={create} disabled={creating} aria-busy={creating}>
          {creating ? "Creating…" : "Create room"}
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
  const vatar = useInVatar();
  const hosted = useHosted();
  const [room, setRoom] = useState<RoomView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // A room this player isn't in yet: shown first, joined only with an explicit tap (a link someone sends must not seat them at a
  // stakes table), and never re-joined by the poll after they leave.
  const [preview, setPreview] = useState<RoomView | null>(null);
  const leaving = useRef(false);
  const [joining, runJoin] = useBusy();
  const [starting, runStart] = useBusy();
  const [leavingNow, setLeavingNow] = useState(false);
  const [confirmSheet, askConfirm] = useConfirm();

  useEffect(() => {
    if (!me) return;
    let active = true;
    let loading = false;
    const load = async () => {
      if (loading || leaving.current) return;
      loading = true;
      try {
        const r = await api.room(code);
        if (!active || leaving.current) return;
        if (!r.players.some((p) => p.playerId === me.id)) {
          setRoom(null);
          setPreview(r);
          return;
        }
        setPreview(null);
        setRoom(r);
        if (r.matchId && r.status === "InMatch") router.replace(`/match/${r.matchId}`);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Room not found.");
      } finally {
        loading = false;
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
    const loadPeople = () =>
      gameApi
        .directory({ take: 30 })
        .then((d) => setPeople(d.players.filter((p) => !p.isBot && p.playerId !== me.id)))
        .catch(() => undefined);
    void loadPeople();
    const t = setInterval(loadPeople, PEOPLE_RELOAD_MS);
    return () => clearInterval(t);
  }, [me]);

  // Someone comes online (or finishes a game, or goes): the list changes at once.
  useLobbyEvents((type, payload) => {
    if (type !== "PresenceBatch") return;
    setPeople((cur) => {
      let list = cur;
      for (const p of [...(payload as PresenceBatch).players].reverse()) if (!p.isBot && p.playerId !== me?.id) list = mergePresence(list, p, false);
      return list;
    });
  }, PRESENCE);

  // The room hears what invitees said: a note when someone joins or says not now.
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const answers = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const list = room?.invites ?? [];
    const before = answers.current;
    answers.current = new Map(list.map((i) => [i.playerId, i.status]));
    if (!before) return;
    const changed = list.find((i) => before.get(i.playerId) === "Pending" && (i.status === "Accepted" || i.status === "Declined"));
    if (changed) queueMicrotask(() => setInviteNote(changed.status === "Accepted" ? `${changed.displayName} accepted and joined the room` : `${changed.displayName} declined the invite`));
  }, [room?.invites]);
  useEffect(() => {
    if (!inviteNote) return;
    const t = setTimeout(() => setInviteNote(null), 4500);
    return () => clearTimeout(t);
  }, [inviteNote]);

  const seatedCharacters = new Set(room?.players.map((p) => p.characterId).filter(Boolean) ?? []);
  const inviteOf = new Map((room?.invites ?? []).map((i) => [i.playerId, i]));
  // People online, free ones first; anyone in a game shows as such and can't be invited until they're done.
  const inGame = (p: PresenceView) => p.status === "InMatch" || p.status === "Spectating";
  const humansOnline = people
    .filter((p) => p.status !== "Offline" && !room?.players.some((x) => x.playerId === p.playerId))
    .sort((a, b) => Number(inGame(a)) - Number(inGame(b)))
    .slice(0, 8);
  // Invited people who aren't in the list above (they went offline, or said no): their answer still shows.
  const otherInvites = (room?.invites ?? []).filter((i) => i.status !== "Accepted" && !humansOnline.some((p) => p.playerId === i.playerId));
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
      setRoom(await api.room(room.code));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the invite.");
    }
  }

  async function share() {
    const url = `${window.location.origin}/room/${code}`;
    // Inside Playgama no links to the website: just the code, which friends type in on Play.
    const text = `Join my After Round 1 room: ${code}`;
    try {
      if (isPlaygama()) await navigator.clipboard.writeText(text);
      else if (navigator.share) await navigator.share({ title: "Abeg join room", text, url });
      else await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      /* cancelled */
    }
  }

  return (
    <Shell hud>
      {confirmSheet}
      <TopBar title={room?.name ?? "Room"} back="/" />
      {room && (
        <>
          <section className="card p-4 text-center">
            <p className="text-[11px] uppercase tracking-[0.3em] text-muted">Room code</p>
            <p className="title-3d text-4xl tracking-[0.3em] text-yellow">{room.code}</p>
            <p className="text-xs text-muted">
              {room.mode === "Group" ? (elimination ? `Elimination · board ${room.targetMin ?? 0}–${room.targetMax ?? room.players.length * 5}` : `Group · ${room.rounds} rounds`) : `1v1 · first to ${room.scoreTarget}`} · {room.auctionEnabled ? "auction on" : "no auction"} · {room.players.length}/
              {room.maxPlayers}
              {room.slapDuel && room.slapDuel !== "Off" ? ` · slap duel ${hosted ? "practice" : room.slapDuel.toLowerCase()}` : ""}
              {room.powers ? " · powers on" : ""}
              {room.timeLimitMinutes ? ` · ${room.timeLimitMinutes}-min clock` : ""}
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-1">
              {room.ruleChips.map((c) => (
                <span key={c} className="chip">
                  {c}
                </span>
              ))}
            </div>
            {/* A Vatar world's frame gives no share sheet or clipboard: friends type the code. */}
            {vatar ? (
              <p className="mt-3 text-xs font-bold text-cream/80">Give friends this code. They type it under Join with a code.</p>
            ) : (
              <button className="btn btn-ghost mt-3 w-full" onClick={share}>
                📤 {copied ? "Copied!" : "Abeg join room — share link"}
              </button>
            )}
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
                        className={`relative flex w-[5.6rem] flex-col items-center rounded-2xl px-1 pb-2 pt-1.5 text-center transition ${taken ? "bg-green/25 shadow-[0_0_0_2px_var(--color-green-glow)]" : "wood-tile active:brightness-90"} disabled:opacity-60`}
                        disabled={taken || seating !== null || room.players.length >= room.maxPlayers}
                        onClick={() => seat(c)}
                        aria-label={`Seat ${c.name}, ${c.botDifficulty}`}
                      >
                        <img src={avatarSrc(c.assetUrl ?? "avatar-bot", true)} alt="" className="h-14 w-14 rounded-full object-cover shadow-[0_0_0_2px_rgba(255,255,255,.25)]" />
                        <span className="mt-1 line-clamp-1 text-[11px] font-black leading-tight">{c.name}</span>
                        <span className="text-[10px] font-black uppercase tracking-wider text-yellow">{c.botDifficulty}</span>
                        {c.powers.length > 0 && (
                          <span className="absolute right-1 top-1 rounded-full bg-[#2a0b5c] px-1 text-[10px] leading-4 shadow-[0_0_0_1px_#c79bff]" title={c.powers.map((p) => p.name).join(", ")}>
                            {c.powers.map((p) => powerLook(p.kind).icon).join("")}
                          </span>
                        )}
                        <span className="mt-0.5 text-[10px] font-black text-green-glow">{taken ? "Seated" : seating === c.id ? "Seating…" : "+ Seat"}</span>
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
          {room.status === "Open" && (humansOnline.length > 0 || otherInvites.length > 0) && (
            <section className="panel flat mt-3 p-3" aria-label="Invite players">
              <h2 className="eyebrow">Invite people online</h2>
              <ul className="mt-2 space-y-1.5">
                {humansOnline.map((p) => {
                  const answer = inviteOf.get(p.playerId);
                  const look = answer ? INVITE_LOOK[answer.status] : null;
                  const busyElsewhere = inGame(p);
                  // A "no" or no answer can be asked again; a pending invite waits for its answer.
                  const pending = answer ? answer.status === "Pending" : invited.has(p.playerId);
                  const canInvite = !busyElsewhere && !pending;
                  return (
                    <li key={p.playerId} className="flex items-center gap-2">
                      <Avatar id={p.avatarId} name={p.displayName} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">{p.displayName}</span>
                        {busyElsewhere ? (
                          <span className="block truncate text-[11px] font-black text-yellow">
                            In a game{p.playingWith?.length ? ` with ${p.playingWith.map((x) => x.displayName).join(", ")}` : ""}
                          </span>
                        ) : look ? (
                          <span className={`block text-[11px] font-black ${look.className}`}>{look.label}</span>
                        ) : null}
                      </span>
                      {busyElsewhere ? (
                        <span className="chip !py-0.5 text-[11px]">In game</span>
                      ) : (
                        <button className="btn3d blue sm !min-h-9 !text-sm" disabled={!canInvite} onClick={() => invite(p)}>
                          {canInvite ? (answer ? "Ask again" : "Invite") : "Invited"}
                        </button>
                      )}
                    </li>
                  );
                })}
                {otherInvites.map((i) => (
                  <li key={i.playerId} className="flex items-center gap-2 opacity-80">
                    <Avatar id={i.avatarId} name={i.displayName} size={30} />
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{i.displayName}</span>
                    <span className={`text-[11px] font-black ${INVITE_LOOK[i.status]?.className ?? ""}`}>{INVITE_LOOK[i.status]?.label}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {inviteNote && (
            <p role="status" className="anim-pop mt-2 rounded-xl bg-green/25 px-3 py-2 text-center text-sm font-black text-green-glow">
              {inviteNote}
            </p>
          )}
          {error && (
          <p role="alert" className="mt-2 text-sm text-coral">
            {error}
          </p>
        )}
          {isHost ? (
            <button
              className="btn3d mt-4 w-full"
              disabled={room.players.length < 2 || starting}
              aria-busy={starting}
              onClick={() =>
                runStart(() =>
                  api
                    .startRoom(code)
                    .then((env) => router.replace(`/match/${env.match.matchId}`))
                    .catch((e) => setError(e.message)),
                )
              }
            >
              {starting ? "Starting…" : <>▶ Start match {room.players.length < 2 ? "(need 2+ players)" : ""}</>}
            </button>
          ) : null}
          {isHost && room.players.some((p) => !p.isBot && p.online === false) ? (
            <p className="mt-2 text-center text-xs font-bold text-coral">Players marked away aren&apos;t in the game right now. They&apos;ll be taken off the table when you start.</p>
          ) : null}
          {!isHost && <p className="mt-4 text-center text-sm text-muted">Waiting for the host to start… Keep this screen open: players who are away when the match starts are left out.</p>}
          <button
            className="btn btn-ghost mt-2 w-full"
            disabled={leavingNow}
            aria-busy={leavingNow}
            onClick={async () => {
              if (leaving.current) return;
              const sure = await askConfirm({
                title: "Leave the room?",
                message: "You can join again with the room code while it's open. The room closes when the last player leaves.",
                confirm: "Leave room",
                cancel: "Stay",
                destructive: true,
              });
              if (!sure || leaving.current) return;
              leaving.current = true; // stops the poll, so a late reply can't seat them again
              setLeavingNow(true);
              api
                .leaveRoom(code)
                .then(() => router.push("/"))
                .catch((e) => {
                  leaving.current = false;
                  setLeavingNow(false);
                  setError(e instanceof Error ? e.message : "Could not leave the room.");
                });
            }}
          >
            {leavingNow ? "Leaving…" : "Leave room"}
          </button>
        </>
      )}
      {!room && preview && (
        <section className="card p-4">
          <h2 className="text-lg font-extrabold">{preview.name}</h2>
          <p className="mt-1 text-sm text-muted">
            {preview.mode === "OneVsOne" ? "1 v 1" : `Up to ${preview.maxPlayers} players`} · {preview.players.length} seated
            {preview.slapDuel === "Stakes" && !hosted ? " · Slap duel for coins" : ""}
          </p>
          {preview.ruleChips.length > 0 && <p className="mt-2 text-xs text-muted">{preview.ruleChips.join(" · ")}</p>}
          {error && (
            <p role="alert" className="mt-2 text-sm text-coral">
              {error}
            </p>
          )}
          {preview.status === "Open" ? (
            <button
              className="btn3d yellow mt-4 w-full"
              disabled={joining}
              aria-busy={joining}
              onClick={() =>
                runJoin(async () => {
                  try {
                    setRoom(await api.joinRoom(code));
                    setPreview(null);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not join the room.");
                  }
                })
              }
            >
              {joining ? "Joining…" : "Join room"}
            </button>
          ) : (
            <p className="mt-3 text-sm text-muted">This room isn&apos;t taking players right now.</p>
          )}
          <button className="btn btn-ghost mt-2 w-full" onClick={() => router.push("/")}>
            Not now
          </button>
        </section>
      )}
      {!room && !preview && <p className="text-sm text-muted">{error ?? "Loading room…"}</p>}
    </Shell>
  );
}
