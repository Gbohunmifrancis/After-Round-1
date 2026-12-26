import type { Metadata } from "next";
import Link from "next/link";
import { GetTheApp } from "@/components/GetTheApp";
import { Hosted } from "@/components/Hosted";
import { OrynthBadge } from "@/components/OrynthBadge";
import { Shell, TopBar } from "@/components/Shell";

export const metadata: Metadata = {
  title: "About After Round 1",
  description: "Why After Round 1 exists: a Nigerian childhood finger game, rebuilt for phones so friends anywhere can play it again.",
};

/** Public about page: who makes the game and why. */
export default function AboutPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="About" back="/" />
      <article className="panel space-y-5 p-5 text-sm leading-relaxed text-cream/90">
        <p className="text-base font-bold text-cream">
          After Round 1 is a free mobile web game based on a counting game played by children all over Nigeria. It was built by one Nigerian developer who grew up playing it at break time and
          wanted friends, cousins and classmates scattered around the world to be able to play it together again.
        </p>
        <h2 className="font-display text-xl text-yellow">What makes it ours</h2>
        <p>
          The song, the &ldquo;gbede ooh&rdquo; drop, the slap at the end, the market, the danfo, the owambe: everything in the game comes from everyday Nigerian life. The hands players collect are
          inspired by crafts from different parts of the country, from Adire indigo in Abeokuta and Akwete weaving in Abia to Nok terracotta and Benin bronze. Story Mode is an original tale of gods
          who come down to hold a counting tournament; its gods are invented characters, not deities of any living religion.
        </p>
        <h2 className="font-display text-xl text-yellow">Fair by design</h2>
        <p>
          Every round is decided by our server, not by anyone&apos;s phone. Computer opponents play by exactly the same rules, with random hands that never look at yours. The leaderboard counts Round
          Points, which can only be earned by playing. Characters and hands change how you look and give small bonuses in the slap duel and the daily rewards; they never change who wins a round.
        </p>
        <h2 className="font-display text-xl text-yellow">Free to play</h2>
        <p>
          <Hosted there="The game is free. It is paid for by optional Game Coin packs, and there are no ads. You can read exactly what we keep about you in our">
            The game is free. It is supported by optional Game Coin packs and by ads on a few pages (never during a match). You can read exactly what we collect and how ads work in our
          </Hosted>{" "}
          <Link href="/privacy" className="font-bold text-green-glow underline">
            privacy policy
          </Link>
          .
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          <Link href="/rules" className="btn3d">
            Read the rules
          </Link>
          <Link href="/login" className="btn3d dark">
            Play now
          </Link>
        </div>
        <GetTheApp className="mt-2" />
        <OrynthBadge className="pt-2" />
      </article>
    </Shell>
  );
}
