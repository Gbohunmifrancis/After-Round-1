"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Glyph } from "../_components/ui";

import { palette } from "@/lib/palette";
/*
 * Small SVG charts for the admin Analytics page (dark "back room" surface). Method: the dataviz skill — one axis, thin marks
 * (2px lines, <=24px columns with 4px rounded caps and a 2px surface gap between stacked segments), recessive hairline grid, a
 * legend for 2+ series, a crosshair tooltip on lines and a per-column tooltip on bars, a table view and CSV for every chart.
 * Categorical slots are the validated dark steps (validate_palette.js --mode dark --surface #0f1433: all checks pass), assigned
 * in fixed order and kept per entity.
 */

export const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300"] as const;
const GRID = "rgba(154,163,199,.16)";
const AXIS = palette.muted;
const SURFACE = "#0f1433";

export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-NG");
export const compact = (n: number) =>
  Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M` : Math.abs(n) >= 10_000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K` : fmtInt(n);

/** Clean y ticks: 0 .. a round max, 3-5 steps. */
function ticks(max: number) {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

const shortDay = (d: string) => {
  const [, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`;
};

export function Legend({ series, kind }: { series: Pick<Series, "key" | "label" | "color">[]; kind: "line" | "bar" }) {
  if (series.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-bold text-cream/85">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          {kind === "line" ? <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} /> : <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />}
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function Tooltip({ x, width, title, rows }: { x: number; width: number; title: string; rows: { label: string; color?: string; value: string }[] }) {
  const left = Math.min(Math.max(x + 12, 4), Math.max(4, width - 184));
  return (
    <div className="pointer-events-none absolute top-1 z-10 w-[180px] rounded-xl bg-[#060920]/95 px-2.5 py-2 text-[11px] shadow-[0_8px_20px_rgba(0,0,0,.5)] ring-1 ring-white/10" style={{ left }} role="status">
      <div className="mb-1 font-black text-muted">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-1.5">
          {r.color && <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: r.color }} />}
          <span className="digits text-[13px] font-black text-soft">{r.value}</span>
          <span className="truncate font-bold text-cream/70">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

interface XYProps {
  days: string[];
  series: Series[];
  height?: number;
  format?: (n: number) => string;
  /** Extra tooltip rows per day index (values that aren't plotted). */
  extra?: (i: number) => { label: string; value: string }[];
}

const PAD = { l: 40, r: 12, t: 10, b: 24 };

function XAxis({ days, x, h }: { days: string[]; x: (i: number) => number; h: number }) {
  const every = Math.max(1, Math.ceil(days.length / 7));
  return (
    <g>
      {days.map((d, i) =>
        i % every === 0 || i === days.length - 1 ? (
          <text key={d} x={x(i)} y={h - 6} textAnchor="middle" fontSize={10} fill={AXIS} fontWeight={700}>
            {shortDay(d)}
          </text>
        ) : null,
      )}
    </g>
  );
}

function YGrid({ t, y, w, format }: { t: number[]; y: (v: number) => number; w: number; format: (n: number) => string }) {
  return (
    <g>
      {t.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
          <text x={PAD.l - 6} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill={AXIS} fontWeight={700}>
            {format(v)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** Lines over days with a crosshair tooltip listing every series. */
/** Shown over a chart whose values are all zero, so an empty range reads as "nothing happened", not as a broken chart. */
function EmptyNote({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-xs font-black text-muted">Nothing in this range yet</p>;
}

export function LineChart({ days, series, height = 220, format = compact, extra }: XYProps) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const t = ticks(max);
  const top = t[t.length - 1] || 1;
  const n = days.length;
  const x = (i: number) => PAD.l + (n <= 1 ? (w - PAD.l - PAD.r) / 2 : (i * (w - PAD.l - PAD.r)) / (n - 1));
  const y = (v: number) => PAD.t + (1 - v / top) * (height - PAD.t - PAD.b);
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left + PAD.l;
    setHover(n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / (w - PAD.l - PAD.r)) * (n - 1)))));
  };
  return (
    <div>
      <Legend series={series} kind="line" />
      <div ref={ref} className="relative">
        {w > 0 && (
          <svg width={w} height={height} role="img" aria-label={`${series.map((s) => s.label).join(", ")} by day`}>
            <YGrid t={t} y={y} w={w} format={format} />
            <XAxis days={days} x={x} h={height} />
            {series.map((s) => (
              <g key={s.key}>
                <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
                {n > 0 && <circle cx={x(n - 1)} cy={y(s.values[n - 1] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />}
              </g>
            ))}
            {hover !== null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={height - PAD.b} stroke="rgba(255,249,238,.35)" strokeWidth={1} />
                {series.map((s) => (
                  <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />
                ))}
              </g>
            )}
            <rect
              x={PAD.l}
              y={0}
              width={Math.max(0, w - PAD.l - PAD.r)}
              height={height}
              fill="transparent"
              tabIndex={0}
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(n - 1)}
              onBlur={() => setHover(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n - 1) - 1));
                if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? 0) + 1));
              }}
            />
          </svg>
        )}
        <EmptyNote show={max === 0} />
        {hover !== null && w > 0 && (
          <Tooltip
            x={x(hover)}
            width={w}
            title={shortDay(days[hover])}
            rows={[...series.map((s) => ({ label: s.label, color: s.color, value: format(s.values[hover] ?? 0) })), ...(extra?.(hover) ?? [])]}
          />
        )}
      </div>
    </div>
  );
}

/** Stacked columns over days (2px surface gap between segments, 4px rounded cap on the top segment), a tooltip per column. */
export function ColumnChart({ days, series, height = 220, format = compact, extra }: XYProps) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const totals = days.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const t = ticks(Math.max(0, ...totals));
  const top = t[t.length - 1] || 1;
  const n = days.length;
  const band = (w - PAD.l - PAD.r) / Math.max(1, n);
  const bw = Math.max(2, Math.min(24, band - 2));
  const x = (i: number) => PAD.l + band * i + band / 2;
  const y = (v: number) => PAD.t + (1 - v / top) * (height - PAD.t - PAD.b);
  const base = y(0);
  return (
    <div>
      <Legend series={series} kind="bar" />
      <div ref={ref} className="relative">
        {w > 0 && (
          <svg width={w} height={height} role="img" aria-label={`${series.map((s) => s.label).join(", ")} by day`}>
            <YGrid t={t} y={y} w={w} format={format} />
            <XAxis days={days} x={x} h={height} />
            {days.map((d, i) => {
              let acc = 0;
              const segs = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((z) => z.v > 0);
              return (
                <g key={d} opacity={hover === null || hover === i ? 1 : 0.55}>
                  {segs.map(({ s, v }, k) => {
                    const y0 = y(acc);
                    acc += v;
                    const y1 = y(acc);
                    const gap = k > 0 ? 2 : 0;
                    const hgt = Math.max(0, y0 - y1 - gap);
                    const last = k === segs.length - 1;
                    const r = last ? Math.min(4, hgt / 2, bw / 2) : 0;
                    const xl = x(i) - bw / 2;
                    const yTop = y1;
                    const yBot = y0 - gap;
                    // Rounded top corners only; square at the baseline.
                    const path = `M${xl},${yBot} L${xl},${yTop + r} Q${xl},${yTop} ${xl + r},${yTop} L${xl + bw - r},${yTop} Q${xl + bw},${yTop} ${xl + bw},${yTop + r} L${xl + bw},${yBot} Z`;
                    return <path key={s.key} d={path} fill={s.color} />;
                  })}
                  <rect
                    x={x(i) - band / 2}
                    y={PAD.t}
                    width={band}
                    height={base - PAD.t}
                    fill="transparent"
                    tabIndex={0}
                    aria-label={`${shortDay(d)}: ${series.map((s) => `${s.label} ${format(s.values[i] ?? 0)}`).join(", ")}`}
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                  />
                </g>
              );
            })}
          </svg>
        )}
        <EmptyNote show={totals.every((v) => v === 0)} />
        {hover !== null && w > 0 && (
          <Tooltip
            x={x(hover)}
            width={w}
            title={shortDay(days[hover])}
            rows={[
              ...series.map((s) => ({ label: s.label, color: s.color, value: format(s.values[hover] ?? 0) })),
              ...(series.length > 1 ? [{ label: "total", value: format(totals[hover]) }] : []),
              ...(extra?.(hover) ?? []),
            ]}
          />
        )}
      </div>
    </div>
  );
}

/** Horizontal paired bars (e.g. reached vs cleared per story level), value at the bar tip. */
export function PairedBars({ rows, a, b }: { rows: { label: string; a: number; b: number }[]; a: { label: string; color: string }; b: { label: string; color: string } }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.a, r.b)));
  return (
    <div>
      <Legend series={[{ key: "a", ...a }, { key: "b", ...b }]} kind="bar" />
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-2" title={`${r.label}: ${r.a.toLocaleString("en-NG")} ${a.label.toLowerCase()}, ${r.b.toLocaleString("en-NG")} ${b.label.toLowerCase()}`}>
            <span className="truncate text-[11px] font-bold text-cream/80">{r.label}</span>
            <span className="space-y-[2px]">
              {[{ v: r.a, c: a.color }, { v: r.b, c: b.color }].map((z, k) => (
                <span key={k} className="flex items-center gap-1.5">
                  <span className="h-2.5 rounded-r-[4px]" style={{ width: `${Math.max(z.v > 0 ? 1.5 : 0, (z.v / max) * 85)}%`, background: z.c }} />
                  <span className="digits text-[10px] font-black text-cream/80">{z.v.toLocaleString("en-NG")}</span>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Sequential blue for magnitude on the dark surface: dark (near zero) to bright. */
export function heat(t: number) {
  const a = [28, 42, 90];
  const b = [134, 182, 239];
  const k = Math.max(0, Math.min(1, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(",")})`;
}

/* ---------- CSV and table view ---------- */

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

export function CsvButton({ name, rows }: { name: string; rows: Record<string, unknown>[] }) {
  return (
    <button
      type="button"
      className="btn3d dark sm !min-h-8 !px-2.5 !text-xs"
      disabled={!rows.length}
      onClick={() => {
        const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${name}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <Glyph name="download" size={14} /> CSV
    </button>
  );
}

export function DataTable({ rows, caption }: { rows: Record<string, unknown>[]; caption?: string }) {
  if (!rows.length) return <p className="py-2 text-xs font-bold text-muted">No rows in this range.</p>;
  const cols = Object.keys(rows[0]);
  return (
    <div className="max-h-72 overflow-auto rounded-xl bg-ink-deep/60">
      <table className="w-full text-left text-[11px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="sticky top-0 bg-[#0d1230]">
          <tr>
            {cols.map((c) => (
              <th key={c} scope="col" className="whitespace-nowrap px-2 py-1.5 font-black uppercase tracking-wider text-muted">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/5">
              {cols.map((c) => (
                <td key={c} className={`whitespace-nowrap px-2 py-1 font-bold ${typeof r[c] === "number" ? "digits text-right text-soft" : "text-cream/85"}`}>
                  {typeof r[c] === "number" ? (r[c] as number).toLocaleString("en-NG") : String(r[c] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A chart card: title, what it counts, the chart, and its table + CSV. */
export function ChartCard({ title, def, csv, children, className = "" }: { title: string; def: ReactNode; csv: { name: string; rows: Record<string, unknown>[] }; children: ReactNode; className?: string }) {
  const [table, setTable] = useState(false);
  return (
    <section className={`panel flat min-w-0 p-4 ${className}`}>
      <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
        <h2 className="title-3d text-xl leading-tight sm:text-2xl">{title}</h2>
        <div className="flex gap-1.5">
          <button type="button" className="btn3d dark sm !min-h-8 !px-2.5 !text-xs" aria-pressed={table} onClick={() => setTable((t) => !t)}>
            <Glyph name="list" size={14} /> {table ? "Chart" : "Table"}
          </button>
          <CsvButton name={csv.name} rows={csv.rows} />
        </div>
      </div>
      <p className="mb-3 max-w-3xl text-[11px] font-bold leading-snug text-muted">{def}</p>
      {table ? <DataTable rows={csv.rows} caption={title} /> : children}
    </section>
  );
}

/** A KPI tile; the definition shows on hover and keyboard focus. */
export function Kpi({ label, value, sub, def, tone = "#fff7e0" }: { label: string; value: ReactNode; sub?: ReactNode; def: string; tone?: string }) {
  return (
    <div tabIndex={0} className="group panel flat relative h-full p-3 outline-none focus-visible:ring-2 focus-visible:ring-yellow" aria-describedby={undefined}>
      <div className="flex items-center gap-1">
        <span className="eyebrow !tracking-[0.14em]">{label}</span>
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/10 text-[10px] font-black text-muted" aria-hidden>
          i
        </span>
      </div>
      <div className="title-3d digits mt-0.5 text-[1.6rem] leading-tight" style={{ color: tone }}>
        {value}
      </div>
      {sub && <div className="truncate text-[11px] font-bold text-muted">{sub}</div>}
      <div role="tooltip" className="pointer-events-none invisible absolute left-2 right-2 top-full z-20 mt-1 rounded-xl bg-[#060920]/95 p-2.5 text-[11px] font-bold leading-snug text-cream/90 opacity-0 shadow-[0_8px_20px_rgba(0,0,0,.5)] ring-1 ring-white/10 transition group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100">
        {def}
      </div>
    </div>
  );
}
