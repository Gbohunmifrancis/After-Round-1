"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { create } from "zustand";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { ApiError } from "@/lib/http";
import { sfx } from "@/lib/sound";
import { useIsGuest, useSession } from "@/lib/session";

/**
 * Guest play (no account). Guests play everything, but buying coins, shop items, premium usernames and auction bids need an account: the
 * server answers 403 ACCOUNT_REQUIRED and the UI shows the sign-up prompt below instead of an error. Guests not seen for 30 days are
 * deleted with their coins and progress, which is what the disclaimer says.
 */

export const GUEST_DISCLAIMER = "Playing as a guest: your coins, progress and items live only on this device and will be lost unless you sign up.";
export const GUEST_CARRY_OVER = "Your coins and progress come with you.";

/** True for the server's "you need an account for that" answer. */
export const isAccountRequired = (e: unknown) => e instanceof ApiError && e.code === "ACCOUNT_REQUIRED";

interface PromptState {
  /** What the guest tried to do, completing "Sign up to …" (null = closed). */
  reason: string | null;
  open: (reason: string) => void;
  close: () => void;
}

export const useSignUpPrompt = create<PromptState>()((set) => ({
  reason: null,
  open: (reason) => set({ reason }),
  close: () => set({ reason: null }),
}));

/** Opens the sign-up prompt ("Sign up to {reason}"). */
export function promptSignUp(reason: string): void {
  sfx("notify");
  useSignUpPrompt.getState().open(reason);
}

/** For catch blocks: shows the sign-up prompt for ACCOUNT_REQUIRED and returns true, else false (handle the error yourself). */
export function handleAccountRequired(e: unknown, reason: string): boolean {
  if (!isAccountRequired(e)) return false;
  promptSignUp(reason);
  return true;
}

/** Sign-up link that comes back to the current page afterwards. */
export function useSignUpHref() {
  const pathname = usePathname();
  return `/login?mode=create&next=${encodeURIComponent(pathname || "/")}`;
}

/** Rendered once by Shell: the friendly "sign up to …" sheet shown instead of an error at every blocked action. */
export function SignUpPrompt() {
  const reason = useSignUpPrompt((s) => s.reason);
  const close = useSignUpPrompt((s) => s.close);
  const coins = useSession((s) => s.balance?.gameCoinsAvailable ?? 0);
  const href = useSignUpHref();
  const router = useRouter();
  return (
    <Modal open={reason !== null} onClose={close} title={<span className="eyebrow">Guest mode</span>}>
      <div className="relative flex flex-col items-center text-center">
        <div className="rays absolute -top-12 h-56 w-56 opacity-70" aria-hidden />
        <span className="relative flex -space-x-3" aria-hidden>
          <i className="coin" style={{ ["--s" as string]: "2.6rem" }} />
          <i className="coin" style={{ ["--s" as string]: "2.6rem", animationDelay: "0.2s" }} />
        </span>
        <h2 className="title-3d gold relative mt-2 text-[1.9rem] leading-tight">Sign up to {reason}</h2>
        <p className="relative mt-2 text-sm font-bold text-cream/90">
          It&apos;s free and takes a minute. <span className="text-green-glow">{GUEST_CARRY_OVER}</span>
        </p>
        <p className="relative mt-3 flex items-center gap-2 rounded-xl bg-ink-deep/70 px-3 py-2 text-xs font-bold text-muted">
          <i className="coin" style={{ ["--s" as string]: "1.1rem" }} /> {coins.toLocaleString("en-NG")} coins waiting to be saved
        </p>
        <button
          className="btn3d relative mt-4 w-full"
          data-sfx="none"
          onClick={() => {
            close();
            router.push(href);
          }}
        >
          <Icon name="user" size={22} /> Sign up · keep my coins
        </button>
        <button className="relative mt-3 text-sm font-bold text-muted underline" onClick={close}>
          Keep playing as a guest
        </button>
      </div>
    </Modal>
  );
}

/** Small persistent reminder under the HUD. */
export function GuestChip() {
  const guest = useIsGuest();
  const href = useSignUpHref();
  if (!guest) return null;
  return (
    <Link href={href} className="chip anim-pop -mt-1 mb-2 w-full justify-between !border-yellow/60 !bg-ink-deep/80 !py-1.5 text-[11px]" aria-label="Guest. Sign up to keep your coins">
      <span className="flex min-w-0 items-center gap-1.5 font-black">
        <span className="rounded-full bg-yellow px-1.5 text-[9px] uppercase tracking-wider text-ink">Guest</span>
        <span className="truncate text-cream/90">Sign up to keep your coins</span>
      </span>
      <span className="shrink-0 font-black text-green-glow">Sign up ›</span>
    </Link>
  );
}

/** Profile: the guest's disclaimer, what they'd keep, and the way to sign up. */
export function GuestCard() {
  const guest = useIsGuest();
  const balance = useSession((s) => s.balance);
  const href = useSignUpHref();
  if (!guest) return null;
  return (
    <section className="panel mt-4 overflow-hidden p-4 !shadow-[0_0_0_2px_#f6c744,0_8px_0_rgba(0,0,0,.35)]" aria-label="Guest account">
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-yellow px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ink">Guest</span>
        <h2 className="heading text-lg">No account yet</h2>
      </div>
      <p className="mt-2 text-sm font-bold text-cream/90">{GUEST_DISCLAIMER}</p>
      <p className="mt-1 text-xs font-semibold text-muted">Guests can&apos;t buy coins, shop items or premium usernames, or bid in auctions, and don&apos;t appear on the public leaderboards. Guests inactive for 30 days are removed.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl bg-ink-deep/70 px-2 py-2">
          <div className="heading flex items-center justify-center gap-1 text-xl text-yellow">
            <i className="coin" style={{ ["--s" as string]: "1.2rem" }} /> {(balance?.gameCoinsAvailable ?? 0).toLocaleString("en-NG")}
          </div>
          <div className="text-[10px] font-black uppercase tracking-wider text-muted">Coins to keep</div>
        </div>
        <div className="rounded-xl bg-ink-deep/70 px-2 py-2">
          <div className="heading flex items-center justify-center gap-1 text-xl">
            <i className="star" style={{ ["--s" as string]: "1.1rem" }} /> {(balance?.roundPoints ?? 0).toLocaleString("en-NG")}
          </div>
          <div className="text-[10px] font-black uppercase tracking-wider text-muted">Round Points</div>
        </div>
      </div>
      <Link href={href} className="btn3d mt-3 w-full" data-sfx="none">
        <Icon name="user" size={20} /> Sign up · keep everything
      </Link>
    </section>
  );
}
