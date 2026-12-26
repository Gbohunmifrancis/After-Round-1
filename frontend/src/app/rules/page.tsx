import type { Metadata } from "next";
import Link from "next/link";
import { Shell, TopBar } from "@/components/Shell";
import { Hosted } from "@/components/Hosted";
import { LoopVideo } from "@/components/LoopVideo";

export const metadata: Metadata = {
  title: "How to play After Round 1: rules of the Nigerian finger-counting game",
  description:
    "The full rules of After Round 1, the Nigerian childhood finger game: pick a number, lay your fingers on the gbede ooh, the no-repeat rule, scoring, elimination tables, the slap duel and Story Mode.",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-xl text-yellow">{title}</h2>
      {children}
    </section>
  );
}

/** Public rules page: readable without an account (and by search engines). */
export default function RulesPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="How to play" back="/" />
      <article className="panel space-y-6 p-5 text-sm leading-relaxed text-cream/90">
        <p className="text-base font-bold text-cream">
          After Round 1 is the finger-counting game Nigerian children have played at break time for generations, now on your phone. Everybody calls a number, everybody drops a hand, and the
          fingers are counted. Here is everything you need to know.
        </p>

        <Section title="Where the game comes from">
          <p>
            In school compounds across Nigeria, a circle of friends would sing &ldquo;After round one, original Panadol Extra, otungbede ooh, gbede ooh&rdquo; and on every &ldquo;gbede
            ooh&rdquo; all the hands came down at once. Each player had called a total before the drop; whoever&apos;s number matched the fingers on the ground won the round. Every street had its
            own version of the song and its own house rules. After Round 1 keeps the spirit (the song, the drop, the slap at the end) and adds fair, server-checked rules so you can play anyone,
            anywhere.
          </p>
        </Section>

        <Section title="1. Pick your number">
          <p>
            Every round starts with the number board. Tap the total you think all the hands will add up to. With two players the board runs from 0 to 10; with more players it grows by five for each
            hand at the table. Numbers are unique: once someone takes a number, it shows their face and nobody else can call it that round. Nobody is ever played for, so the table waits until
            everybody has picked.
          </p>
        </Section>

        <Section title="2. Lay your fingers">
          <p>
            Next, choose how many fingers you will show, from a closed fist (zero) to an open hand (five). Your choice stays hidden until every hand is in. Think about what the others can show:
            if the opponent called 7 and you lay 2, they need exactly 5 from themselves.
          </p>
        </Section>

        <Section title="3. The no-repeat rule">
          <p>
            You can never show the same count twice in a row. If you dropped three fingers last round, three is greyed out this round. It works for everybody, so watch what your opponents showed
            last time: it tells you one number they cannot play now. That single rule is where the mind game lives.
          </p>
        </Section>

        <Section title="4. Gbede ooh: the drop">
          <p>
            The table sings the call while you choose, and on the &ldquo;gbede ooh&rdquo; every hand slams down together. The fingers are added up. If the total matches your number, you win the
            round. If nobody&apos;s number comes up, everyone keeps their number and drops again straight away, on the next &ldquo;gbede ooh&rdquo;, until someone hits.
          </p>
        </Section>

        <Section title="5. Winning a match">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>One against one:</b> the first player to reach the target score (for example, first to 5) wins.
            </li>
            <li>
              <b>Group tables (elimination):</b> whoever hits their number escapes the table and is safe. The last player left at the table loses.
            </li>
            <li>
              <b>Group tables (fixed rounds):</b> the best score after the agreed number of rounds wins.
            </li>
          </ul>
        </Section>

        <Section title="6. The slap duel">
          <p>
            Like the playground version, the loser gets slapped, but here it is a timing duel. A needle sweeps across a gauge; each side presses once. The closer you stop it to the centre of the
            green, the better: the winner&apos;s precision decides how hard the slap lands, and the loser&apos;s precision decides whether they dodge. Better hands sweep the needle more slowly.{" "}
            <Hosted there="Slaps are just for fun: they never cost anybody a coin.">In casual rooms a slap can move a few Game Coins, capped every day so nobody loses much.</Hosted>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <figure>
              <LoopVideo src="/assets/generated/video/realistic-slap-hit.mp4" className="aspect-video w-full rounded-xl object-cover" />
              <figcaption className="mt-1 text-center text-[11px] font-bold text-muted">The slap lands</figcaption>
            </figure>
            <figure>
              <LoopVideo src="/assets/generated/video/realistic-slap-dodge.mp4" className="aspect-video w-full rounded-xl object-cover" />
              <figcaption className="mt-1 text-center text-[11px] font-bold text-muted">The loser dodges</figcaption>
            </figure>
          </div>
        </Section>

        <Section title="7. Pace">
          <p>
            Each player picks a pace when they start: Relaxed (30 seconds to pick a number, 20 to lay a hand), Normal (20 and 12) or Quick (12 and 8). A table plays at the slowest pace of the
            people at it. If your time runs out you get a reminder first; only a player who stays away for a long while forfeits.
          </p>
        </Section>

        <Section title="8. Story Mode: the Count of the Gods">
          <p>
            Five gods come down to earth to hold a counting tournament, and every clan must send a champion. You pick a clan and face the gods&apos; heralds, then the gods themselves, each harder than
            the last. The Oracle can whisper what your opponent cannot play. Win the final Council to save your clan.
          </p>
        </Section>

        <Section title="9. Points, coins and fair play">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Round Points</b> rank you on the leaderboard. They are earned only by playing and can never be bought.
            </li>
            <li>
              <b>Game Coins</b> buy hands, characters and outfits. They are earned by playing, from the daily chest and the daily hunt, or bought. They can&apos;t be cashed out.
            </li>
            <li>Every round is decided by the server, never by your phone, and computer players follow exactly the same rules as you.</li>
          </ul>
        </Section>

        <Section title="Tips from the compound">
          <ul className="list-disc space-y-1 pl-5">
            <li>Call a number your opponent can&apos;t easily block: look at what they showed last round.</li>
            <li>Big numbers need big hands from everybody. Small numbers need fists. Middle numbers are the most common.</li>
            <li>In the slap duel, don&apos;t chase the needle: wait for it to come to you, then tap.</li>
          </ul>
        </Section>

        <div className="flex flex-wrap gap-2 pt-2">
          <Link href="/login" className="btn3d">
            Play now, it&apos;s free
          </Link>
          <Link href="/about" className="btn3d dark">
            About the game
          </Link>
        </div>
      </article>
    </Shell>
  );
}
