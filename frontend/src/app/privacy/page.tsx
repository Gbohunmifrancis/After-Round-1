import Link from "next/link";
import { Shell, TopBar } from "@/components/Shell";
import { CookieSettingsButton } from "@/components/CookieConsent";
import { Hosted } from "@/components/Hosted";
import { OutsideLink } from "@/components/OutsideLink";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg text-yellow">{title}</h2>
      {children}
    </section>
  );
}

/** Players of a world read this first (it stands above the rest there), everybody else after what we keep on our own site. */
function FromAWorld() {
  return (
    <Section title="Playing from a world’s Games app">
      <p>After Round 1 is also available in Lagos Life. There the game knows less about you:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          We get a made-up player id, your display name and, if you have one, your picture. No email address, no password and no phone number, and we can&apos;t tell from them who you are.
        </li>
        <li>We keep your game (matches, points, coins, items) under that id. We don&apos;t keep your IP address, your device or a fingerprint of it.</li>
        <li>No ads, no tracking and no crash reports.</li>
        <li>You pay on that world&apos;s own sheet. We only learn which coin pack was paid for, so that we can give you the coins.</li>
        <li>We use all this only to run the game for you. Other players see your name, your picture and how you rank. Nobody else gets any of it, and we delete it when you ask us to (Feedback in the game&apos;s menu).</li>
      </ul>
    </Section>
  );
}

export default function PrivacyPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="Privacy" back="/login" />
      <article className="panel space-y-5 p-5 text-sm leading-relaxed text-cream/90">
        <p>This policy explains what After Round 1 keeps about you, why, and what you can do about it.</p>

        <Hosted there={<FromAWorld />} />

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
              <b>Security:</b> sign-in sessions and failed sign-in attempts, so we can keep your account safe. One-time email codes are stored only in scrambled
              (hashed) form and expire after 15 minutes.
            </li>
            <li>
              <b>Device and network:</b> when you sign up, play as a guest or sign in, we record a random device id this app creates in your browser (kept in local
              storage and a first-party cookie), a short fingerprint hash (browser type, platform, screen size, time zone and language, scrambled on your device, no
              canvas or hardware probing), your IP address and its network, and your browser&apos;s user agent. We use them only to stop one person making many
              accounts, to spot abuse, and to warn you when your account signs in from a new device. We keep them for up to a year.
            </li>
          </ul>
        </Section>

        <Hosted>
          <FromAWorld />
        </Hosted>

        <Section title="How we use it">
          <ul className="list-disc space-y-1 pl-5">
            <li>To run your account, your matches, your balance and the leaderboards.</li>
            <li>To keep the game fair: spotting multiple accounts, automation and abuse.</li>
            <li>To fix problems and improve the game.</li>
          </ul>
          <p>We don&apos;t sell your information. We show Google ads on a few pages (see &ldquo;Advertising&rdquo; below).</p>
        </Section>

        <Section title="What other players see">
          <p>
            Your display name, username, avatar, level, record, clan, online status and leaderboard position. Your email address is never shown to anyone.
          </p>
        </Section>

        <Section title="Emails we send">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Account emails (always sent):</b> your welcome and email-verification code, password-reset codes, &quot;password changed&quot; and new-device sign-in alerts,
              and notices if your account is suspended or reinstated.
            </li>
            <li>
              <b>Feature updates (your choice):</b> news about new games, story chapters and events, only once your email is verified. Every update has an
              unsubscribe link (one click, no sign-in), and you can turn them off or on from your profile.
            </li>
          </ul>
          <p>Emails are delivered through our email provider, which processes your address only to deliver them.</p>
        </Section>

        <Section title="Payments">
          <p>
            Coin purchases are handled on Bachs.io&apos;s secure checkout. Your card or bank details go straight to Bachs.io; we never see or store them. We receive only the result of the payment.
          </p>
        </Section>

        <Section title="Advertising">
          <p>
            The game is free and partly paid for by ads. We use <b>Google AdSense</b> to show ads on a few content pages: the home page, the rules and about pages, the leaderboard and the
            Story Mode map. We never show ads during a match, a slap duel, sign-in, checkout or account screens.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Third-party vendors, including Google, use cookies to serve ads. Google&apos;s advertising cookies let it and its partners serve ads to you based on your visits to this and
              other sites on the internet. Google and its partners may place and read cookies on your browser, or use web beacons or your IP address, to collect information as a result of ad
              serving on this site.
            </li>
            <li>
              Unless you turn on <b>Personalised ads</b> in your cookie choices, we ask Google for non-personalised ads only, which are chosen from the page and your general location rather than
              your browsing history. Google may still use cookies to limit how often you see an ad and to fight fraud.
            </li>
            <li>No ad code loads until you have made your cookie choice. Inside the Android app there are no ads at all.</li>
            <li>
              You can opt out of personalised advertising at{" "}
              <OutsideLink href="https://adssettings.google.com">Google Ads Settings</OutsideLink>{" "}
              or opt out of some third-party vendors&apos; cookies at{" "}
              <OutsideLink href="https://www.aboutads.info/choices">aboutads.info</OutsideLink>.
            </li>
            <li>
              Learn{" "}
              <OutsideLink href="https://www.google.com/policies/privacy/partners/">how Google uses data when you use our partners&apos; sites or apps</OutsideLink>.
            </li>
            <li>We never send Google your name, email, username or anything else that identifies you.</li>
          </ul>
        </Section>

        <Section title="Cookies and storage on your device">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <b>Essential (always on):</b> keeps you signed in, remembers your sound and motion settings and your cookie choice, and keeps a guest&apos;s coins and progress on this device.
            </li>
            <li>
              <b>Analytics (only if you say yes):</b> anonymous counts of which screens and modes get played, to improve the game. Never sold, never used for ads.
            </li>
            <li>
              <b>Advertising (Google):</b> on the pages that show ads, Google sets and reads its own cookies (see &ldquo;Advertising&rdquo;). They are used for personalised ads only if
              you turn on Personalised ads.
            </li>
          </ul>
          <p>
            Change your choices any time:{" "}
            <CookieSettingsButton className="font-bold text-green-glow underline" />
          </p>
        </Section>

        <Section title="Children">
          <p>
            After Round 1 is not directed at children under 13, and creating an account requires confirming you are 13 or older. We don&apos;t knowingly collect information from children
            under 13; if you believe a child under 13 has an account, tell us and we will delete it.
          </p>
        </Section>

        <Section title="Keeping it safe">
          <p>
            Your data is stored on secured servers, sign-in sessions expire and rotate, and repeated wrong passwords make you wait longer and longer before the next try. Admin access is limited to the people who run
            the game.
          </p>
        </Section>

        <Section title="Your choices">
          <ul className="list-disc space-y-1 pl-5">
            <li>Change your display name, avatar and username from your profile.</li>
            <li>Turn feature-update emails off or on from your profile, or with the unsubscribe link in any update.</li>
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
