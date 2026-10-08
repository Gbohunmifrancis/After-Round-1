import { useEffect, useState } from "react";
import { gameApi } from "@/shared/game-api";
import type { UsernameCheck } from "@/shared/types";

/** The web's username helpers (components/Username.tsx): shape rules, the live availability check and the hint line. */

export const cleanUsername = (raw: string) => raw.trim().replace(/^@/, "").toLowerCase();
export const usernameShapeOk = (name: string) => /^[a-z0-9_]{3,20}$/.test(name);

/** Guest copy shared with the web (components/Guest.tsx). */
export const GUEST_DISCLAIMER = "Playing as a guest: your coins, progress and items live only on this device and will be lost unless you sign up.";
export const GUEST_CARRY_OVER = "Your coins and progress come with you.";

export function useUsernameCheck(raw: string, enabled = true): UsernameCheck | null {
  const name = cleanUsername(raw);
  const shapeOk = usernameShapeOk(name);
  const [check, setCheck] = useState<UsernameCheck | null>(null);
  useEffect(() => {
    if (!enabled || !shapeOk) return;
    let alive = true;
    const id = setTimeout(() => {
      gameApi
        .checkUsername(name)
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
export function usernameHint(raw: string, check: UsernameCheck | null, opts: { signup?: boolean } = {}): { text: string; tone: "muted" | "good" | "bad" | "gold" } {
  const name = cleanUsername(raw);
  if (!raw) return { text: "Your player tag on leaderboards and challenges.", tone: "muted" };
  if (!usernameShapeOk(name)) return { text: "3–20 letters, numbers or underscores.", tone: "bad" };
  if (!check) return { text: "Checking…", tone: "muted" };
  if (check.available) return { text: "Nice! It's yours if you want it.", tone: "good" };
  if (check.code === "USERNAME_PREMIUM")
    return {
      text: opts.signup
        ? `Premium name · ${check.priceGameCoins?.toLocaleString() ?? "?"} coins. Sign up with another name, then buy @${name} from your profile.`
        : `Premium name · ${check.priceGameCoins?.toLocaleString() ?? "?"} coins.`,
      tone: "gold",
    };
  if (check.code === "USERNAME_RESERVED") return { text: "That name is reserved. Try another one.", tone: "bad" };
  return { text: check.message || "That one's taken. Try another.", tone: "bad" };
}

