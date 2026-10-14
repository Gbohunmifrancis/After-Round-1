"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { admin } from "@/lib/admin";
import { EmptyState, PageHeader, SearchField, Spinner, Unavailable, fmtTime, timeAgo, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
const AREA_COLOR: Record<string, string> = {
  catalog: palette.greenGlow,
  asset: palette.sky,
  username: palette.yellow,
  coins: palette.gold,
  flags: palette.coral,
};

function areaOf(action: string) {
  return action.split(".")[0] ?? action;
}

export default function AuditPage() {
  const [take, setTake] = useState(200);
  const log = useAdminData(() => admin.audit(take), `audit-${take}`);
  const [q, setQ] = useState("");
  const [area, setArea] = useState("all");

  const all = log.data ?? [];
  const areas = [...new Set(all.map((e) => areaOf(e.action)))].sort();
  const needle = q.trim().toLowerCase();
  const shown = all.filter((e) => (area === "all" || areaOf(e.action) === area) && (!needle || `${e.actor} ${e.action} ${e.target} ${e.detail ?? ""}`.toLowerCase().includes(needle)));

  return (
    <div>
      <PageHeader eyebrow="Audit log" title="Who did what" sub="Every catalogue edit, upload, name, coin adjustment and game flag change, newest first." right={<button className="btn3d dark sm" onClick={log.reload}><Icon name="refresh" size={16} /> Refresh</button>} />

      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <SearchField value={q} onChange={setQ} placeholder="Search actor, action, target or detail" />
        <select className="field !h-11 sm:!w-40" value={take} onChange={(e) => setTake(Number(e.target.value))} aria-label="How many">
          {[100, 200, 500, 2000].map((n) => (
            <option key={n} value={n}>
              Last {n}
            </option>
          ))}
        </select>
      </div>
      <div className="scrollbar-none -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Area">
        {["all", ...areas].map((a) => (
          <button
            key={a}
            role="tab"
            aria-selected={area === a}
            onClick={() => setArea(a)}
            className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-black capitalize ${area === a ? "text-ink shadow-[0_3px_0_rgba(0,0,0,.35)]" : "bg-ink-soft text-muted"}`}
            style={area === a ? { background: a === "all" ? palette.greenGlow : (AREA_COLOR[a] ?? palette.muted) } : undefined}
          >
            {a}
          </button>
        ))}
      </div>

      {log.error !== undefined && !log.data ? (
        <Unavailable error={log.error} what="The audit log" onRetry={log.reload} />
      ) : !log.data ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <EmptyState icon="clock" title={all.length ? "Nothing matches" : "No admin actions yet"}>
          {all.length ? "Try another search." : "Changes made here show up straight away."}
        </EmptyState>
      ) : (
        <ol className="panel flat divide-y divide-white/5 overflow-hidden p-0">
          {shown.map((e, i) => {
            const c = AREA_COLOR[areaOf(e.action)] ?? palette.muted;
            return (
              <li key={`${e.at}-${i}`} className="grid gap-x-3 gap-y-1 px-3 py-2.5 sm:grid-cols-[7.5rem_9rem_minmax(0,1fr)] sm:items-baseline">
                <span className="text-[11px] font-bold text-muted" title={e.at}>
                  {fmtTime(e.at)} <span className="opacity-70 sm:block">{timeAgo(e.at)}</span>
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-start">
                  <span className="rounded-full px-2 py-0.5 text-[10px] font-black" style={{ color: c, background: `${c}1f`, boxShadow: `inset 0 0 0 1.5px ${c}77` }}>
                    {e.action}
                  </span>
                  <span className="truncate text-[11px] font-black text-cream/90">{e.actor}</span>
                </span>
                <span className="min-w-0">
                  <code className="block truncate text-xs font-bold text-soft">{e.target}</code>
                  {e.detail && <span className="block break-words text-[11px] font-semibold text-muted">{e.detail}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
