"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { admin, type CatalogCategory } from "@/lib/admin";
import { useAdmin } from "./_components/AdminShell";
import { AnyIconView, EmptyState, ErrorNote, PageHeader, Spinner, timeAgo, useAdminData, type AnyIcon } from "./_components/ui";
import { CATEGORY_TABS } from "./catalog/categories";

function Stat({ label, value, sub, icon, tone = "#fff7e0", href }: { label: string; value: ReactNode; sub?: ReactNode; icon: AnyIcon; tone?: string; href?: string }) {
  const body = (
    <div className="panel flat flex h-full items-center gap-3 p-3.5 transition hover:brightness-110">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-ink-deep/70 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]" style={{ color: tone }}>
        <AnyIconView i={icon} size={22} />
      </span>
      <div className="min-w-0">
        <div className="eyebrow !tracking-[0.18em]">{label}</div>
        <div className="title-3d digits text-[1.7rem] leading-tight" style={{ color: tone }}>
          {value}
        </div>
        {sub && <div className="truncate text-[11px] font-bold text-muted">{sub}</div>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

export default function AdminOverview() {
  const { actor } = useAdmin();
  const live = useAdminData(() => admin.live(), "live");
  const players = useAdminData(() => admin.players(undefined, undefined, 0, 1), "players");
  const catalog = useAdminData(() => admin.catalog(), "catalog");
  const assets = useAdminData(() => admin.assets(), "assets");
  const bots = useAdminData(() => admin.bots(), "bots");
  const names = useAdminData(() => admin.usernames(), "names");
  const analytics = useAdminData(() => admin.analytics(), "analytics");

  const reloadLive = live.reload;
  useEffect(() => {
    const id = setInterval(reloadLive, 10_000);
    return () => clearInterval(id);
  }, [reloadLive]);

  const count = (c: CatalogCategory) => catalog.data?.filter((i) => i.category === c).length ?? 0;
  const diabolical = catalog.data?.filter((i) => i.diabolical).length ?? 0;
  const a = analytics.data;
  const dash = (v: number | undefined) => (v === undefined ? "—" : v.toLocaleString("en-NG"));

  return (
    <div className="stagger">
      <PageHeader eyebrow="Overview" title={`Welcome, ${actor.replace(/^key:/, "")}`} sub="Everything the players see comes from here. Changes go live straight away and land in the audit log." />

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <Stat label="Live matches" value={live.data ? live.data.length : "…"} icon={{ icon: "play" }} tone="#4cf0a8" sub="refreshes every 10s" />
        <Stat label="Players" value={players.data ? players.data.total.toLocaleString("en-NG") : "…"} sub={players.data ? `${players.data.online} online now` : undefined} icon={{ icon: "users" }} href="/admin/players" />
        <Stat label="Catalog" value={catalog.data ? catalog.data.length : "…"} sub={`${diabolical} diabolical`} icon={{ icon: "bag" }} tone="#ffd34d" href="/admin/catalog" />
        <Stat label="Bots" value={bots.data ? bots.data.length : "…"} sub="characters with a difficulty" icon={{ icon: "robot" }} href="/admin/bots" />
        <Stat label="Uploads" value={assets.data ? assets.data.length : "…"} sub={assets.data ? `${assets.data.filter((x) => x.kind === "audio").length} sounds` : undefined} icon={{ glyph: "upload" }} href="/admin/uploads" />
        <Stat label="Reserved names" value={names.data ? names.data.length : "…"} sub={names.data ? `${names.data.filter((n) => n.ownerPlayerId).length} sold` : undefined} icon={{ glyph: "at" }} href="/admin/usernames" />
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <section className="panel flat p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="title-3d text-2xl">Live tables</h2>
            <button className="btn3d dark sm" onClick={live.reload}>
              <Icon name="refresh" size={16} /> Refresh
            </button>
          </div>
          {live.error !== undefined && <ErrorNote error={live.error} onRetry={live.reload} />}
          {!live.data && live.loading ? (
            <Spinner />
          ) : live.data && live.data.length === 0 ? (
            <EmptyState icon="play" title="No live matches">
              Quiet for now. Matches appear here the moment a table starts.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {live.data?.map((m) => (
                <li key={m.matchId} className="rounded-2xl bg-ink-deep/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip !bg-green/20 !text-green-glow">{m.mode}</span>
                    <span className="chip">{m.phase}</span>
                    {m.roundIndex > 0 && <span className="chip">Round {m.roundIndex}</span>}
                    <span className="ml-auto text-[11px] font-bold text-muted">{timeAgo(m.createdAt)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.players.map((p) => (
                      <span key={p.playerId} className={`chip !py-0.5 ${p.active ? "" : "opacity-50 line-through"}`} title={p.escaped ? "Escaped" : p.active ? "Seated" : "Out"}>
                        {p.isBot && <Icon name="robot" size={12} className="text-yellow" />}
                        {p.displayName}
                      </span>
                    ))}
                  </div>
                  <code className="mt-1 block truncate text-[10px] text-muted">{m.matchId}</code>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-5">
          <section className="panel flat p-4">
            <h2 className="title-3d mb-3 text-2xl">Quick jobs</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Link href="/admin/catalog?tab=Character&new=1" className="btn3d sm">
                <Icon name="plus" size={16} /> Character
              </Link>
              <Link href="/admin/catalog?tab=HandSkin&new=1" className="btn3d sm">
                <Icon name="plus" size={16} /> Hand
              </Link>
              <Link href="/admin/uploads" className="btn3d yellow sm">
                <AnyIconView i={{ glyph: "upload" }} size={16} /> Upload art
              </Link>
              <Link href="/admin/catalog?tab=Sound&new=1" className="btn3d yellow sm">
                <Icon name="sound" size={16} /> Sound
              </Link>
              <Link href="/admin/bots" className="btn3d blue sm">
                <Icon name="robot" size={16} /> Rename bot
              </Link>
              <Link href="/admin/usernames" className="btn3d blue sm">
                <AnyIconView i={{ glyph: "at" }} size={16} /> Reserve name
              </Link>
            </div>
          </section>

          <section className="panel flat p-4">
            <h2 className="title-3d mb-3 text-2xl">Catalog by shelf</h2>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-2">
              {CATEGORY_TABS.map((t) => (
                <li key={t.key}>
                  <Link href={`/admin/catalog?tab=${t.key}`} className="flex items-center gap-2 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-black hover:bg-ink-deep">
                    <span className="text-muted">
                      <AnyIconView i={t.icon} size={16} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{t.label}</span>
                    <span className="digits text-yellow">{catalog.data ? count(t.key) : "…"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <section className="panel flat mt-5 p-4">
        <h2 className="title-3d mb-1 text-2xl">Numbers</h2>
        <p className="mb-3 text-xs font-bold text-muted">From the analytics service.</p>
        {analytics.error !== undefined ? (
          <p className="rounded-xl bg-ink-deep/60 px-3 py-3 text-sm font-bold text-muted">
            <Icon name="lock" size={14} className="mr-1 inline" /> Analytics didn&apos;t answer for this sign-in ({(analytics.error as Error).message}). Everything else still works.
          </p>
        ) : !a ? (
          <Spinner />
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Matches played" value={dash(a.matches?.total)} sub={a.matches?.completionRate !== undefined ? `${Math.round(a.matches.completionRate * 100)}% completed` : undefined} icon={{ icon: "trophy" }} />
            <Stat label="Rounds" value={dash(a.matches?.roundsPlayed)} sub={a.matches ? `${a.matches.withBots ?? 0} matches had bots` : undefined} icon={{ icon: "target" }} />
            <Stat label="Coins in wallets" value={dash(a.economy?.gameCoinsOutstanding)} sub={a.economy ? `${(a.economy.gameCoinsIssued ?? 0).toLocaleString("en-NG")} issued · ${(a.economy.gameCoinsSpent ?? 0).toLocaleString("en-NG")} spent` : undefined} icon={{ coin: true }} tone="#ffd34d" />
            <Stat label="Orders" value={dash(a.payments?.orders)} sub={a.payments?.checkoutToSuccessRate !== undefined ? `${Math.round(a.payments.checkoutToSuccessRate * 100)}% paid through` : undefined} icon={{ glyph: "coin-stack" }} href="/admin/orders" />
          </div>
        )}
      </section>
    </div>
  );
}
