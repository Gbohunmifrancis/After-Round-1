"use client";

import { useState } from "react";
import { admin, type ErrorIssue } from "@/lib/admin";
import { Kpi } from "../analytics/charts";
import { EmptyState, PageHeader, Segmented, Spinner, Toggle, Unavailable, timeAgo, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
type Source = "all" | "api" | "web" | "app";
type Period = "1h" | "24h" | "7d" | "14d";

const SOURCE_LABEL: Record<ErrorIssue["source"], string> = { api: "Server", web: "Web", app: "App" };
const SOURCE_TONE: Record<ErrorIssue["source"], string> = { api: "bg-sky/15 text-sky", web: "bg-yellow/15 text-yellow", app: "bg-green-glow/15 text-green-glow" };
const PERIOD_LABEL: Record<Period, string> = { "1h": "last hour", "24h": "last 24h", "7d": "last 7 days", "14d": "last 14 days" };

/**
 * Open problems from Sentry (server, web and app), read-only: totals, the problems with how often and how many players they hit, and a
 * link to each in Sentry for the full details. Backed by GET /admin/errors (backend Infrastructure/SentryIssues.cs).
 */
export default function ErrorsPage() {
  const [source, setSource] = useState<Source>("all");
  const [period, setPeriod] = useState<Period>("24h");
  const [lagos, setLagos] = useState(false);
  const view = useAdminData(() => admin.errors(source, period, lagos), `errors:${source}:${period}:${lagos}`);
  const data = view.data;
  const t = data?.totals;

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Sentry" title="Errors" sub="Open problems from the server, the web and the app. Read-only: open one in Sentry for the full details." />

      {view.error && !data ? (
        <Unavailable error={view.error} what="the errors" onRetry={view.reload} />
      ) : !data ? (
        <Spinner label="Asking Sentry" />
      ) : !data.configured ? (
        <section className="panel flat space-y-2 p-4">
          <h2 className="heading text-lg">Sentry isn&apos;t connected yet</h2>
          <p className="text-sm text-cream/85">Set these on Railway (the api service&apos;s Variables), then redeploy the API:</p>
          <ul className="space-y-1">
            {data.missing.map((m) => (
              <li key={m}>
                <code className="rounded-lg bg-ink-deep px-2 py-0.5 text-sm text-yellow">{m}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label={`Errors · ${PERIOD_LABEL[period]}`} value={t ? t.events.toLocaleString("en-NG") : "—"} sub={t ? `across ${t.problems} open ${t.problems === 1 ? "problem" : "problems"}` : undefined} def="Error events in the window, summed over the open problems shown." tone={palette.coral} />
            <Kpi label="Players affected" value={t ? t.players.toLocaleString("en-NG") : "—"} sub={PERIOD_LABEL[period]} def="Players who hit each problem (by a scrambled player id), summed over the problems: someone who hit two problems counts twice." />
            <Kpi label="New" value={t ? t.newProblems.toLocaleString("en-NG") : "—"} sub={`first seen in the ${PERIOD_LABEL[period]}`} def="Open problems Sentry saw for the first time in the window." tone={palette.yellow} />
            <Kpi label="Lagos Life" value={t ? t.lagosLifeEvents.toLocaleString("en-NG") : "—"} sub="errors from inside Lagos Life" def="Error events from players inside Lagos Life (tagged platform: lagoslife)." tone="#2fc28a" />
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Where" value={source} onChange={setSource} options={[{ value: "all", label: "All" }, { value: "api", label: "Server" }, { value: "web", label: "Web" }, { value: "app", label: "App" }]} />
            <Segmented label="Window" value={period} onChange={setPeriod} options={[{ value: "1h", label: "1h" }, { value: "24h", label: "24h" }, { value: "7d", label: "7 days" }, { value: "14d", label: "14 days" }]} />
            <label className="ml-auto flex items-center gap-2 text-xs font-bold text-muted">
              Only Lagos Life <Toggle on={lagos} onChange={setLagos} label="Only Lagos Life" size="sm" />
            </label>
          </div>

          {data.error ? (
            <p className="rounded-2xl bg-coral/15 p-3 text-sm font-bold text-coral">{data.error}</p>
          ) : data.issues.length === 0 ? (
            <EmptyState icon="check" title="No open problems">
              Nothing is broken {source === "all" ? "anywhere" : `on the ${SOURCE_LABEL[source as ErrorIssue["source"]].toLowerCase()}`} in the {PERIOD_LABEL[period]}
              {lagos ? " for Lagos Life players" : ""}.
            </EmptyState>
          ) : (
            <div className={`overflow-x-auto rounded-2xl bg-ink-card transition-opacity ${view.loading ? "opacity-60" : ""}`}>
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-black/25 text-[10px] font-black uppercase tracking-[0.14em] text-muted">
                  <tr>
                    <th className="w-[52%] px-3 py-2.5">Problem</th>
                    <th className="px-3 py-2.5">Where</th>
                    <th className="px-3 py-2.5 text-right">Events</th>
                    <th className="px-3 py-2.5 text-right">Players</th>
                    <th className="px-3 py-2.5">Last seen</th>
                    <th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {data.issues.map((i) => (
                    <tr key={i.id} className="border-t border-white/5 align-top">
                      <td className="px-3 py-2.5">
                        <div className={`font-black ${i.level === "warning" ? "text-yellow" : "text-coral"}`}>{i.title}</div>
                        <div className="mt-0.5 text-[11px] font-bold text-muted">
                          {i.culprit}
                          {i.isNew && <span className="ml-1.5 rounded-full bg-coral/20 px-1.5 py-px text-[10px] font-black text-coral">NEW</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`mr-1 rounded-full px-2 py-0.5 text-[10px] font-black ${SOURCE_TONE[i.source]}`}>{SOURCE_LABEL[i.source]}</span>
                        {i.lagosLife && <span className="rounded-full bg-[#109a5c]/25 px-2 py-0.5 text-[10px] font-black text-[#2fc28a]">Lagos Life</span>}
                      </td>
                      <td className="digits px-3 py-2.5 text-right font-black">{i.events.toLocaleString("en-NG")}</td>
                      <td className="digits px-3 py-2.5 text-right font-black">{i.players ? i.players.toLocaleString("en-NG") : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-bold">{timeAgo(i.lastSeen)}</td>
                      <td className="px-3 py-2.5">
                        {i.permalink && (
                          <a href={i.permalink} target="_blank" rel="noreferrer" className="whitespace-nowrap font-black text-sky hover:underline">
                            Open ↗
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
