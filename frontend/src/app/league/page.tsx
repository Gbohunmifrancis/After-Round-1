"use client";

import Link from "next/link";
import { LagosLeagueBoard, useLagosLeague } from "@/components/LagosLeague";
import { LagosLifeTag } from "@/components/LagosLifeBrand";
import { LagosMissionsCard } from "@/components/LagosMissions";
import { Shell, TopBar } from "@/components/Shell";
import { useInVatar } from "@/lib/vatar";

/** Lagos Life's weekly league and today's missions (Lagos Life players only). */
export default function LeaguePage() {
  const vatar = useInVatar();
  const league = useLagosLeague(vatar);
  return (
    <Shell hud>
      <TopBar eyebrow="Lagos Life" title="Weekly League" right={<LagosLifeTag label="" size={22} />} />
      {vatar ? (
        <>
          <LagosLeagueBoard view={league} />
          <LagosMissionsCard />
        </>
      ) : (
        <div className="panel flat mt-4 p-5 text-center">
          <div className="heading text-lg">Weekly leagues are part of Lagos Life</div>
          <p className="mt-1 text-sm text-muted">Open After Round 1 from the Games app in Lagos Life to play in a league.</p>
          <Link href="/" className="btn3d mt-4 w-full">
            Home
          </Link>
        </div>
      )}
    </Shell>
  );
}
