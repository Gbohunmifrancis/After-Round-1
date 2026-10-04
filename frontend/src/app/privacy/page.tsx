import { Shell, TopBar } from "@/components/Shell";

export default function PrivacyPage() {
  return (
    <Shell nav={false} publicPage>
      <TopBar title="Privacy" back="/login" />
      <article className="panel space-y-3 p-5 text-sm leading-relaxed text-cream/90">
        <p className="rounded-xl bg-yellow/15 px-3 py-2 font-bold text-yellow">Draft placeholder. Final policy needs legal approval before launch.</p>
        <p>We store your display name, username, a salted password hash, your optional email, and your game history and balances.</p>
        <p>Your email is used only for password recovery. Public leaderboards show your display name and avatar, never your email.</p>
        <p>Payments are handled on Bachs.io&apos;s hosted checkout. We never see or store your card details.</p>
      </article>
    </Shell>
  );
}
