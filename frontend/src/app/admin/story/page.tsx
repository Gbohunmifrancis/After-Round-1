"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { admin } from "@/lib/admin";
import { HINT_LEVELS, MINDS, STORY_ART, type AdminStoryLevelView, type AdminStoryPlayerView, type HintLevel, type StoryLevelOverrideInput, type StoryLevelSettings } from "@/lib/story";
import { storyAdminApi, storyApi } from "@/lib/story-api";
import { useAdmin } from "../_components/AdminShell";
import { EmptyState, ErrorNote, Label, PageHeader, SearchField, Segmented, Spinner, Toggle, Unavailable, fmtTime, timeAgo, useAdminData, useDebounced } from "../_components/ui";

import { palette } from "@/lib/palette";
const HINT_COLOR: Record<HintLevel, string> = { Full: palette.greenGlow, Partial: palette.sky, Whisper: "#c79bff", None: palette.coral };
const CHAPTER: Record<string, string> = { ch1: "Ch.1 Market Gate", ch2: "Ch.2 Dusk Creek", ch3: "Ch.3 Forge Hills", ch4: "Ch.4 Harmattan Court", ch5: "Ch.5 Hall of Numbers", finale: "Finale · Council" };

const pct = (n: number) => `${Math.round((n ?? 0) * (n <= 1 ? 100 : 1))}%`;

