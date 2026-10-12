"use client";

import { LagosLeagueBoard, useLagosLeague } from "@/components/LagosLeague";
import { LagosLifeTag } from "@/components/LagosLifeBrand";
import { LagosMissionsCard } from "@/components/LagosMissions";
import { Shell, TopBar } from "@/components/Shell";
import { useInVatar } from "@/lib/vatar";

/** The weekly league, for everyone with an account; inside Lagos Life, today's missions too (and the coins for a top-3 finish). */
export default function LeaguePage() {
  const vatar = useInVatar();
  const league = useLagosLeague(true);
  return (
    <Shell hud>
      <TopBar eyebrow={vatar ? "Lagos Life" : "Win your way up"} title="Weekly League" right={vatar ? <LagosLifeTag label="" size={22} /> : undefined} />
      <LagosLeagueBoard view={league} />
      {vatar && <LagosMissionsCard />}
    </Shell>
  );
}
