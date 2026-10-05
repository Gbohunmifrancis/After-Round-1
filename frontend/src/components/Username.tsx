"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { ApiError, refreshBalance } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { PremiumUsername, UsernameCheck } from "@/lib/types";

export const cleanUsername = (raw: string) => raw.trim().replace(/^@/, "").toLowerCase();

/**
 * Backend quirk: an anonymous check of an unowned reserved name compares owner null with caller null and answers
 * "available" (with its class). A free name has no class, so a classed "available" without a session is re-read
 * as reserved (System) or premium (with its price from the premium list).
 */
async function checkUsername(name: string): Promise<UsernameCheck> {
  const r = await gameApi.checkUsername(name);
  if (!r.available || !r.class || useSession.getState().token) return r;
  if (r.class === "System") return { ...r, available: false, code: "USERNAME_RESERVED", message: "That name is reserved." };
  const sale = await gameApi.premiumUsernames(r.username).catch(() => [] as PremiumUsername[]);
  const hit = sale.find((x) => x.name.toLowerCase() === r.username.toLowerCase());
  return { ...r, available: false, code: hit ? "USERNAME_PREMIUM" : "USERNAME_RESERVED", message: hit ? "Premium username." : "That name is reserved.", priceGameCoins: hit?.priceGameCoins ?? null };
}
export const usernameShapeOk = (u: string) => /^[a-z0-9_]{3,20}$/.test(u);

/**
 * Live username check against GET /usernames/check (debounced): unique (look-alikes count as taken), system names
 * reserved, game words and celebrity names premium (buyable with coins by registered players).
 * Returns the check for the current name, or null while typing / checking.
 */
export function useUsernameCheck(raw: string, enabled = true): UsernameCheck | null {
  const name = cleanUsername(raw);
  const shapeOk = usernameShapeOk(name);
  const [check, setCheck] = useState<UsernameCheck | null>(null);
  useEffect(() => {
    if (!enabled || !shapeOk) return;
    let alive = true;
    const id = setTimeout(() => {
      checkUsername(name)
        .then((r) => alive && setCheck(r))
        .catch(() => undefined);
    }, 350);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [name, shapeOk, enabled]);
  return check && check.username.toLowerCase() === name ? check : null;
}

/** Hint line + tone for a username field. */
export function usernameHint(raw: string, check: UsernameCheck | null, opts: { guest?: boolean } = {}): { text: string; tone: "muted" | "good" | "bad" | "gold" } {
  const name = cleanUsername(raw);
  if (!raw) return { text: "Your player tag on leaderboards and challenges.", tone: "muted" };
  if (!usernameShapeOk(name)) return { text: "3–20 letters, numbers or underscores.", tone: "bad" };
  if (!check) return { text: "Checking…", tone: "muted" };
  if (check.available) return { text: "Nice! It's yours if you want it.", tone: "good" };
  if (check.code === "USERNAME_PREMIUM")
    return {
      text: opts.guest
        ? `Premium name · ${check.priceGameCoins?.toLocaleString() ?? "?"} coins. Sign up with another name, then buy @${name} from your profile.`
        : `Premium name · ${check.priceGameCoins?.toLocaleString() ?? "?"} coins.`,
      tone: "gold",
    };
  if (check.code === "USERNAME_RESERVED") return { text: "That name is reserved. Try another one.", tone: "bad" };
  return { text: check.message || "That one's taken. Try another.", tone: "bad" };
}

/** Profile: your @username, and buying a premium name with Game Coins. */
export function UsernameCard() {
  const player = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const setPlayer = useSession((s) => s.setPlayer);
  const [draft, setDraft] = useState("");
  const [premium, setPremium] = useState<PremiumUsername[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = useUsernameCheck(draft, !!draft);
  const guest = !!player?.isGuest;
  const coins = balance?.gameCoinsAvailable ?? 0;
  const hint = usernameHint(draft, check, { guest });
  const price = check?.code === "USERNAME_PREMIUM" ? (check.priceGameCoins ?? 0) : null;

  useEffect(() => {
    gameApi
      .premiumUsernames()
      .then((list) => setPremium(list.slice(0, 12)))
      .catch(() => undefined);
  }, []);

  async function buy() {
    if (!check || price === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await gameApi.buyPremiumUsername(check.username);
      sfx("purchase");
      if (player) setPlayer({ ...player, username: r.username });
      setDone(r.message || `@${r.username} is yours.`);
      setDraft("");
      await refreshBalance().catch(() => undefined);
      setPremium((l) => l.filter((x) => x.name.toLowerCase() !== r.username.toLowerCase()));
    } catch (e) {
      sfx("error");
      setError(e instanceof ApiError ? e.message : "Could not buy that name.");
    } finally {
      setBusy(false);
    }
  }

  if (!player) return null;
  const tone = { muted: "text-muted", good: "text-green-glow", bad: "text-coral", gold: "text-yellow" }[hint.tone];

  return (
    <section className="panel mt-4 p-4" aria-label="Username">
      <div className="flex items-center justify-between">
        <h2 className="eyebrow">Username</h2>
        <span className="heading text-lg">{player.username ? `@${player.username}` : <span className="text-muted">Guest · no tag yet</span>}</span>
      </div>
      <p className="mt-1 text-[11px] font-bold text-muted">Usernames are unique. Game words and famous names are premium: buy one with Game Coins and it replaces your tag.</p>
      <div className="relative mt-3">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
        <input
          className={`field !pl-9 ${draft && hint.tone === "bad" ? "invalid" : ""}`}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setDone(null);
            setError(null);
          }}
          placeholder="Look up a name"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={21}
          aria-label="Username to look up"
        />
        {check?.available && <Icon name="check" size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-green-glow" />}
      </div>
      {draft && <p className={`mt-1 text-xs font-semibold ${tone}`}>{check?.available && !guest ? "Free to take, but changing to a free name isn't open yet: premium names can be bought here." : hint.text}</p>}
      {price !== null &&
        (guest ? (
          <Link href="/login?next=/profile" className="btn3d yellow mt-3 w-full">
            <Icon name="shield" size={20} /> Create an account to buy it
          </Link>
        ) : (
          <button className="btn3d yellow mt-3 w-full !h-auto flex-col !py-2.5" onClick={buy} disabled={busy || coins < price} data-sfx="none">
            <span className="flex items-center gap-2">
              <i className="coin" style={{ ["--s" as string]: "1.3rem" }} /> {busy ? "Buying…" : `Buy @${check!.username} for ${price.toLocaleString()} coins`}
            </span>
            <span className="sub">{coins < price ? `You have ${coins.toLocaleString()} · ${(price - coins).toLocaleString()} more needed` : "It replaces your current tag"}</span>
          </button>
        ))}
      {done && <p className="mt-2 rounded-xl bg-green/20 px-3 py-2 text-sm font-black text-green-glow">{done}</p>}
      {error && <p className="mt-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral">{error}</p>}
      {premium.length > 0 && (
        <>
          <h3 className="eyebrow mt-4">Premium names for sale</h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {premium.map((n) => (
              <li key={n.name}>
                <button className="chip !py-1 hover:!border-yellow" onClick={() => setDraft(n.name)} data-sfx="select">
                  <span className="font-black">@{n.name}</span>
                  <span className="flex items-center gap-0.5 text-yellow">
                    <i className="coin" style={{ ["--s" as string]: "0.85rem" }} />
                    {n.priceGameCoins.toLocaleString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
