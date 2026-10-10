"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { admin, type PresenceView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { Label, PageHeader, SearchField, Segmented, Spinner, Unavailable, useAdminData, useDebounced } from "../_components/ui";

const SCREENS: Record<string, string> = {
  "/": "Home",
  "/play": "Play",
  "/shop": "Shop",
  "/story": "Story mode",
  "/leaderboard": "Leaderboard",
  "/players": "Friends & players",
  "/challenge": "Challenge a player",
};

/** Push a notification to the mobile app: to everyone who allows news, to one player, or to a chosen list of players. */
export default function NotificationsPage() {
  const { toast, confirm } = useAdmin();
  const [who, setWho] = useState<"everyone" | "player" | "chosen">("everyone");
  const [player, setPlayer] = useState<PresenceView | null>(null);
  const [chosen, setChosen] = useState<PresenceView[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("/");
  const [sending, setSending] = useState(false);
  const target = who === "player" ? player?.playerId : undefined;
  const chosenIds = who === "chosen" ? chosen.map((p) => p.playerId) : undefined;
  const info = useAdminData(() => admin.pushAudience(target, chosenIds), `push:${target ?? (chosenIds ? `chosen:${chosenIds.join(",")}` : "all")}`);
  const maxTitle = info.data?.maxTitle ?? 65;
  const maxBody = info.data?.maxBody ?? 240;
  const reach = info.data?.audience;
  const ready = title.trim().length > 0 && body.trim().length > 0 && (who === "everyone" || (who === "player" ? !!player : chosen.length > 0)) && (reach?.devices ?? 0) > 0;

  async function send() {
    const reason = await confirm({
      title: who === "player" ? `Send to ${player?.displayName}?` : `Send to ${reach?.players ?? 0} players?`,
      body: (
        <span>
          It goes to {reach?.devices ?? 0} phone{reach?.devices === 1 ? "" : "s"} straight away and can&apos;t be taken back.
          {who === "everyone" && " You can send to everyone at most once every 10 minutes."}
        </span>
      ),
      confirmLabel: "Send now",
      tone: "yellow",
    });
    if (reason === null) return;
    setSending(true);
    try {
      const res = await admin.sendPush({ title: title.trim(), body: body.trim(), link, playerId: target, playerIds: chosenIds });
      toast(`Sent to ${res.devices} phone${res.devices === 1 ? "" : "s"}.`);
      setTitle("");
      setBody("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send it.", false);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Mobile app"
        title="Notifications"
        sub="Send a push notification to players' phones: everyone, one player, or a list you pick. Only players who allow “News and events” in the app get these, and every send is in the audit log."
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <section className="panel flat space-y-4 p-4">
          <div>
            <Label>Send to</Label>
            <Segmented
              label="Audience"
              value={who}
              onChange={setWho}
              options={[
                { value: "everyone", label: "Everyone" },
                { value: "player", label: "One player" },
                { value: "chosen", label: "Chosen players" },
              ]}
            />
          </div>

          {who === "player" && <PlayerPick value={player} onChange={setPlayer} />}
          {who === "chosen" && <PlayersPick value={chosen} onChange={setChosen} max={info.data?.maxSelected ?? 500} />}

          <div>
            <Label htmlFor="push-title" hint={`${title.length}/${maxTitle}`}>
              Title
            </Label>
            <input id="push-title" className="field w-full" maxLength={maxTitle} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Double coins tonight 🎉" />
          </div>
          <div>
            <Label htmlFor="push-body" hint={`${body.length}/${maxBody}`}>
              Message
            </Label>
            <textarea id="push-body" className="field min-h-24 w-full" maxLength={maxBody} value={body} onChange={(e) => setBody(e.target.value)} placeholder="e.g. Every win pays double until midnight. See you at the table!" />
          </div>
          <div>
            <Label htmlFor="push-link">Opens</Label>
            <select id="push-link" className="field w-full" value={link} onChange={(e) => setLink(e.target.value)}>
              {(info.data?.links ?? Object.keys(SCREENS)).map((l) => (
                <option key={l} value={l}>
                  {SCREENS[l] ?? l}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-ink-deep/60 p-3">
            <div className="text-sm font-bold">
              {info.error ? (
                <Unavailable error={info.error} what="the audience" onRetry={info.reload} />
              ) : !reach ? (
                <Spinner label="Counting phones" />
              ) : (
                <>
                  Reaches <b className="text-yellow">{reach.devices}</b> phone{reach.devices === 1 ? "" : "s"} · {reach.players} player{reach.players === 1 ? "" : "s"}
                  {reach.devices === 0 && (
                    <span className="block text-xs text-muted">
                      {who === "player" && !player ? "Pick a player first." : who === "chosen" && chosen.length === 0 ? "Pick some players first." : "Nobody here has notifications on yet."}
                    </span>
                  )}
                </>
              )}
            </div>
            <button className="btn3d yellow" disabled={!ready || sending} onClick={() => void send()}>
              <Icon name="send" size={18} /> {sending ? "Sending…" : "Send notification"}
            </button>
          </div>
          <p className="text-xs text-muted">Tip: keep it short and worth it. Too many messages and players switch them off.</p>
        </section>

        <aside className="space-y-2">
          <Label>Preview</Label>
          <div className="rounded-3xl bg-[#1d2233] p-3 shadow-lg">
            <div className="flex items-start gap-3 rounded-2xl bg-[#2a3046] p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon.png" alt="" className="h-9 w-9 rounded-xl" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-[11px] text-cream/60">
                  <span>After Round 1</span>
                  <span>now</span>
                </div>
                <p className="truncate text-sm font-black text-cream">{title || "Your title"}</p>
                <p className="line-clamp-3 text-xs text-cream/80">{body || "Your message shows here."}</p>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted">Tapping it opens the app on {SCREENS[link] ?? link}.</p>
        </aside>
      </div>
    </div>
  );
}

/** Several players: search, tick to add or remove, and the picks as removable chips. */
function PlayersPick({ value, onChange, max }: { value: PresenceView[]; onChange: (list: PresenceView[]) => void; max: number }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q, 300);
  const [hits, setHits] = useState<PresenceView[]>([]);
  const picked = new Set(value.map((p) => p.playerId));

  useEffect(() => {
    if (query.trim().length < 2) return;
    let live = true;
    admin
      .players(query.trim(), undefined, 0, 8, "player")
      .then((r) => live && setHits(r.players.map((x) => x.player).filter((p) => !p.isBot)))
      .catch(() => live && setHits([]));
    return () => {
      live = false;
    };
  }, [query]);

  const toggle = (p: PresenceView) => onChange(picked.has(p.playerId) ? value.filter((x) => x.playerId !== p.playerId) : value.length >= max ? value : [...value, p]);
  return (
    <div>
      <Label hint={`${value.length}/${max}`}>Players</Label>
      <SearchField value={q} onChange={setQ} placeholder="Search by name, username or email" />
      {query.trim().length >= 2 && (
        <ul className="mt-2 space-y-1">
          {hits.length === 0 && <li className="text-xs text-muted">No players found.</li>}
          {hits.map((p) => (
            <li key={p.playerId}>
              <button className="flex w-full items-center gap-3 rounded-xl bg-ink-deep/60 p-2 text-left hover:bg-ink-deep" onClick={() => toggle(p)} aria-pressed={picked.has(p.playerId)}>
                <Avatar id={p.avatarId} name={p.displayName} size={30} />
                <span className="font-bold">{p.displayName}</span>
                {p.username && <span className="text-xs text-muted">@{p.username}</span>}
                <span className={`ml-auto flex h-5 w-5 items-center justify-center rounded-md ${picked.has(p.playerId) ? "bg-green text-soft" : "bg-white/10"}`} aria-hidden>
                  {picked.has(p.playerId) && <Icon name="check" size={12} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {value.map((p) => (
            <span key={p.playerId} className="flex items-center gap-1.5 rounded-full bg-green/15 py-1 pl-1 pr-2 text-xs font-black">
              <Avatar id={p.avatarId} name={p.displayName} size={22} />
              {p.displayName}
              <button className="ml-0.5 text-muted hover:text-cream" aria-label={`Remove ${p.displayName}`} onClick={() => toggle(p)}>
                <Icon name="x" size={11} />
              </button>
            </span>
          ))}
          <button className="text-xs font-bold text-muted underline" onClick={() => onChange([])}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

function PlayerPick({ value, onChange }: { value: PresenceView | null; onChange: (p: PresenceView | null) => void }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q, 300);
  const [hits, setHits] = useState<PresenceView[]>([]);

  useEffect(() => {
    if (query.trim().length < 2) return;
    let live = true;
    admin
      .players(query.trim(), undefined, 0, 8, "player")
      .then((r) => live && setHits(r.players.map((x) => x.player).filter((p) => !p.isBot)))
      .catch(() => live && setHits([]));
    return () => {
      live = false;
    };
  }, [query]);

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-green/10 p-2 shadow-[inset_0_0_0_1.5px_rgba(46,211,143,.35)]">
        <Avatar id={value.avatarId} name={value.displayName} size={36} />
        <span className="flex-1 font-black">
          {value.displayName} {value.username && <span className="text-xs text-muted">@{value.username}</span>}
        </span>
        <button className="btn3d dark sm" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    );
  }
  return (
    <div>
      <Label>Player</Label>
      <SearchField value={q} onChange={setQ} placeholder="Search by name, username or email" />
      {query.trim().length >= 2 && (
        <ul className="mt-2 space-y-1">
          {hits.length === 0 && <li className="text-xs text-muted">No players found.</li>}
          {hits.map((p) => (
            <li key={p.playerId}>
              <button className="flex w-full items-center gap-3 rounded-xl bg-ink-deep/60 p-2 text-left hover:bg-ink-deep" onClick={() => onChange(p)}>
                <Avatar id={p.avatarId} name={p.displayName} size={30} />
                <span className="font-bold">{p.displayName}</span>
                {p.username && <span className="text-xs text-muted">@{p.username}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
