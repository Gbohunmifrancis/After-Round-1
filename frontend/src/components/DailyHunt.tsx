"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Confetti } from "./Confetti";
import { refreshBalance } from "@/lib/api";
import { API_URL, authFetch } from "@/lib/http";
import { useIsGuest, useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";

export interface PuzzleClue {
  index: number;
  page: string;
  x: number;
  y: number;
  found: boolean;
  digit?: number | null;
  hint: string;
}

export interface PuzzleView {
  day: string;
  clues: PuzzleClue[];
  riddle: string;
  riddleSolved: boolean;
  codeSolved: boolean;
  codeLength: number;
  prizeItemId?: string | null;
  prizeName?: string | null;
  prizeArt?: string | null;
  coinsPerCowrie: number;
  riddleCoins: number;
  codeCoins: number;
  nextDayAt: string;
}

interface PuzzleClaim {
  ok: boolean;
  message: string;
  coins: number;
  item?: { name: string } | null;
  puzzle: PuzzleView;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(`${API_URL}/api/v1${path}`, {
    ...init,
    headers: { "content-type": "application/json" },
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(
      (body as { message?: string } | null)?.message ?? "Something went wrong.",
    );
  return body as T;
}

// One shared copy of today's hunt for every page (the cowrie on a page and the panel on home stay in step).
let current: PuzzleView | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (p: PuzzleView) => {
  current = p;
  listeners.forEach((l) => l());
};
function load(force = false) {
  if (loading && !force) return loading;
  loading = call<PuzzleView>("/puzzles/today")
    .then(publish)
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

function usePuzzle(enabled: boolean) {
  const p = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => null,
  );
  useEffect(() => {
    if (
      enabled &&
      (!current || current.day !== new Date().toISOString().slice(0, 10))
    )
      void load();
  }, [enabled]);
  return p;
}

/** Which page a route is, in the hunt's words. */
function pageOf(pathname: string): string | null {
  if (pathname === "/") return "home";
  const first = pathname.split("/")[1];
  return ["shop", "players", "leaderboard", "story", "profile"].includes(first)
    ? first
    : null;
}

/**
 * A hidden cowrie: on whichever page today's hunt hid one, a small cowrie sits half-camouflaged at its spot. Tapping it claims its
 * digit (and a few coins). Mounted once in the app shell, so every page can hold one.
 */
export function HiddenCowrie() {
  const pathname = usePathname();
  const guest = useIsGuest();
  const signedIn = useSession((s) => !!s.player);
  const puzzle = usePuzzle(signedIn && !guest);
  const [toast, setToast] = useState<string | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const page = pageOf(pathname);
  const clue = page
    ? puzzle?.clues.find((c) => c.page === page && !c.found)
    : undefined;

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  if ((!clue && !toast) || guest) return null;

  async function claim() {
    if (!clue || !page) return;
    try {
      const r = await call<PuzzleClaim>("/puzzles/cowrie", {
        method: "POST",
        body: JSON.stringify({ index: clue.index, page }),
      });
      publish(r.puzzle);
      sfx(r.ok ? "coins" : "notify");
      if (r.ok) setBurst(Date.now());
      setToast(r.message);
      refreshBalance().catch(() => undefined);
    } catch (e) {
      setToast(e instanceof Error ? e.message : "The cowrie rolled away.");
    }
  }

  return (
    <>
      <Confetti fireKey={burst} count={40} />
      {clue && (
        <button
          onClick={claim}
          aria-label="A hidden cowrie"
          className="fixed z-(--z-float) h-9 w-9 rounded-full opacity-70 transition hover:scale-125 hover:opacity-100"
          // Within the app's column (it's centred and at most 28rem wide on big screens).
          style={{
            left: `calc(50% + ${clue.x - 0.5} * min(100%, 28rem))`,
            top: `${clue.y * 100}%`,
          }}
        >
          <span
            className="anim-float block text-2xl drop-shadow-[0_0_6px_rgba(255,236,160,.8)]"
            aria-hidden
          >
            🐚
          </span>
        </button>
      )}
      {toast && (
        <div
          role="status"
          className="anim-pop fixed inset-x-0 bottom-28 z-(--z-toast) mx-auto w-fit max-w-[90%] rounded-xl bg-yellow px-4 py-2 text-center text-sm font-black text-ink shadow-lg"
        >
          {toast}
        </div>
      )}
    </>
  );
}

/** Today's hunt on the home page: the cowries' hints and digits found so far, the code to crack, and the riddle. */
export function DailyHunt() {
  const guest = useIsGuest();
  const signedIn = useSession((s) => !!s.player);
  const puzzle = usePuzzle(signedIn && !guest);
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [burst, setBurst] = useState<number | null>(null);
  // The result line stays a few seconds (so the last solve is celebrated before the hunt leaves the home screen).
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4500);
    return () => clearTimeout(t);
  }, [msg]);

  if (!signedIn) return null;
  if (guest)
    return (
      <section
        id="hunt"
        className="panel flat mt-5 p-3 text-sm font-bold text-cream/80"
      >
        🐚 Every day, cowries hide around the app with free coins and prizes.
        Create a free account to join the hunt.
      </section>
    );
  // Done for the day: the hunt leaves the home screen until tomorrow's cowries hide.
  if (!puzzle || (puzzle.codeSolved && puzzle.riddleSolved && !msg)) return null;

  const found = puzzle.clues.filter((c) => c.found).length;
  async function submit(kind: "code" | "riddle") {
    setBusy(true);
    setMsg(null);
    try {
      const r = await call<PuzzleClaim>(`/puzzles/${kind}`, {
        method: "POST",
        body: JSON.stringify({ answer: kind === "code" ? code : answer }),
      });
      publish(r.puzzle);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) {
        sfx("chest");
        setBurst(Date.now());
        refreshBalance().catch(() => undefined);
      } else sfx("error");
    } catch (e) {
      sfx("error");
      setMsg({
        ok: false,
        text: e instanceof Error ? e.message : "Try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="hunt" className="panel flat mt-5 p-3" aria-label="Daily hunt">
      <Confetti fireKey={burst} count={70} />
      <div className="flex items-center justify-between">
        <h2 className="heading text-lg tracking-wide">🐚 DAILY HUNT</h2>
        <span className="chip !py-0.5">
          {puzzle.codeSolved
            ? "Code cracked ✓"
            : `${found}/${puzzle.clues.length} cowries`}
        </span>
      </div>
      {!puzzle.codeSolved && (
        <>
          <p className="mt-1 text-xs font-bold text-muted">
            Cowries hide on different pages today. Each one is worth{" "}
            {puzzle.coinsPerCowrie} coins and a digit; read the digits in order
            to crack the code.
          </p>
          <ol className="mt-2 grid grid-cols-4 gap-1.5">
            {puzzle.clues.map((c) => (
              <li
                key={c.index}
                className={`flex flex-col items-center rounded-xl px-1 py-1.5 text-center ${c.found ? "bg-green/25" : "bg-ink-deep/70"}`}
                title={c.hint}
              >
                <span className="title-3d digits gold text-2xl leading-none">
                  {c.found ? c.digit : "?"}
                </span>
                <span className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-cream/70">
                  {c.found ? "found" : `clue ${c.index + 1}`}
                </span>
              </li>
            ))}
          </ol>
          <ul className="mt-2 space-y-0.5">
            {puzzle.clues
              .filter((c) => !c.found)
              .map((c) => (
                <li
                  key={c.index}
                  className="text-[11px] font-bold text-cream/80"
                >
                  <span className="text-yellow">Clue {c.index + 1}:</span>{" "}
                  {c.hint}
                </li>
              ))}
          </ul>

          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit("code");
            }}
          >
            <input
              className="field !h-11 flex-1 text-center font-[family-name:var(--font-heading)] text-xl tracking-[0.4em]"
              value={code}
              onChange={(e) =>
                setCode(
                  e.target.value.replace(/\D/g, "").slice(0, puzzle.codeLength),
                )
              }
              inputMode="numeric"
              placeholder="????"
              aria-label="Today's code"
            />
            <button
              className="btn3d sm yellow"
              disabled={busy || code.length !== puzzle.codeLength}
            >
              Crack it
            </button>
          </form>
        </>
      )}
      {!puzzle.riddleSolved && (
        <div className="mt-3 rounded-xl bg-ink-deep/60 p-2.5">
          <div className="text-[10px] font-black uppercase tracking-[0.2em] text-yellow">
            Riddle of the day · +{puzzle.riddleCoins} coins
          </div>
          <p className="mt-0.5 text-sm font-bold text-cream">{puzzle.riddle}</p>
          {
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submit("riddle");
              }}
            >
              <input
                className="field !h-10 flex-1"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="Your answer"
                maxLength={60}
                aria-label="Riddle answer"
              />
              <button
                className="btn3d sm"
                disabled={busy || answer.trim().length < 2}
              >
                Answer
              </button>
            </form>
          }
        </div>
      )}
      {msg && (
        <p
          className={`mt-2 text-xs font-black ${msg.ok ? "text-green-glow" : "text-coral"}`}
        >
          {msg.text}
        </p>
      )}
      <p className="mt-2 text-[10px] font-bold text-muted">
        Prizes are coins and Common or Rare items. New cowries hide every day at
        midnight (Lagos time).
      </p>
    </section>
  );
}
