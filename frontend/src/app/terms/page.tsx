import Link from "next/link";
import { Shell, TopBar } from "@/components/Shell";

export default function TermsPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="Terms" back="/login" />
      <article className="panel space-y-3 p-5 text-sm leading-relaxed text-cream/90">
        <p className="rounded-xl bg-yellow/15 px-3 py-2 font-bold text-yellow">Draft placeholder. Final terms need legal approval before launch (see the BRD, section 13).</p>
        <p>After Round 1 is free to play. Game Coins are a virtual currency for cosmetics and optional casual-mode reservations. They have no cash value and cannot be withdrawn.</p>
        <p>Round Points are earned only by playing and decide leaderboard rank. They are never sold.</p>
        <p>Play fair: no multiple accounts to farm rewards, no automation, no harassment. We may suspend accounts that break these rules.</p>
        <Link href="/privacy" className="font-bold text-green-glow underline">
          Read the Privacy Policy
        </Link>
      </article>
    </Shell>
  );
}
