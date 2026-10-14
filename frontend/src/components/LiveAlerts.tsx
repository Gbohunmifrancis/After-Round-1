"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import type { ChallengeView } from "@/lib/types";

interface AccountAlert {
  kind: "suspended" | "identity";
  message: string;
  reason?: string | null;
}

/**
 * App-wide live alerts, on every page:
 * - a challenge from another player pops up with Accept / Decline (and a sound); accepting opens the match;
 * - when the other side accepts your challenge you are taken to the match, wherever you are; a decline is shown briefly;
 * - an admin suspended this account, or unusual activity needs an identity check: a popup says so, then the session ends.
 */
export function LiveAlerts() {
  const router = useRouter();
  const pathname = usePathname();
  const signedIn = useSession((s) => !!s.refreshToken);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountAlert | null>(null);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3500);
    return () => clearTimeout(t);
  }, [note]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") {
      const c = payload as ChallengeView;
      // In a live match the home list keeps it for later; anywhere else it pops up now.
      if (pathname.startsWith("/match")) return;
      sfx("notify");
      try {
        navigator.vibrate?.([80, 60, 80]);
      } catch {
        /* no vibration */
      }
      setChallenge(c);
    } else if (type === "ChallengeAccepted" || type === "MatchFound") {
      const id = (payload as { matchId: string }).matchId;
      // Never pulled out of a match that is still being played: they get a note instead.
      if (pathname.startsWith(`/match/${id}`)) return;
      if (pathname.startsWith("/match/")) setNote("Another match is ready for you. Open it from Home when this one is over.");
      else router.push(`/match/${id}`);
    } else if (type === "ChallengeDeclined") {
      const status = (payload as { status?: string }).status;
      if (status === "Declined") setNote("Your challenge was declined. Try someone else!");
    } else if (type === "AccountSuspended") {
      const p = payload as { message: string; reason?: string };
      sfx("error");
      setAccount({ kind: "suspended", message: p.message, reason: p.reason });
    } else if (type === "IdentityCheck") {
      sfx("error");
      setAccount({ kind: "identity", message: (payload as { message: string }).message });
    }
  });

  async function accept() {
    if (!challenge) return;
    setBusy(true);
    try {
      const env = await api.acceptChallenge(challenge.id);
      setChallenge(null);
      sfx("whoosh");
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setNote(e instanceof Error ? e.message : "Could not accept that challenge.");
      setChallenge(null);
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    if (!challenge) return;
    const id = challenge.id;
    setChallenge(null);
    await api.declineChallenge(id).catch(() => undefined);
  }

  function endSession() {
    setAccount(null);
    useSession.getState().clear();
    router.push("/login");
  }

  if (!signedIn && !account) return null;
  return (
    <>
      <Modal open={!!challenge} onClose={decline} title={<h2 className="title-3d gold text-3xl">⚔️ You&apos;ve been challenged!</h2>}>
        {challenge && (
          <div className="text-center">
            <p className="heading text-xl">{challenge.challengerName} wants to play you</p>
            <p className="mt-1 text-sm font-bold text-cream/80">
              1v1 · first to {challenge.scoreTarget}
              {challenge.ranked ? " · ranked" : ""}
              {challenge.useAuction ? " · auction on" : ""}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button className="btn3d dark" onClick={decline} disabled={busy}>
                Decline
              </button>
              <button className="btn3d" onClick={accept} disabled={busy}>
                {busy ? "Joining…" : "Accept"}
              </button>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!account} onClose={endSession} title={<h2 className="title-3d coral text-3xl">{account?.kind === "suspended" ? "Account suspended" : "Please confirm it's you"}</h2>}>
        {account && (
          <div className="text-center">
            <p className="text-sm font-bold text-cream">{account.message}</p>
            {account.reason && <p className="mt-2 text-xs font-bold text-muted">Reason: {account.reason}</p>}
            <button className="btn3d mt-4 w-full" onClick={endSession}>
              {account.kind === "suspended" ? "OK" : "Sign in again"}
            </button>
          </div>
        )}
      </Modal>
      {note && (
        <div role="status" className="anim-pop fixed inset-x-0 bottom-24 z-(--z-toast) mx-auto w-fit max-w-[90%] rounded-xl bg-yellow px-4 py-2 text-sm font-black text-ink shadow-lg">
          {note}
        </div>
      )}
    </>
  );
}