export default function StoryAdminPage() {
  const levels = useAdminData(() => storyAdminApi.levels(), "story-levels");
  const [editing, setEditing] = useState<AdminStoryLevelView | null>(null);
  // Character names and titles come from the story view (the admin is a player too); ids are the fallback.
  const view = useAdminData(() => storyApi.story(), "story-view");
  const names: Record<string, { name: string; title: string }> = Object.fromEntries((view.data?.characters ?? []).map((c) => [c.id, { name: c.name, title: c.title }]));
  const totals = (levels.data ?? []).reduce((a, l) => ({ attempts: a.attempts + (l.stats?.attempts ?? 0), clears: a.clears + (l.stats?.clears ?? 0), players: Math.max(a.players, l.stats?.players ?? 0) }), { attempts: 0, clears: 0, players: 0 });

  return (
    <div>
      <PageHeader
        eyebrow="Story"
        title="Count of the Gods"
        sub="Each level's effective settings (script defaults plus your overrides) and how players fare. Tune a level without a deploy; every change is audited."
        right={
          <button className="btn3d dark sm" onClick={levels.reload}>
            <Icon name="refresh" size={16} /> Refresh
          </button>
        }
      />

      {levels.data && (
        <div className="mb-4 grid grid-cols-3 gap-2 sm:max-w-xl">
          <Stat label="Players in story" value={totals.players} />
          <Stat label="Attempts" value={totals.attempts} />
          <Stat label="Clears" value={totals.clears} color="#4cf0a8" />
        </div>
      )}

      {levels.error !== undefined && !levels.data ? (
        <Unavailable error={levels.error} what="Story tuning" onRetry={levels.reload} />
      ) : !levels.data ? (
        <Spinner />
      ) : levels.data.length === 0 ? (
        <EmptyState icon="sparkle" title="No story levels">
          The server has no story script loaded.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {levels.data.map((l) => (
            <li key={l.id}>
              <LevelCard level={l} names={names} onEdit={() => setEditing(l)} />
            </li>
          ))}
        </ul>
      )}

      <PlayerProgress />

      {editing && (
        <LevelEditor
          level={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            levels.setData((prev = []) => prev.map((x) => (x.id === next.id ? next : x)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: number | string; color?: string }) {
  return (
    <div className="rounded-2xl bg-ink-deep/60 px-3 py-2 text-center">
      <div className="title-3d digits text-2xl leading-none" style={color ? { color } : undefined}>
        {typeof value === "number" ? value.toLocaleString("en-NG") : value}
      </div>
      <div className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-muted">{label}</div>
    </div>
  );
}

function faceFor(l: AdminStoryLevelView): string[] {
  if (l.group?.length) return l.group.map((g) => STORY_ART.avatar(g));
  return l.opponentId ? [STORY_ART.avatar(l.opponentId)] : [];
}

const overridden = (l: AdminStoryLevelView) => Object.values(l.overrides ?? {}).some((v) => v !== undefined && v !== null);

function LevelCard({ level: l, names, onEdit }: { level: AdminStoryLevelView; names: Record<string, { name: string; title: string }>; onEdit: () => void }) {
  const who = l.opponentId ? names[l.opponentId] : undefined;
  const e = l.effective ?? {};
  const o = l.overrides ?? {};
  const s = l.stats;
  const god = l.opponentId?.startsWith("god-");
  const mark = (k: keyof StoryLevelSettings) => (o[k] !== undefined && o[k] !== null ? "text-yellow" : "");
  const hints = (e.hints ?? "None") as HintLevel;
  return (
    <article className={`panel flat flex h-full flex-col p-3.5 ${e.enabled === false ? "opacity-70" : ""}`}>
      <div className="flex items-center gap-3">
        <span className="flex -space-x-3">
          {faceFor(l).slice(0, 4).map((src) => (
            <span key={src} className="relative inline-flex h-12 w-12 overflow-hidden rounded-full bg-ink-soft" style={{ boxShadow: `0 0 0 2.5px ${god || l.group ? palette.yellow : "rgba(255,255,255,.3)"}` }}>
              <img src={src} alt="" className="h-full w-full object-cover" />
            </span>
          ))}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-gradient-to-b from-[#ffe27a] to-[#b07f12] px-2 text-[11px] font-black text-ink">L{l.number}</span>
            <span className="text-[10px] font-black uppercase tracking-wider text-muted">{CHAPTER[l.chapterId] ?? l.chapterId}</span>
            {e.enabled === false && <span className="chip !bg-coral/20 !py-0 !text-coral">Disabled</span>}
            {overridden(l) && <span className="chip !bg-yellow/15 !py-0 !text-yellow">Overridden</span>}
          </div>
          <div className="heading truncate text-lg leading-tight">{l.group?.length ? "The Council of the Count" : (who?.name ?? (l.opponentId ?? l.id).replace(/^(god|herald)-/, "").replace(/-/g, " "))}</div>
          <div className="truncate text-[10px] font-bold text-muted">
            <code>{l.id}</code> · {l.group?.length ? l.group.map((g) => names[g]?.name ?? g).join(", ") : (who?.title ?? l.opponentId)}
          </div>
        </div>
        <button className="btn3d sm !min-h-10 shrink-0" onClick={onEdit}>
          <Icon name="settings" size={14} /> Tune
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px] font-black">
        <Setting label="Mind" value={e.mind ?? "—"} cls={mark("mind")} />
        <Setting label="Score to win" value={l.group?.length && !e.scoreTarget ? "escape" : String(e.scoreTarget ?? "—")} cls={mark("scoreTarget")} />
        <Setting label="Timers" value={`${e.targetSeconds ?? "—"}s / ${e.fingerSeconds ?? "—"}s`} cls={mark("targetSeconds") || mark("fingerSeconds")} />
        <div className="col-span-2 rounded-xl bg-ink-deep/60 px-2 py-1.5">
          <div className="text-[10px] uppercase tracking-wider text-muted">Hints</div>
          <div className={mark("hints") || undefined} style={{ color: mark("hints") ? undefined : HINT_COLOR[hints] }}>
            {hints}
            {hints === "Whisper" ? ` ×${e.whispers ?? 0}` : ""}
          </div>
        </div>
        <Setting label="Powers" value={e.powers?.length ? e.powers.map((p) => `${p.kind}×${p.uses}`).join(", ") : "none"} cls={mark("powers")} small />
      </div>

      <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-2xl bg-ink-deep/60 p-2 text-center">
        <Num label="Attempts" v={s?.attempts ?? 0} />
        <Num label="Clears" v={s?.clears ?? 0} color="#4cf0a8" />
        <Num label="Clear rate" v={pct(s?.clearRate ?? 0)} color={palette.yellow} />
        <Num label="Avg ★" v={(s?.averageStars ?? 0).toFixed(1)} color="#ffd34d" />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-muted">
        <span>
          {s?.players ?? 0} player{s?.players === 1 ? "" : "s"} · {s?.wins ?? 0}W {s?.losses ?? 0}L
        </span>
        {l.overriddenAt && (
          <span>
            tuned {timeAgo(l.overriddenAt)}
            {l.overriddenBy ? ` by ${l.overriddenBy}` : ""}
          </span>
        )}
      </div>
    </article>
  );
}

function Setting({ label, value, cls, small }: { label: string; value: string; cls?: string; small?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl bg-ink-deep/60 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`truncate ${small ? "text-[10px]" : ""} ${cls ?? ""}`} title={value}>
        {value}
      </div>
    </div>
  );
}

function Num({ label, v, color }: { label: string; v: number | string; color?: string }) {
  return (
    <div>
      <div className="title-3d digits text-lg leading-none" style={color ? { color } : undefined}>
        {typeof v === "number" ? v.toLocaleString("en-NG") : v}
      </div>
      <div className="mt-0.5 text-[10px] font-black uppercase tracking-wider text-muted">{label}</div>
    </div>
  );
}

/* ---------- Level editor ---------- */

type Field = "mind" | "scoreTarget" | "targetSeconds" | "fingerSeconds" | "hints" | "whispers" | "enabled";

function LevelEditor({ level, onClose, onSaved }: { level: AdminStoryLevelView; onClose: () => void; onSaved: (l: AdminStoryLevelView) => void }) {
  const { toast } = useAdmin();
  const d = level.defaults ?? {};
  const [draft, setDraft] = useState<StoryLevelSettings>(() => ({ ...(level.overrides ?? {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const eff = <K extends Field>(k: K) => (draft[k] ?? d[k]) as StoryLevelSettings[K];
  const set = <K extends Field>(k: K, v: StoryLevelSettings[K] | undefined) => setDraft((x) => ({ ...x, [k]: v }));
  const isSet = (k: Field) => draft[k] !== undefined && draft[k] !== null;

  async function save() {
    setBusy(true);
    setError(null);
    const fields: Field[] = ["mind", "scoreTarget", "targetSeconds", "fingerSeconds", "hints", "whispers", "enabled"];
    const before = level.overrides ?? {};
    const body: StoryLevelOverrideInput = {};
    for (const k of fields) {
      const now = draft[k];
      const was = before[k];
      if (now === was) continue;
      (body as Record<string, unknown>)[k] = now === undefined ? null : now;
    }
    try {
      const next = await storyAdminApi.updateLevel(level.id, body);
      toast(`Level ${level.number} tuned.`);
      onSaved(next);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const numField = (k: "scoreTarget" | "targetSeconds" | "fingerSeconds" | "whispers", label: string, min: number, max: number) => (
    <div>
      <Label htmlFor={`f-${k}`} hint={<Default v={d[k]} on={isSet(k)} onReset={() => set(k, undefined)} />}>
        {label}
      </Label>
      <input
        id={`f-${k}`}
        type="number"
        min={min}
        max={max}
        className={`field !h-11 ${isSet(k) ? "!text-yellow" : ""}`}
        value={eff(k) ?? ""}
        onChange={(e) => set(k, e.target.value === "" ? undefined : Math.max(min, Math.min(max, Number(e.target.value))))}
      />
    </div>
  );

  return (
    <Modal open onClose={onClose} title={<h2 className="title-3d text-2xl">Tune level {level.number}</h2>}>
      <p className="-mt-1 mb-3 text-xs font-semibold text-muted">Yellow values override the script. Reset a field to go back to its default. Changes apply to the next match started on this level.</p>
      <div className="space-y-3">
        <div>
          <Label htmlFor="f-mind" hint={<Default v={d.mind} on={isSet("mind")} onReset={() => set("mind", undefined)} />}>
            Opponent mind
          </Label>
          <select id="f-mind" className={`field !h-11 ${isSet("mind") ? "!text-yellow" : ""}`} value={eff("mind") ?? ""} onChange={(e) => set("mind", e.target.value)}>
            {MINDS.map((m) => (
              <option key={m} value={m}>
                {m}
                {m === d.mind ? " (default)" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {numField("scoreTarget", "Score to win", 0, 10)}
          {numField("targetSeconds", "Target s", 3, 60)}
          {numField("fingerSeconds", "Finger s", 3, 60)}
        </div>
        <div>
          <Label hint={<Default v={d.hints} on={isSet("hints")} onReset={() => set("hints", undefined)} />}>Oracle hints</Label>
          <Segmented<HintLevel> label="Hints" value={(eff("hints") ?? "None") as HintLevel} options={HINT_LEVELS.map((h) => ({ value: h, label: h }))} onChange={(v) => set("hints", v)} color={(v) => HINT_COLOR[v]} />
        </div>
        {numField("whispers", "Whispers per match (Whisper level)", 0, 9)}
        <div className="flex items-center justify-between rounded-2xl bg-ink-deep/60 px-3 py-2.5">
          <span>
            <span className="block text-sm font-black">Level enabled</span>
            <span className="text-[11px] font-bold text-muted">
              Disabled levels can&apos;t be started. <Default v={d.enabled} on={isSet("enabled")} onReset={() => set("enabled", undefined)} />
            </span>
          </span>
          <Toggle on={eff("enabled") !== false} onChange={(v) => set("enabled", v)} label="Level enabled" />
        </div>
        {error !== null && <ErrorNote error={error} />}
        <div className="grid grid-cols-[auto_1fr] gap-2 pt-1">
          <button className="btn3d dark" onClick={() => setDraft({})} disabled={busy}>
            Reset all
          </button>
          <button className="btn3d" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save overrides"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Default({ v, on, onReset }: { v: unknown; on: boolean; onReset: () => void }) {
  return (
    <span>
      default {v === undefined || v === null ? "—" : String(v)}
      {on && (
        <button type="button" className="ml-1.5 font-black text-yellow underline" onClick={onReset}>
          reset
        </button>
      )}
    </span>
  );
}

/* ---------- Player progress ---------- */

function PlayerProgress() {
  const { confirm, toast } = useAdmin();
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const search = useAdminData(() => (dq.length >= 2 ? admin.players(dq, undefined, 0, 8, "player") : Promise.resolve(null)), `story-q|${dq}`);
  const [pid, setPid] = useState<string | null>(null);
  const progress = useAdminData<AdminStoryPlayerView | null>(() => (pid ? storyAdminApi.player(pid) : Promise.resolve(null)), `story-p|${pid}`);
  const p = progress.data;

  async function reset() {
    if (!p) return;
    const reason = await confirm({
      title: `Reset ${p.displayName}'s story?`,
      body: "Clan, stars, level progress and first-clear flags are wiped; the prologue plays again. Rewards already granted are kept.",
      confirmLabel: "Reset story",
      tone: "coral",
      reason: { label: "Reason (audited)", placeholder: "e.g. player asked to start over" },
    });
    if (reason === null) return;
    try {
      await storyAdminApi.resetPlayer(p.playerId, reason);
      toast(`${p.displayName}'s story was reset.`);
      progress.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Reset failed.", false);
    }
  }

  return (
    <section className="mt-8" aria-label="Player progress">
      <h2 className="heading text-2xl">Player progress</h2>
      <p className="mb-3 text-sm font-semibold text-muted">Look up a player&apos;s story: clan, stars and every level. Reset it if they ask to start over.</p>
      <div className="flex flex-wrap gap-2">
        <SearchField value={q} onChange={setQ} placeholder="Search players by name or username" />
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const id = new FormData(e.currentTarget).get("pid")?.toString().trim();
            if (id) setPid(id);
          }}
        >
          <input name="pid" className="field !h-11 !w-56" placeholder="…or paste a player id" aria-label="Player id" />
          <button className="btn3d sm !min-h-11">Open</button>
        </form>
      </div>
      {search.data && search.data.players.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {search.data.players.map(({ player: r }) => (
            <li key={r.playerId}>
              <button className={`chip !py-1 ${pid === r.playerId ? "!bg-green !text-ink" : ""}`} onClick={() => setPid(r.playerId)}>
                {r.displayName}
                {r.username ? <span className="opacity-70">@{r.username}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {search.data && search.data.players.length === 0 && <p className="mt-2 text-xs font-bold text-muted">No players match “{dq}”.</p>}

      {pid && (
        <div className="mt-4">
          {progress.error !== undefined && !p ? (
            <Unavailable error={progress.error} what="That player's story" onRetry={progress.reload} />
          ) : !p ? (
            <Spinner />
          ) : (
            <article className="panel flat p-4">
              <div className="flex flex-wrap items-center gap-3">
                {p.clanId && <img src={`/assets/story/clans/${p.clanId}-emblem.webp`} alt="" className="h-12 w-12" />}
                <div className="min-w-0 flex-1">
                  <div className="heading text-xl">{p.displayName}</div>
                  <div className="text-xs font-bold text-muted">
                    {p.clanId ? p.clanId.replace("clan-", "").replace(/^\w/, (c) => c.toUpperCase()) + " Clan" : "No clan yet"} · {p.prologueSeen ? "prologue seen" : "prologue not seen"} · {p.storyMatches} story matches · {p.fingerObservations} fingers learned · updated {fmtTime(p.updatedAt)}
                  </div>
                </div>
                <span className="pill !pr-3">
                  <img src={STORY_ART.star} alt="" className="h-6 w-6" />
                  {p.totalStars}
                </span>
                {p.clanSaved && <span className="chip !bg-green-glow !text-ink">Clan saved</span>}
                <button className="btn3d coral sm" onClick={reset}>
                  <Icon name="refresh" size={14} /> Reset story
                </button>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="py-1.5 pr-2">Level</th>
                      <th className="pr-2">Status</th>
                      <th className="pr-2">Stars</th>
                      <th className="pr-2">Best</th>
                      <th className="pr-2">Attempts</th>
                      <th className="pr-2">W / L</th>
                      <th className="pr-2">First clear</th>
                      <th>Last played</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.levels.map((lv) => (
                      <tr key={lv.levelId} className="border-t border-white/5 font-bold">
                        <td className="py-1.5 pr-2">
                          L{lv.number} <code className="text-[10px] text-muted">{lv.levelId}</code>
                        </td>
                        <td className={`pr-2 ${lv.status === "cleared" ? "text-green-glow" : lv.status === "open" ? "text-yellow" : "text-muted"}`}>{lv.status}</td>
                        <td className="pr-2 text-yellow">{"★".repeat(lv.stars)}<span className="text-white/20">{"★".repeat(Math.max(0, 3 - lv.stars))}</span></td>
                        <td className="pr-2">{lv.bestScore ?? "—"}</td>
                        <td className="pr-2">{lv.attempts}</td>
                        <td className="pr-2">
                          {lv.wins} / {lv.losses}
                        </td>
                        <td className="pr-2">{fmtTime(lv.firstClearedAt)}</td>
                        <td>{timeAgo(lv.lastPlayedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
