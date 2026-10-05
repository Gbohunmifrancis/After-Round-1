import Link from "next/link";
import { Shell, TopBar } from "@/components/Shell";
import { CookieSettingsButton } from "@/components/CookieConsent";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg text-yellow">{title}</h2>
      {children}
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="Privacy" back="/login" />
      <article className="panel space-y-5 p-5 text-sm leading-relaxed text-cream/90">
        <p>This policy explains what After Round 1 keeps about you, why, and what you can do about it.</p>

        <Section title="What we keep">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Your account:</b> email address, username, display name, avatar and a salted hash of your password. We never store your password itself.
            </li>
            <li>
              <b>Guest play:</b> if you play as a guest we keep a guest profile with a generated name, your coins and your progress. It is tied to the device you play on. Guest profiles that are not
              used for 30 days are deleted.
            </li>
            <li>
              <b>Your game:</b> matches, rounds, story-mode progress, slap duels, Round Points, Game Coins and every change to your balance, items you own or equip, and your clan.
            </li>
            <li>
              <b>Purchases:</b> what you bought, when, and the payment status reported by our payment provider.
            </li>
            <li>
              <b>Security:</b> sign-in sessions and failed sign-in attempts, so we can keep your account safe.
            </li>
          </ul>
        </Section>

        <Section title="How we use it">
          <ul className="list-disc space-y-1 pl-5">
            <li>To run your account, your matches, your balance and the leaderboards.</li>
            <li>To keep the game fair: spotting multiple accounts, automation and abuse.</li>
            <li>To fix problems and improve the game.</li>
          </ul>
          <p>We don&apos;t sell your information, and we don&apos;t show you third-party ads.</p>
        </Section>

        <Section title="What other players see">
          <p>
            Your display name, username, avatar, level, record, clan, online status and leaderboard position. Your email address is never shown to anyone.
          </p>
        </Section>

        <Section title="Payments">
          <p>
            Coin purchases are handled on Bachs.io&apos;s secure checkout. Your card or bank details go straight to Bachs.io; we never see or store them. We receive only the result of the payment.
          </p>
        </Section>

        <Section title="Cookies and storage on your device">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Essential (always on):</b> keeps you signed in, remembers your sound and motion settings and your cookie choice, and keeps a guest&apos;s coins and progress on this device.
            </li>
            <li>
              <b>Analytics (only if you say yes):</b> anonymous counts of which screens and modes get played, to improve the game. Never sold, never used for ads.
            </li>
          </ul>
          <p>
            We don&apos;t use advertising or cross-site tracking cookies. Change your choice any time:{" "}
            <CookieSettingsButton className="font-bold text-green-glow underline" />
          </p>
        </Section>

        <Section title="Keeping it safe">
          <p>
            Your data is stored on secured servers, sign-in sessions expire and rotate, and accounts lock for a while after repeated wrong passwords. Admin access is limited to the people who run
            the game.
          </p>
        </Section>

        <Section title="Your choices">
          <ul className="list-disc space-y-1 pl-5">
            <li>Change your display name, avatar and username from your profile.</li>
            <li>Sign out of every device by signing out and signing back in.</li>
            <li>Ask us for a copy of your data, or to delete your account, through the game&apos;s support channel.</li>
          </ul>
        </Section>

        <Link href="/terms" className="inline-block font-bold text-green-glow underline">
          Read the Terms of Play
        </Link>
      </article>
    </Shell>
  );
}
