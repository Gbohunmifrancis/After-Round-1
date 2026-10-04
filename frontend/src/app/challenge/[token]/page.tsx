"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Shell, TopBar } from "@/components/Shell";
import { api, ensureSession } from "@/lib/api";
import type { ChallengeView } from "@/lib/types";

export default function AcceptChallengePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ensureSession()
      .then(() => api.challengeByToken(token))
      .then(setChallenge)
      .catch((e) => setError(e instanceof Error ? e.message : "Challenge not found."));
  }, [token]);

  async function accept() {
    setBusy(true);
    try {
      const env = await api.acceptChallengeByToken(token);
      router.replace(`/match/${env.match.matchId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not accept.");
      setBusy(false);
    }
  }

  return (
    <Shell>
      <TopBar title="You don get challenge" back="/" />
      {challenge ? (
        <section className="card p-5 text-center">
          <div className="text-5xl" aria-hidden>
            ✋
          </div>
          <h2 className="display mt-2 text-2xl">{challenge.challengerName} dey challenge you</h2>
          <p className="text-sm text-muted">
            First to {challenge.scoreTarget} · {challenge.ranked ? "Ranked" : "Casual"} · {challenge.useAuction ? "Auction on" : "No auction"}
          </p>
          <p className="mt-1 text-xs text-muted">Status: {challenge.status}</p>
          <button className="btn btn-primary mt-4 w-full" onClick={accept} disabled={busy || challenge.status !== "Pending"}>
            Accept and play
          </button>
        </section>
      ) : (
        <p className="text-sm text-muted">{error ?? "Loading…"}</p>
      )}
      {error && challenge && <p className="mt-2 text-sm text-coral">{error}</p>}
    </Shell>
  );
}
