"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { GUEST_DISCLAIMER, GuestCard } from "@/components/Guest";
import { EmailPrefs } from "@/components/EmailPrefs";
import { SecretQuestionCard } from "@/components/SecretQuestion";
import { Hand } from "@/components/Hand";
import { LevelRing } from "@/components/Hud";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { StreakRewardCard } from "@/components/StreakReward";
import { SettingsSheet, Shell, TopBar } from "@/components/Shell";
import { UsernameCard } from "@/components/Username";
import { api, logout, refreshBalance } from "@/lib/api";
import { skinOf } from "@/lib/assets";
import { PictureChooser } from "@/components/AvatarPicker";
import { sfx } from "@/lib/sound";
import { useIsGuest, useSession } from "@/lib/session";
import { useInVatar } from "@/lib/vatar";
import { useInPlaygama } from "@/lib/playgama";
import type { DailyRewardStatus, LedgerEntry, MatchHistoryItem } from "@/lib/types";
import { fmtInt } from "@/lib/format";

import { Coin } from "@/components/Coin";
import { Avatar } from "@/components/Avatar";
import { palette } from "@/lib/palette";
export default function ProfilePage() {
  const { player, balance, setPlayer, account } = useSession();
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<{ forId: string; value: string } | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [history, setHistory] = useState<MatchHistoryItem[] | null>(null);
  const [daily, setDaily] = useState<DailyRewardStatus | null>(null);
  const [saved, setSaved] = useState(false);
  const [settings, setSettings] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const guest = useIsGuest();
  // Inside Lagos Life the account is the Lagos Life player's: no email, password, secret question or sign-out here.
  const vatar = useInVatar();
  // Playgama players have no email or password either: no account cards, no log out (lib/playgama.ts).
  const pg = useInPlaygama();
  const playerId = player?.id;
  const name = draft && draft.forId === playerId ? draft.value : (player?.displayName ?? "");

  // A failed load says so instead of "No finished matches yet" / "No activity yet".
  const [ledgerFailed, setLedgerFailed] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  useEffect(() => {
    if (!playerId) return;
    refreshBalance().catch(() => undefined);
    api.ledger().then(setLedger).catch(() => setLedgerFailed(true));
    api.matchHistory(10).then(setHistory).catch(() => setHistoryFailed(true));
    api.daily().then(setDaily).catch(() => undefined);
  }, [playerId]);

  async function save(avatarId?: string) {
    const p = await api.updateProfile({ displayName: name, avatarId });
    setPlayer(p);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  // The same header loading and loaded, so nothing jumps when the profile arrives.
  const header = (
    <TopBar
      title="Profile"
      right={
        <button className="icon-btn" onClick={() => setSettings(true)} aria-label="Settings" data-sfx="open">
          <Icon name="settings" size={20} />
        </button>
      }
    />
  );
  if (!player)
    return (
      <Shell>
        {header}
        <section className="panel flex h-32 items-center justify-center p-4" aria-busy="true">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label="Loading your profile" />
        </section>
        <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      </Shell>
    );
  const progress = player.xpForNextLevel ? player.xpIntoLevel / player.xpForNextLevel : 0;

  return (
    <Shell>
      {header}
      <section className="panel relative overflow-hidden p-4">
        <div className="rays absolute -right-16 -top-16 h-56 w-56 opacity-60" aria-hidden />
        <div className="relative flex items-center gap-4">
          <LevelRing size={96} progress={progress} level={player.level} avatarId={player.avatarId} name={player.displayName} />
          <div className="min-w-0 flex-1">
            <input value={name} onChange={(e) => playerId && setDraft({ forId: playerId, value: e.target.value })} onBlur={() => save()} maxLength={24} className="field !h-11 !text-lg" aria-label="Display name" />
            <div className="mt-1 truncate text-xs font-bold text-muted">
              {player.username ? `@${player.username}` : guest ? "Guest · no account yet" : ""} {saved && <span className="text-green-glow">· saved</span>}
            </div>
            <div className="xpbar mt-2">
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="mt-0.5 text-[11px] font-bold text-muted">
              Level {player.level} · {player.xpIntoLevel}/{player.xpForNextLevel} XP to level {player.level + 1}
            </div>
          </div>
        </div>
        {account?.email && (
          <p className="relative mt-3 flex items-center gap-1.5 truncate text-[11px] font-bold text-muted">
            <Icon name="lock" size={12} className="shrink-0" /> Signed in as <span className="truncate text-soft">{account.email}</span>
            {account.isAdmin && (
              <Link href="/admin" className="chip ml-auto shrink-0 !py-0.5 text-[10px]">
                <Icon name="shield" size={11} className="text-green-glow" /> Admin
              </Link>
            )}
          </p>
        )}
      </section>

      <GuestCard />

      <div className="stagger mt-3 grid grid-cols-4 gap-2 text-center">
        {[
          ["Wins", player.wins, "from-green to-green-deep"],
          ["Losses", player.losses, "from-[#2b3366] to-ink-soft"],
          ["Streak", player.winStreak, "from-[#8a5a16] to-wood-dark"],
          ["Best", player.bestWinStreak, "from-[#a83a2f] to-[#5c1a14]"],
        ].map(([l, v, tone]) => (
          <div key={l as string} className={`rounded-2xl bg-gradient-to-b p-2 shadow-[0_4px_0_rgba(0,0,0,.35)] ${tone}`}>
            <div className="title-3d digits text-2xl">{v as number}</div>
            <div className="text-[10px] font-black uppercase tracking-wider text-cream/80">{l as string}</div>
          </div>
        ))}
      </div>

      <UsernameCard />

      <section className="panel mt-4 p-4">
        <h2 className="eyebrow">Wallet</h2>
        <div className="mt-2 flex items-center gap-3 rounded-xl bg-ink-deep/60 px-3 py-2">
          <i className="star" style={{ ["--s" as string]: "1.6rem" }} />
          <span className="flex-1 text-sm font-bold">Round Points · rank, never sold</span>
          <b className="heading text-xl">{fmtInt(balance?.roundPoints)}</b>
        </div>
        <div className="mt-2 flex items-center gap-3 rounded-xl bg-ink-deep/60 px-3 py-2">
          <Coin size="lg" />
          <span className="flex-1 text-sm font-bold">Game Coins · spendable</span>
          <b className="heading text-xl text-yellow">
            {balance?.gameCoinsAvailable ?? 0}
            {balance?.gameCoinsHeld ? <span className="text-xs text-muted"> +{balance.gameCoinsHeld} held</span> : null}
          </b>
        </div>
      </section>

      {daily?.reward && (
        <section className="panel mt-4 p-4" aria-label="Daily streak">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="eyebrow">Daily streak · {daily.streak} {daily.streak === 1 ? "day" : "days"}</h2>
            <span className="text-[11px] font-bold text-muted">{daily.canClaim ? "Today's chest is waiting" : "Collected today"}</span>
          </div>
          <StreakRewardCard reward={daily.reward} />
        </section>
      )}

      <section className="panel mt-4 p-4">
        <div className="flex items-center justify-between">
          <h2 className="eyebrow">Your look</h2>
          <Link href="/shop" className="text-xs font-black text-green-glow">
            Shop ›
          </Link>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <Hand fingers={5} skin={player.equippedHandSkin} size={64} />
          <div className="text-sm">
            <div className="heading">{skinOf(player.equippedHandSkin).name}</div>
            <div className="text-xs text-muted">Hand skin in every match</div>
          </div>
        </div>
      </section>

      <section className="panel mt-4 flex items-center gap-3 p-4">
        <button className="relative shrink-0" onClick={() => setChoosing(true)} aria-label="Change your picture" data-sfx="open">
          <Avatar id={player.avatarId} name="" size={64} ring={palette.yellow} />
          <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-yellow text-ink shadow">
            <Icon name="edit" size={14} />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="eyebrow">Your picture</h2>
          <p className="text-xs text-muted">A starter face, or the picture of a character you own. It never changes your powers.</p>
        </div>
        <button className="btn3d sm" onClick={() => setChoosing(true)}>
          Change
        </button>
      </section>
      <PictureChooser open={choosing} onClose={() => setChoosing(false)} onSaved={setPlayer} />

      <section className="panel mt-4 p-4" aria-label="Recent matches">
        <h2 className="eyebrow">Recent matches</h2>
        <ul className="mt-2 divide-y divide-white/10 text-sm">
          {history?.map((m) => {
            const others = m.players.filter((x) => x.playerId !== player.id).map((x) => x.displayName);
            return (
              <li key={m.matchId} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  <b className={m.won ? "text-green-glow" : m.abandoned ? "text-coral" : "text-soft"}>{m.won ? "Won" : m.abandoned ? "Left" : m.placement ? `#${m.placement}` : "Lost"}</b>
                  <span className="text-muted"> vs {others.slice(0, 3).join(", ") || "someone who has left"}{others.length > 3 ? ` +${others.length - 3}` : ""}</span>
                  <span className="block text-[11px] font-bold text-muted">{new Date(m.endedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                </span>
                <b className="shrink-0 text-yellow">+{m.roundPoints} RP</b>
              </li>
            );
          })}
          {historyFailed && !history && <li className="py-2 text-coral">Couldn&apos;t load your matches. Check your connection and open this page again.</li>}
          {history?.length === 0 && <li className="py-2 text-muted">No finished matches yet.</li>}
          {history === null && <li className="py-2 text-muted">Loading…</li>}
        </ul>
      </section>

      <section className="panel mt-4 p-4">
        <h2 className="eyebrow">Recent ledger</h2>
        <ul className="mt-2 divide-y divide-white/10 text-xs">
          {ledger.slice(0, 12).map((e) => {
            const plus = e.direction === "Credit" || e.direction === "Release";
            return (
              <li key={e.id} className="flex items-center justify-between py-1.5">
                <span className="capitalize text-muted">
                  {e.reasonCode.replaceAll("_", " ")} · {e.direction.toLowerCase()}
                </span>
                <b className={plus ? "text-green-glow" : "text-coral"}>
                  {plus ? "+" : "−"}
                  {fmtInt(e.amount)} {e.currency === "RoundPoints" ? "RP" : "coins"}
                </b>
              </li>
            );
          })}
          {ledgerFailed && ledger.length === 0 && <li className="py-2 text-coral">Couldn&apos;t load your activity. Check your connection and open this page again.</li>}
          {!ledgerFailed && ledger.length === 0 && <li className="py-2 text-muted">No activity yet.</li>}
        </ul>
      </section>

      {!vatar && !pg && (
        <>
          <EmailPrefs />
          <SecretQuestionCard />
        </>
      )}

      {!vatar && !pg && (
      <button
        className="btn3d coral mt-5 w-full"
        data-sfx="close"
        onClick={async () => {
          if (guest) return setConfirmLeave(true);
          sfx("close");
          await logout();
          router.push("/login?mode=login");
        }}
      >
        <Icon name="logout" size={20} /> {guest ? "Leave guest session" : "Log out"}
      </button>
      )}
      <Modal open={confirmLeave} onClose={() => setConfirmLeave(false)} title={<h2 className="title-3d coral text-3xl">Leave as guest?</h2>}>
        <p className="text-sm font-bold text-cream/90">{GUEST_DISCLAIMER}</p>
        <p className="mt-2 text-sm font-bold text-coral">Leaving now loses your {balance?.gameCoinsAvailable?.toLocaleString("en-NG") ?? 0} coins and your progress for good.</p>
        <button className="btn3d mt-4 w-full" onClick={() => router.push("/login?mode=create&next=/profile")}>
          <Icon name="user" size={20} /> Sign up and keep them
        </button>
        <button
          className="btn3d dark mt-2 w-full"
          data-sfx="close"
          onClick={async () => {
            await logout();
            router.push("/login");
          }}
        >
          Leave and lose them
        </button>
      </Modal>
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
    </Shell>
  );
}
