"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { adminOps, type AnalyticsReport } from "@/lib/admin-ops";
import { PageHeader, Segmented, Spinner, Toggle, Unavailable, useAdminData } from "../_components/ui";
import { ChartCard, ColumnChart, Kpi, LineChart, PairedBars, SERIES, compact, fmtInt, heat, type Series } from "./charts";

import { palette } from "@/lib/palette";
const ZONE = "Africa/Lagos";
const dayIn = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
const mins = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)}h` : s >= 60 ? `${Math.round(s / 60)}m` : `${Math.round(s)}s`);

type Preset = "7" | "30" | "90" | "custom";

/** Mode buckets in fixed colour order (colour follows the mode, never its rank). */
const MODES: { key: string; label: string }[] = [
  { key: "Computer", label: "vs computer" },
  { key: "OneVsOne", label: "1v1" },
  { key: "Group", label: "Group" },
  { key: "Story", label: "Story" },
  { key: "Ranked", label: "Ranked" },
];

export default function AnalyticsPage() {
  const today = dayIn(new Date());
  const [preset, setPreset] = useState<Preset>("30");
  const [custom, setCustom] = useState({ from: addDays(today, -29), to: today });
  const [admins, setAdmins] = useState(false);
  const range = preset === "custom" ? custom : { from: addDays(today, -(Number(preset) - 1)), to: today };
  const data = useAdminData(() => adminOps.report(range.from, range.to, admins), `${range.from}|${range.to}|${admins}`);
  const r = data.data;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics"
        title="How the yard is doing"
        sub={
          <>
            Exact counts from PostgreSQL. A person is one player id (a guest who signs up stays the same person); bots never count{admins ? "" : ", admins are left out"}. Days are calendar days in {ZONE}.
          </>
        }
      />

      {/* One filter row scoping everything below. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-auto sm:min-w-[22rem]">
          <Segmented<Preset>
            label="Date range"
            value={preset}
            onChange={setPreset}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
              { value: "custom", label: "Custom" },
            ]}
          />
        </div>
        {preset === "custom" && (
          <div className="flex items-center gap-1.5">
            <input type="date" className="field !h-10 !w-auto !px-2 !text-sm" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />
            <span className="text-xs font-black text-muted">to</span>
            <input type="date" className="field !h-10 !w-auto !px-2 !text-sm" aria-label="To" value={custom.to} min={custom.from} max={today} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />
          </div>
        )}
        <label className="flex items-center gap-2 rounded-2xl bg-ink-deep/70 px-3 py-1.5 text-xs font-black text-cream/85">
          <Toggle on={admins} onChange={setAdmins} label="Include admins" size="sm" /> Include admins
        </label>
        <button className="btn3d dark sm" onClick={data.reload} disabled={data.loading}>
          <Icon name="refresh" size={16} /> Refresh
        </button>
        {r && (
          <span className="text-[11px] font-bold text-muted">
            {r.from} → {r.to} · computed in {r.queryMs} ms {data.loading && "· updating…"}
          </span>
        )}
      </div>

      {data.error !== undefined && !r ? <Unavailable error={data.error} what="Analytics" onRetry={data.reload} /> : !r ? <Spinner /> : <Report r={r} dim={data.loading} />}
    </div>
  );
}

function Report({ r, dim }: { r: AnalyticsReport; dim: boolean }) {
  const k = r.kpis;
  const days = r.active.map((a) => a.day);
  const revenueByDay = useMemo(() => {
    const m = new Map<string, { amount: number; web: number; play: number; lagos: number; orders: number; playOrders: number; lagosOrders: number; refunded: number; refunds: number }>();
    for (const x of r.revenue.filter((x) => x.currency === "NGN" || r.revenue.every((y) => y.currency === x.currency))) {
      const cur = m.get(x.day) ?? { amount: 0, web: 0, play: 0, lagos: 0, orders: 0, playOrders: 0, lagosOrders: 0, refunded: 0, refunds: 0 };
      const play = x.source === "google_play";
      const lagos = x.source === "lagos_life";
      m.set(x.day, {
        amount: cur.amount + x.amount,
        web: cur.web + (play || lagos ? 0 : x.amount),
        play: cur.play + (play ? x.amount : 0),
        lagos: cur.lagos + (lagos ? x.amount : 0),
        orders: cur.orders + x.orders,
        playOrders: cur.playOrders + (play ? x.orders : 0),
        lagosOrders: cur.lagosOrders + (lagos ? x.orders : 0),
        refunded: cur.refunded + x.refunded,
        refunds: cur.refunds + x.refunds,
      });
    }
    return m;
  }, [r.revenue]);
  const revenueTotal = [...revenueByDay.values()].reduce((a, x) => a + x.amount, 0);
  const playTotal = [...revenueByDay.values()].reduce((a, x) => a + x.play, 0);
  const lagosTotal = [...revenueByDay.values()].reduce((a, x) => a + x.lagos, 0);
  const refundedTotal = r.revenue.reduce((a, x) => a + x.refunded, 0);
  const modes = MODES.filter((m) => r.matches.some((x) => x.mode === m.key));
  const sessionsByDay = new Map(r.sessions.map((s) => [s.day, s]));
  const onlineByDay = new Map(r.online.map((o) => [o.day, o]));
  const duelsByDay = new Map(r.duels.map((d) => [d.day, d]));
  const signupsByDay = new Map(r.signups.map((s) => [s.day, s]));
  const reasons = useMemo(() => {
    const m = new Map<string, { reason: string; direction: string; category: string; coins: number; entries: number }>();
    for (const x of r.economyByReason) {
      const key = `${x.reason}|${x.direction}`;
      const cur = m.get(key) ?? { reason: x.reason, direction: x.direction, category: x.category, coins: 0, entries: 0 };
      cur.coins += x.coins;
      cur.entries += x.entries;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => b.coins - a.coins);
  }, [r.economyByReason]);

  const series = (vals: number[][], labels: string[]): Series[] => vals.map((v, i) => ({ key: labels[i], label: labels[i], color: SERIES[i], values: v }));

  return (
    <div className={`transition-opacity ${dim ? "opacity-60" : ""}`}>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Active people" value={fmtInt(k.activeUsers)} sub={`avg ${k.avgDau.toLocaleString("en-NG")} a day`} def="Distinct people (player ids) who used the app on at least one day in the range. Several sessions, tabs or devices on one day still count once." />
        <Kpi label="DAU · WAU · MAU" value={`${compact(k.dau)} · ${compact(k.wau)} · ${compact(k.mau)}`} sub={`on ${r.to}`} def="Distinct people active on the last day of the range, in the 7 days ending then, and in the 30 days ending then." tone="#86b6ef" />
        <Kpi label="Stickiness" value={pct(k.stickiness)} sub="average DAU ÷ MAU" def="For each day, people active that day divided by people active in the 30 days ending that day; averaged over the range. Higher means people come back more often." />
        <Kpi label="New people" value={fmtInt(k.newGuests + k.newAccounts)} sub={`${fmtInt(k.newAccounts)} accounts · ${fmtInt(k.newGuests)} guests`} def="People who first arrived in the range: as a guest, or straight into an account. A guest who later signs up is still counted once here (as a guest)." tone="#4cf0a8" />
        <Kpi label="Guest → account" value={pct(k.conversionRate)} sub={`${fmtInt(k.conversions)} sign-ups from guests in range`} def="Of the guests who arrived in the range, the share who have signed up since (same player id). The sub-line counts guest sign-ups that happened in the range, whenever the guest arrived." />
        <Kpi label="Online" value={`${fmtInt(k.onlineNow)} now`} sub={`peak ${fmtInt(k.peakOnline)}${k.peakOnlineAt ? ` · ${new Date(k.peakOnlineAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}` : ""} · ${fmtInt(k.inMatchNow)} in a match`} def="People (not bots or admins) with the app open right now, and the highest per-minute sample in the range." tone="#4cf0a8" />
        <Kpi label="Matches" value={compact(k.matches)} sub={`${compact(k.duels)} slap duels`} def="Finished matches (completed or abandoned) with at least one counted person at the table, by the day they ended." tone="#ffd34d" />
        <Kpi label="Avg session" value={mins(k.avgSessionSeconds)} sub={`${compact(k.sessions)} sessions`} def="From first lobby connection to last disconnect, any tab or device; a reconnect within 5 minutes continues the same session. Sessions that started in the range." />
        <Kpi label="Coins earned" value={compact(k.coinsEarned)} sub={`${compact(k.coinsSpent)} spent`} def="Game Coins credited for play and rewards (match rewards, daily chest, story clears, starter coins) vs debited for the shop, premium names and auction wins. From the ledger." tone="#ffd34d" />
        <Kpi label="Coins bought" value={compact(k.coinsBought)} sub={`${compact(k.coinsGifted)} gifted · ${compact(k.coinsTakenBack)} taken back`} def="Coins credited by fulfilled coin-pack orders; admin grants and deductions are shown separately. From the ledger." tone="#ffd34d" />
        <Kpi label="Revenue" value={`₦${compact(revenueTotal)}`} sub={`₦${compact(playTotal)} via Google Play${lagosTotal ? ` · ₦${compact(lagosTotal)} via Lagos Life` : ""} · ₦${compact(refundedTotal)} refunded`} def="Coin packs bought in the range: web checkout orders (amount charged, on the day fulfilled), Android in-app purchases through Google Play (Google's listed price, before its fee, on the day credited) and Lagos Life pay-sheet sales (amount paid, before Vatar's 30% share, on the day credited). Web refunds are on the day refunded." tone="#4cf0a8" />
        <Kpi
          label="Lagos Life"
          value={fmtInt(k.activeLagosLife ?? 0)}
          sub={`${fmtInt(k.newLagosLife ?? 0)} new${lagosTotal ? ` · ₦${compact(lagosTotal)} sales` : ""}`}
          def="People who played inside Lagos Life's Games app in the range (accounts made there; they are never counted as web), how many of those accounts are new in the range, and Lagos Life pay-sheet sales (before Vatar's 30% share)."
          tone="#f5c443"
        />
        <Kpi label="Devices" value={k.distinctDevices == null ? "—" : fmtInt(k.distinctDevices)} sub="signed in or up in range" def="Distinct devices seen at sign-up, guest start or sign-in in the range (account security records). Shown when that data exists." />
      </section>

      <Platforms r={r} days={days} />

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <ChartCard
          title="Active people"
          def="DAU: distinct people active that day. WAU and MAU: distinct people active in the 7 and 30 days ending that day. Exact counts, not estimates."
          csv={{ name: `active-${r.from}-${r.to}`, rows: r.active.map((a) => ({ day: a.day, dau: a.dau, wau: a.wau, mau: a.mau, stickiness: a.stickiness })) }}
        >
          <LineChart days={days} series={series([r.active.map((a) => a.mau), r.active.map((a) => a.wau), r.active.map((a) => a.dau)], ["MAU", "WAU", "DAU"])} extra={(i) => [{ label: "stickiness", value: pct(r.active[i].stickiness) }]} />
        </ChartCard>

        <ChartCard
          title="New people"
          def="People who arrived each day: straight into an account on the web or the app, into an account by opening the game inside Lagos Life, or as a guest. Guest sign-ups (conversions) are listed in the tooltip and table on the day they signed up."
          csv={{ name: `signups-${r.from}-${r.to}`, rows: r.signups.map((s) => ({ day: s.day, guests: s.guests, accounts: s.accounts, lagos_life_accounts: s.lagosLife ?? 0, guest_signups: s.conversions })) }}
        >
          <ColumnChart
            days={days}
            series={series(
              [r.signups.map((s) => s.accounts - (s.lagosLife ?? 0)), r.signups.map((s) => s.guests), r.signups.map((s) => s.lagosLife ?? 0)],
              ["Accounts", "Guests", "Lagos Life"],
            )}
            extra={(i) => [{ label: "guests signed up", value: fmtInt(signupsByDay.get(days[i])?.conversions ?? 0) }]}
          />
        </ChartCard>

        <ChartCard
          title="Matches by mode"
          def="Finished matches each day by mode: against the computer, 1v1 between people, group tables, story levels and ranked."
          csv={{ name: `matches-${r.from}-${r.to}`, rows: r.matches.map((m) => ({ day: m.day, mode: m.mode, matches: m.matches })) }}
        >
          <ColumnChart
            days={days}
            series={MODES.map((m, i) => ({ key: m.key, label: m.label, color: SERIES[i], values: days.map((d) => r.matches.find((x) => x.day === d && x.mode === m.key)?.matches ?? 0) })).filter((s) => modes.some((m) => m.key === s.key))}
          />
        </ChartCard>

        <ChartCard
          title="Concurrent players"
          def="Highest per-minute count of people online each day (lobby connected; bots and admins excluded), and the most of them in a match at the same minute."
          csv={{ name: `online-${r.from}-${r.to}`, rows: days.map((d) => ({ day: d, peak_online: onlineByDay.get(d)?.peak ?? 0, peak_in_match: onlineByDay.get(d)?.peakInMatch ?? 0, samples: onlineByDay.get(d)?.samples ?? 0 })) }}
        >
          <LineChart days={days} series={series([days.map((d) => onlineByDay.get(d)?.peak ?? 0), days.map((d) => onlineByDay.get(d)?.peakInMatch ?? 0)], ["Peak online", "In a match"])} />
        </ChartCard>

        <ChartCard
          title="Session length"
          def="Average session length by the day it started; the median and the number of sessions are in the tooltip and table."
          csv={{ name: `sessions-${r.from}-${r.to}`, rows: days.map((d) => ({ day: d, sessions: sessionsByDay.get(d)?.sessions ?? 0, people: sessionsByDay.get(d)?.players ?? 0, avg_seconds: sessionsByDay.get(d)?.avgSeconds ?? 0, median_seconds: sessionsByDay.get(d)?.medianSeconds ?? 0 })) }}
        >
          <LineChart
            days={days}
            series={series([days.map((d) => (sessionsByDay.get(d)?.avgSeconds ?? 0) / 60)], ["Avg minutes"])}
            format={(n) => `${n.toFixed(n < 10 ? 1 : 0)}m`}
            extra={(i) => [
              { label: "median", value: mins(sessionsByDay.get(days[i])?.medianSeconds ?? 0) },
              { label: "sessions", value: fmtInt(sessionsByDay.get(days[i])?.sessions ?? 0) },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Coin flows"
          def="Game Coins per day from the ledger: earned by play and rewards, spent in the shop, on names and auctions, bought with money, and gifted by admins. Duel transfers and refunds are in the table."
          csv={{ name: `economy-${r.from}-${r.to}`, rows: r.economy.map((e) => ({ day: e.day, earned: e.earned, spent: e.spent, bought: e.bought, gifted: e.gifted, taken_back: e.takenBack, duel_won: e.duelWon, duel_lost: e.duelLost, reversed: e.reversed, other: e.other })) }}
        >
          <LineChart days={days} series={series([r.economy.map((e) => e.earned), r.economy.map((e) => e.spent), r.economy.map((e) => e.bought), r.economy.map((e) => e.gifted)], ["Earned", "Spent", "Bought", "Gifted"])} />
        </ChartCard>

        <ChartCard
          title="Revenue"
          def="Coin packs bought each day (NGN): web checkout orders (amount charged), Google Play in-app purchases (Google's listed price, before its 15% fee) and Lagos Life pay-sheet sales (amount paid, before Vatar's 30% share). Refunds of web orders are in the tooltip and table, on the day they were paid back."
          csv={{ name: `revenue-${r.from}-${r.to}`, rows: r.revenue.map((x) => ({ day: x.day, source: x.source ?? "web", currency: x.currency, orders: x.orders, amount: x.amount, refunds: x.refunds, refunded: x.refunded })) }}
        >
          <ColumnChart
            days={days}
            series={series(
              [days.map((d) => revenueByDay.get(d)?.web ?? 0), days.map((d) => revenueByDay.get(d)?.play ?? 0), days.map((d) => revenueByDay.get(d)?.lagos ?? 0)],
              ["Web", "Google Play", "Lagos Life"],
            )}
            format={(n) => `₦${compact(n)}`}
            extra={(i) => [
              { label: "orders", value: fmtInt(revenueByDay.get(days[i])?.orders ?? 0) },
              { label: "of them on Google Play", value: fmtInt(revenueByDay.get(days[i])?.playOrders ?? 0) },
              { label: "of them in Lagos Life", value: fmtInt(revenueByDay.get(days[i])?.lagosOrders ?? 0) },
              { label: "refunded", value: `₦${compact(revenueByDay.get(days[i])?.refunded ?? 0)}` },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Slap duels"
          def="Duels played at the end of matches each day; coins people won and lost in them (ledger transfers) are in the tooltip and table."
          csv={{ name: `duels-${r.from}-${r.to}`, rows: r.duels.map((d) => ({ day: d.day, duels: d.duels, coins_won: d.coinsWon, coins_lost: d.coinsLost })) }}
        >
          <ColumnChart
            days={days}
            series={series([days.map((d) => duelsByDay.get(d)?.duels ?? 0)], ["Duels"])}
            extra={(i) => [
              { label: "coins won", value: fmtInt(duelsByDay.get(days[i])?.coinsWon ?? 0) },
              { label: "coins lost", value: fmtInt(duelsByDay.get(days[i])?.coinsLost ?? 0) },
            ]}
          />
        </ChartCard>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.2fr_1fr]">
        <ChartCard
          title="Retention by first day"
          def="People grouped by the day they first arrived (guest or account). D1, D7, D30: the share active again exactly 1, 7 and 30 days later. Blank until that day has come."
          csv={{ name: `retention-${r.from}-${r.to}`, rows: r.retention.map((c) => ({ first_day: c.day, people: c.size, d1: c.d1 ?? "", d7: c.d7 ?? "", d30: c.d30 ?? "" })) }}
        >
          <Retention r={r} />
        </ChartCard>

        <ChartCard
          title="Story funnel"
          def="People who played (reached) and cleared each of the 16 levels, all time. Cleared in the range is in the table."
          csv={{ name: "story-funnel", rows: r.storyFunnel.map((s) => ({ level: s.number, id: s.levelId, opponent: s.opponent, reached: s.reached, cleared: s.cleared, cleared_in_range: s.clearedInRange })) }}
        >
          <PairedBars rows={r.storyFunnel.map((s) => ({ label: `${s.number}. ${s.opponent}`, a: s.reached, b: s.cleared }))} a={{ label: "Reached", color: SERIES[0] }} b={{ label: "Cleared", color: SERIES[2] }} />
        </ChartCard>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <ChartCard
          title="Top players"
          def="The 25 people with the most finished matches in the range, with wins, Round Points and coins from those matches, and how many days they were active."
          csv={{ name: `top-players-${r.from}-${r.to}`, rows: r.topPlayers.map((p) => ({ player: p.displayName, username: p.username ?? "", role: p.role, matches: p.matches, wins: p.wins, round_points: p.roundPoints, coins: p.coins, active_days: p.activeDays, id: p.playerId })) }}
        >
          <TopPlayers r={r} />
        </ChartCard>

        <ChartCard
          title="Coins by ledger reason"
          def="Every Game Coin credit and debit in the range grouped by its ledger reason, and the bucket it counts toward above. Holds and releases (temporary) are left out."
          csv={{ name: `ledger-reasons-${r.from}-${r.to}`, rows: r.economyByReason.map((x) => ({ day: x.day, reason: x.reason, direction: x.direction, bucket: x.category, coins: x.coins, entries: x.entries })) }}
        >
          <ul className="divide-y divide-white/5 rounded-xl bg-ink-deep/60 text-xs">
            {reasons.length === 0 && <li className="px-3 py-3 font-bold text-muted">No coin movements in this range.</li>}
            {reasons.map((x) => (
              <li key={`${x.reason}|${x.direction}`} className="flex items-center gap-2 px-3 py-1.5">
                <span className={`w-4 text-center font-black ${x.direction === "Credit" ? "text-green-glow" : "text-coral"}`}>{x.direction === "Credit" ? "+" : "−"}</span>
                <span className="min-w-0 flex-1 truncate font-bold text-cream/90">{x.reason.replaceAll("_", " ")}</span>
                <span className="rounded-full bg-white/5 px-1.5 text-[10px] font-black uppercase tracking-wider text-muted">{x.category.replaceAll("_", " ")}</span>
                <span className="digits w-20 text-right font-black text-soft">{x.coins.toLocaleString("en-NG")}</span>
              </li>
            ))}
          </ul>
        </ChartCard>
      </div>

      <p className="mt-4 text-[11px] font-bold text-muted">
        Generated {new Date(r.generatedAt).toLocaleString("en-NG")} · cached for a minute · definitions in docs/analytics.md
      </p>
    </div>
  );
}

function Retention({ r }: { r: AnalyticsReport }) {
  const rows = [...r.retention].reverse();
  if (!rows.length) return <p className="py-2 text-xs font-bold text-muted">Nobody new arrived in this range.</p>;
  const cell = (n: number | null | undefined, size: number) => {
    if (n === null || n === undefined) return <td className="px-1 py-0.5 text-center text-muted/60">·</td>;
    const share = size ? n / size : 0;
    return (
      <td className="px-0.5 py-0.5">
        <span className="digits block rounded-md px-1.5 py-1 text-center text-[11px] font-black" style={{ background: heat(share), color: share > 0.55 ? palette.inkDeep : palette.soft }} title={`${n} of ${size}`}>
          {pct(share)}
        </span>
      </td>
    );
  };
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-left text-[11px]">
        <thead className="sticky top-0 bg-[#141a3d]">
          <tr className="text-muted">
            <th className="px-1 py-1 font-black uppercase tracking-wider">First day</th>
            <th className="px-1 py-1 text-right font-black uppercase tracking-wider">People</th>
            <th className="px-1 py-1 text-center font-black uppercase tracking-wider">D1</th>
            <th className="px-1 py-1 text-center font-black uppercase tracking-wider">D7</th>
            <th className="px-1 py-1 text-center font-black uppercase tracking-wider">D30</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.day}>
              <td className="whitespace-nowrap px-1 font-bold text-cream/85">{c.day}</td>
              <td className="digits px-1 text-right font-black text-soft">{c.size.toLocaleString("en-NG")}</td>
              {cell(c.d1, c.size)}
              {cell(c.d7, c.size)}
              {cell(c.d30, c.size)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PLATFORMS = [
  { key: "web", label: "Web", color: "#86b6ef" },
  { key: "android", label: "Android", color: "#4cf0a8" },
  { key: "ios", label: "iOS", color: "#ffd34d" },
  { key: "lagoslife", label: "Lagos Life", color: "#f5c443" },
];

/** Web vs mobile vs Lagos Life: who used each app and who played on it, as totals for the range and per day. */
function Platforms({ r, days }: { r: AnalyticsReport; days: string[] }) {
  const p = r.platforms;
  if (!p) return null;
  const total = (key: string) => p.totals.find((t) => t.platform === key) ?? { platform: key, active: 0, played: 0, matches: 0 };
  const mobile = ["android", "ios"].map(total).reduce((a, t) => ({ active: a.active + t.active, played: a.played + t.played, matches: a.matches + t.matches }), { active: 0, played: 0, matches: 0 });
  const web = total("web");
  const lagos = total("lagoslife");
  const shown = PLATFORMS.filter((x) => !["ios", "lagoslife"].includes(x.key) || total(x.key).active + total(x.key).played > 0);
  const at = (d: string, key: string) => p.days.find((x) => x.day === d && x.platform === key);
  return (
    <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_1.6fr]">
      <section className="grid grid-cols-2 gap-3 self-start">
        <Kpi label="Played on web" value={fmtInt(web.played)} sub={`${fmtInt(web.active)} used it · ${compact(web.matches)} matches`} def="People who sat down at a match from the website in the range (and how many opened the site at all), and the matches they played there." tone="#86b6ef" />
        <Kpi label="Played on mobile" value={fmtInt(mobile.played)} sub={`${fmtInt(mobile.active)} used it · ${compact(mobile.matches)} matches`} def="People who sat down at a match from the Android or iOS app in the range (including offline games against the computer), how many opened the app, and the matches played there." tone="#4cf0a8" />
        <Kpi label="Web only · mobile only" value={`${fmtInt(p.webOnly)} · ${fmtInt(p.mobileOnly)}`} sub="people in the range" def="People who used only the website, and people who used only the phone app, in the range." />
        <Kpi label="Both" value={fmtInt(p.both)} sub="used web and mobile" def="People who used the website and the phone app in the range (same player id)." tone="#ffd34d" />
        <Kpi
          label="Played in Lagos Life"
          value={fmtInt(lagos.played)}
          sub={`${fmtInt(p.lagosLife ?? lagos.active)} used it · ${compact(lagos.matches)} matches`}
          def="People who sat down at a match inside Lagos Life's Games app in the range, how many opened the game there, and the matches they played. Lagos Life accounts only play there, so they are never counted as web."
          tone="#f5c443"
        />
      </section>
      <ChartCard
        title="Web vs mobile vs Lagos Life"
        def="People who played at least one match each day, by the app they sat down from (a player on both counts once in each; Lagos Life is its own column). How many opened each app and the matches played are in the tooltip and table. Older app builds are recognised by their network signature."
        csv={{ name: `platforms-${r.from}-${r.to}`, rows: p.days.map((x) => ({ day: x.day, platform: x.platform, used: x.active, played: x.played, matches: x.matches })) }}
      >
        <ColumnChart
          days={days}
          series={shown.map((x) => ({ key: x.key, label: `Played · ${x.label}`, color: x.color, values: days.map((d) => at(d, x.key)?.played ?? 0) }))}
          extra={(i) => shown.flatMap((x) => [{ label: `${x.label}: used`, value: fmtInt(at(days[i], x.key)?.active ?? 0) }, { label: `${x.label}: matches`, value: fmtInt(at(days[i], x.key)?.matches ?? 0) }])}
        />
      </ChartCard>
    </div>
  );
}

function TopPlayers({ r }: { r: AnalyticsReport }) {
  if (!r.topPlayers.length) return <p className="py-2 text-xs font-bold text-muted">No finished matches in this range.</p>;
  return (
    <ol className="max-h-80 divide-y divide-white/5 overflow-auto rounded-xl bg-ink-deep/60 text-xs">
      {r.topPlayers.map((p, i) => (
        <li key={p.playerId} className="flex items-center gap-2 px-3 py-1.5">
          <span className="digits w-5 text-right font-black text-muted">{i + 1}</span>
          <Link href={`/admin/players?q=${encodeURIComponent(p.username ?? p.displayName)}`} className="min-w-0 flex-1 truncate font-black text-cream hover:text-yellow">
            {p.displayName} {p.username && <span className="font-bold text-muted">@{p.username}</span>}
            {p.role === "guest" && <span className="ml-1 rounded-full bg-white/5 px-1.5 text-[10px] uppercase text-muted">guest</span>}
            {p.lagosLife && <span className="ml-1 rounded-full bg-[#f5c443]/15 px-1.5 text-[10px] font-black uppercase text-[#f5c443]">Lagos Life</span>}
          </Link>
          <span className="digits w-24 text-right font-bold text-soft">
            {p.matches} <span className="text-muted">m</span> · {p.wins} <span className="text-muted">w</span>
          </span>
          <span className="digits hidden w-16 text-right font-bold text-muted sm:inline">{p.activeDays}d</span>
        </li>
      ))}
    </ol>
  );
}
