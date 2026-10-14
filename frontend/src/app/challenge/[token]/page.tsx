"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { ChallengeView } from "@/lib/types";

import { palette } from "@/lib/palette";
export default function AcceptChallengePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const player = useSession((s) => s.player);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!player) return;
    api
      .challengeByToken(token)
      .then((c) => {
        setChallenge(c);
        sfx("notify");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Challenge not found."));
  }, [token, player]);

  async function accept() {
    setBusy(true);
    try {
      const env = await api.acceptChallengeByToken(token);
      sfx("whoosh");
      router.replace(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not accept.");
      setBusy(false);
    }
  }

  return (
    <Shell hud>
      <TopBar title="You Don Get Challenge!" back="/" />
      {challenge ? (
        <section className="panel anim-bounce-in p-5 text-center">
          <div className="flex items-center justify-center gap-4">
            <Avatar id={challenge.challengerAvatarId ?? "avatar-1"} name={challenge.challengerName} size={72} ring={palette.yellow} />
            <span className="title-3d gold text-4xl">VS</span>
            <Avatar id={player?.avatarId ?? "avatar-1"} name="You" size={72} ring={palette.greenGlow} />
          </div>
          <h2 className="heading mt-4 text-2xl">{challenge.challengerName} dey challenge you</h2>
          <p className="text-sm text-muted">
            First to {challenge.scoreTarget} · {challenge.ranked ? "Ranked" : "Casual"} · {challenge.useAuction ? "Auction on" : "No auction"}
          </p>
          <button className="btn3d xl mt-5 w-full" onClick={accept} disabled={busy || challenge.status !== "Pending"}>
            {challenge.status === "Pending" ? "Accept & Play" : `Challenge ${challenge.status.toLowerCase()}`}
          </button>
        </section>
      ) : (
        <p className="text-center text-sm text-muted">{error ?? "Loading challenge…"}</p>
      )}
      {error && challenge && <p className="mt-2 text-center text-sm font-bold text-coral">{error}</p>}
    </Shell>
  );
}
