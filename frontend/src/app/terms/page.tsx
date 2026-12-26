import Link from "next/link";
import { Hosted, InVatar } from "@/components/Hosted";
import { Shell, TopBar } from "@/components/Shell";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg text-yellow">{title}</h2>
      {children}
    </section>
  );
}

export default function TermsPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="Terms" back="/login" />
      <article className="panel space-y-5 p-5 text-sm leading-relaxed text-cream/90">
        <p>Welcome to After Round 1. By playing you agree to these terms.</p>

        <Section title="Your account">
          <Hosted
            there={
              <p>
                You play here as the player you already are, with the same name and picture. There is nothing to sign up for: we never ask you for an email address, a password or a card. Your coins,
                items and progress are there again whenever you open the game here.
              </p>
            }
          >
            <ul className="list-disc space-y-1 pl-5">
              <li>Sign up with your email and a password, and keep your password to yourself. You&apos;re responsible for what happens on your account.</li>
              <li>
                You can also play as a guest. Guest coins, items and progress live only on the device you play on and are lost if you clear it, switch devices or don&apos;t play for 30 days.
                Sign up to keep them: everything you earned as a guest comes with you.
              </li>
              <li>Guests can&apos;t buy coins, shop items or premium usernames.</li>
            </ul>
          </Hosted>
        </Section>

        <Section title="Usernames">
          <p>
            Usernames are unique. Some names are reserved by the game, and some (popular game words and well-known names) are premium and cost Game Coins. We may change or remove a username that is
            offensive, misleading or impersonates someone.
          </p>
        </Section>

        <Section title="Game Coins and Round Points">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Game Coins</b> are a virtual currency you earn by playing or buy in the shop. You spend them on hands, characters, outfits, premium usernames and number reservations. Coins have no
              cash value and can&apos;t be withdrawn, sold or transferred outside the game.
            </li>
            <li>
              <b>Round Points</b> are earned only by playing and decide your leaderboard rank. They are never sold.
            </li>
            <li>Coin purchases are final once the coins are in your balance, except where a payment is reversed or refunded, in which case the coins are taken back.</li>
          </ul>
        </Section>

        <Section title="Slap duels">
          <p>
            <Hosted there="Losing a match means the winner slaps you in a timing duel. Here that is just for fun: a slap never costs anybody a coin.">
              Losing a match means the winner slaps you in a timing duel, and a landed slap moves Game Coins from the loser to the winner. Duels against computer opponents work the same way. Losses
              are capped per duel and per day, and a small part of your balance is always protected.
            </Hosted>
          </p>
        </Section>

        <InVatar>
          <Section title="Matches with a stake">
            <p>
              Two players can agree to play a match for the in-game money of the world they play in. That world holds the stakes and pays the winner by its own rules; we only tell it how the match
              ended. Game Coins are never staked, and neither can be turned into real money.
            </p>
          </Section>
        </InVatar>

        <Section title="Characters and powers">
          <p>
            Some characters and hands carry special powers. Powers work only in casual rooms, never in ranked play, and every use is announced to the table.
          </p>
        </Section>

        <Section title="Play fair">
          <ul className="list-disc space-y-1 pl-5">
            <li>One account per person. No multiple accounts to farm rewards.</li>
            <li>No bots, scripts or tools that play for you or read the game in ways other players can&apos;t.</li>
            <li>No harassment, hate or cheating, and no exploiting bugs: report them instead.</li>
          </ul>
          <p>We may remove coins or items gained unfairly, and suspend or close accounts that break these rules.</p>
        </Section>

        <Section title="Changes">
          <p>
            We keep improving the game, so rules, prices, items and these terms may change. When the terms change in a way that matters, we&apos;ll tell you in the game.
          </p>
        </Section>

        <Link href="/privacy" className="inline-block font-bold text-green-glow underline">
          Read the Privacy Policy
        </Link>
      </article>
    </Shell>
  );
}
