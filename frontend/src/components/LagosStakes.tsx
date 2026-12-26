"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useBusy } from "@/lib/busy";
import { fmtMoney } from "@/lib/format";
import { sfx } from "@/lib/sound";
import { matchErrorMessage, matchesClosed, vatarCode, vatarMatches, type VatarMatch } from "@/lib/vatar";
import { worldTable } from "@/lib/world-table";

/**
 * Matches through a Vatar world (inside its frame only): with friends by a code, or paired with somebody there; as a friendly, or for
 * the world's game money. Its own sheet takes the stake and it holds the pot; when the table fills we play the match here, and the
 * world pays the winner the pot less its 5% (a draw gives every stake back). Hidden until our server and the world both have them on.
 */
export function LagosStakes() {
  const router = useRouter();
  const [config, setConfig] = useState<{ enabled: boolean; stakes: number[]; seats: number[] } | null>(null);
  const [match, setMatch] = useState<VatarMatch | null>(null);
  const [stake, setStake] = useState<number | null>(null);
  const [seats, setSeats] = useState(2);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The world has matches on for this game: not known before it has answered. */
  const [offered, setOffered] = useState(false);
  /** Friendlies only: stakes aren't switched on there yet. */
  const [friendlies, setFriendlies] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busy, run] = useBusy();
  // The table is full: play it here (every player's game asks; all get the same match of ours).
  const [table] = useState(() =>
    worldTable({
      play: api.playVatarMatch,
      starting: setStarting,
      seated: (matchId) => {
        sfx("open");
        router.push(`/match/${matchId}`);
      },
      failed: setError,
    }),
  );

  useEffect(() => {
    api
      .vatarStakes()
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);

  // The match in progress (after a reload too), and every change to it.
  useEffect(() => {
    if (!config?.enabled) return;
    let off: (() => void) | undefined;
    let alive = true;
    vatarMatches()
      .then(async (m) => {
        off = m.onUpdate((next) => alive && setMatch(next));
        const current = await m.current();
        if (!alive) return;
        setMatch(current);
        setOffered(true);
      })
      .catch((e) => alive && setOffered(!matchesClosed(e)));
    return () => {
      alive = false;
      off?.();
    };
  }, [config?.enabled]);

  useEffect(() => table.tell(match), [table, match]);
  useEffect(() => table.stop, [table]);

  if (!config?.enabled || !offered) return null;
  const chosen = friendlies ? 0 : (stake ?? 0);
  const open = match && match.status === "open" ? match : null;

  const again = () => {
    setError(null);
    table.stop();
    table.tell(match);
  };

  const act = (fn: (m: Awaited<ReturnType<typeof vatarMatches>>) => Promise<VatarMatch | unknown>) =>
    run(async () => {
      setError(null);
      try {
        const m = await vatarMatches();
        const next = await fn(m);
        if (next && typeof next === "object" && "id" in next) setMatch(next as VatarMatch);
      } catch (e) {
        if (vatarCode(e) === "friendly_only") setFriendlies(true);
        const msg = matchErrorMessage(e);
        if (msg) {
          sfx("error");
          setError(msg);
        }
      }
    });

  return (
    <section className="panel mt-4 p-4" aria-label="Matches with friends">
      <h2 className="heading text-center text-xl">
        🤝 Match with <span className="text-yellow">friends</span>
      </h2>
      <p className="mt-1 text-center text-xs font-bold text-muted">Create one and share its code, or be paired with somebody here.</p>

      {starting || match?.status === "playing" ? (
        error ? (
          <button className="btn3d sm mt-4 w-full" onClick={again}>
            Try again
          </button>
        ) : (
          <p className="mt-4 text-center font-black text-green-glow" role="status">
            Everyone&apos;s in. Setting the table…
          </p>
        )
      ) : open ? (
        <div className="mt-4 space-y-3 text-center">
          <p className="text-xs font-black uppercase tracking-widest text-muted">Your match code</p>
          <p className="title-3d digits text-4xl tracking-[0.3em]">{open.code}</p>
          <p className="text-sm font-bold">
            {open.stake > 0 ? `${fmtMoney(open.stake)} each` : "Friendly"} · {open.players.length}/{open.seats} players
          </p>
          <ul className="flex flex-wrap justify-center gap-1.5 text-xs font-bold">
            {open.players.map((p) => (
              <li key={p.id} className="chip">
                {p.name}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted" role="status">
            Share the code: the match starts when every seat is taken.
          </p>
          <button className="btn btn-ghost w-full" disabled={busy} aria-busy={busy} onClick={() => void act((m) => m.leave().then(() => setMatch(null)))}>
            {busy ? "Leaving…" : open.stake > 0 ? "Leave and get my stake back" : "Leave"}
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {!friendlies && (
            <div>
              <p className="mb-1 text-[11px] font-black uppercase tracking-widest text-muted">Stake each</p>
              <div className="grid grid-cols-5 gap-1.5">
                {config.stakes.map((s) => (
                  <button key={s} type="button" aria-pressed={chosen === s} onClick={() => setStake(s)} className={`rounded-xl py-2 text-sm font-black transition ${chosen === s ? "bg-yellow text-ink" : "bg-ink-deep/70 text-cream"}`}>
                    {s > 0 ? fmtMoney(s) : "None"}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {chosen > 0
                  ? "The world's game money, never real money. The winner takes the pot, less the world's 5%. A draw gives every stake back."
                  : "A friendly: nobody stakes anything."}
              </p>
            </div>
          )}
          <div>
            <p className="mb-1 text-[11px] font-black uppercase tracking-widest text-muted">Players</p>
            <div className="grid grid-cols-3 gap-1.5">
              {config.seats.map((n) => (
                <button key={n} type="button" aria-pressed={seats === n} onClick={() => setSeats(n)} className={`rounded-xl py-2 text-sm font-black transition ${seats === n ? "bg-green text-soft" : "bg-ink-deep/70 text-cream"}`}>
                  {n === 2 ? "1 v 1" : `${n} players`}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn3d sm yellow" disabled={busy} aria-busy={busy} onClick={() => void act((m) => m.create({ stake: chosen, seats }))}>
              Create match
            </button>
            <button className="btn3d sm" disabled={busy} aria-busy={busy} onClick={() => void act((m) => m.quick({ stake: chosen }))}>
              Quick match
            </button>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim().length === 6) void act((m) => m.join(code.trim().toUpperCase()));
            }}
          >
            <label className="sr-only" htmlFor="lagos-match-code">
              Match code
            </label>
            <input
              id="lagos-match-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6))}
              placeholder="Friend's code"
              autoCapitalize="characters"
              className="min-h-11 min-w-0 flex-1 rounded-xl bg-ink-deep px-3 text-center font-black uppercase tracking-[0.2em] text-soft"
            />
            <button type="submit" className="btn3d sm blue" disabled={busy || code.trim().length !== 6}>
              Join
            </button>
          </form>
        </div>
      )}
      {error && (
        <p className="mt-3 rounded-xl bg-coral/15 px-3 py-2 text-center text-sm font-bold text-coral" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
