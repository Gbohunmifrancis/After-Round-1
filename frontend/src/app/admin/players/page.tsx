"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { admin, assetSrc, type CatalogItemView, type PresenceView } from "@/lib/admin";
import { adminOps, newKey, type AdminRoleName, type OwnedItemView, type PlatformFilter, type PlayerSort } from "@/lib/admin-ops";
import { useAdmin } from "../_components/AdminShell";
import { Art, BotBadge, Coins, EmptyState, PageHeader, SearchField, Segmented, Spinner, TierBadge, Unavailable, timeAgo, useAdminData, useDebounced } from "../_components/ui";

const PAGE = 50;
const REFRESH_MS = 15_000;

type StatusFilter = "all" | "online" | "Online" | "InMatch" | "Spectating" | "Offline";
type RoleFilter = "humans" | "player" | "guest" | "admin" | "bot" | "all";

const STATUS_LABEL: Record<string, string> = { Online: "Online", InMatch: "In match", Spectating: "Spectating", Offline: "Offline" };
const STATUS_COLOR: Record<string, string> = { Online: "#2ed38f", InMatch: "#f6c744", Spectating: "#38bdf8", Offline: "#5d6488" };

/** Exact time in the admin's own time zone (the browser's). */
const exact = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

/** Bots carry their character art as avatar; people carry an avatar id. */
function Face({ p, size = 44 }: { p: PresenceView; size?: number }) {
  if (p.avatarId?.startsWith("/")) {
    return (
      <span className="relative inline-flex shrink-0 overflow-hidden rounded-full bg-ink-soft" style={{ width: size, height: size, boxShadow: "0 0 0 2px rgba(246,199,68,.6), 0 4px 10px rgba(0,0,0,.45)" }}>
        <img src={assetSrc(p.avatarId)} alt={p.displayName} className="h-full w-full object-cover" />
      </span>
    );
  }
  return <Avatar id={p.avatarId} name={p.displayName} size={size} bot={p.isBot} />;
}

const PLATFORM_LOOK: Record<string, { label: string; glyph: string; cls: string }> = {
  web: { label: "Web", glyph: "🌐", cls: "bg-[#38bdf8]/15 text-[#7dd3fc] ring-[#38bdf8]/30" },
  android: { label: "Android", glyph: "📱", cls: "bg-green/15 text-green-glow ring-green/30" },
  ios: { label: "iPhone", glyph: "📱", cls: "bg-white/10 text-soft ring-white/20" },
  lagoslife: { label: "Lagos Life", glyph: "👑", cls: "bg-[#f5c443]/15 text-[#f5c443] ring-[#f5c443]/30" },
};

/** The apps a player used in the last 30 days; the most recent one is outlined. */
function PlatformBadges({ platforms, last }: { platforms?: string[]; last?: string | null }) {
  if (!platforms?.length) return null;
  return (
    <span className="flex shrink-0 gap-1">
      {platforms.map((p) => {
        const look = PLATFORM_LOOK[p];
        if (!look) return null;
        return (
          <span
            key={p}
            title={p === last ? `${look.label} (most recent)` : look.label}
            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-black ring-1 ${look.cls} ${p === last ? "outline outline-1 outline-offset-1 outline-yellow/60" : ""}`}
          >
            <span aria-hidden>{look.glyph}</span>
            {look.label}
          </span>
        );
      })}
    </span>
  );
}

function RoleChip({ role }: { role: AdminRoleName }) {
  if (role === "bot") return null;
  if (role === "admin")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green/25 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-green-glow ring-1 ring-green/50">
        <Icon name="shield" size={10} /> Admin
      </span>
    );
  return <span className="inline-flex shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-muted ring-1 ring-white/10">{role === "guest" ? "Guest" : "Player"}</span>;
}

/** Status (from live presence) and last seen: relative, with the exact time on hover and in the detail view. */
function Presence({ p, tick }: { p: PresenceView; tick: number }) {
  const c = STATUS_COLOR[p.status] ?? STATUS_COLOR.Offline;
  const on = p.status !== "Offline";
  void tick;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c, boxShadow: on ? `0 0 6px ${c}` : undefined }} aria-hidden />
      <span className={on ? "text-soft" : "text-muted"}>{STATUS_LABEL[p.status] ?? p.status}</span>
      {!p.isBot && (
        <span className="text-muted" title={`Last seen ${exact(p.lastSeenAt)}`}>
          · {on ? "seen" : "last seen"} {timeAgo(p.lastSeenAt)}
        </span>
      )}
    </span>
  );
}

export default function PlayersPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Players />
    </Suspense>
  );
}

function Players() {
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [role, setRole] = useState<RoleFilter>("humans");
  const [sort, setSort] = useState<PlayerSort>("status");
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [page, setPage] = useState(0);
  const dq = useDebounced(q.trim(), 300);
  const key = `${dq}|${status}|${role}|${sort}|${platform}|${page}`;
  const data = useAdminData(() => adminOps.players({ q: dq || undefined, status, role, sort, platform, skip: page * PAGE, take: PAGE }), key);
  const [viewing, setViewing] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // Presence is live: poll every 15 s (one cached in-memory snapshot on the server, no database query).
  const reload = data.reload;
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") reload();
      setTick((t) => t + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [reload]);

  const reset = () => setPage(0);
  const by = data.data?.byStatus ?? {};
  const humans = Object.values(by).reduce((a, n) => a + n, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Players"
        title="The yard"
        sub="Signed-up players: who's around now, when they were last seen and which app they play on (refreshes every 15 s). Guests appear only under the Guests filter, once they sign up they join the list. Open a player to gift or take back items, adjust coins, change their role or moderate."
      />

      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(["Online", "InMatch", "Spectating", "Offline"] as const).map((s) => (
          <button
            key={s}
            onClick={() => {
              setStatus((cur) => (cur === s ? "all" : s));
              reset();
            }}
            aria-pressed={status === s}
            className={`panel flat flex items-center gap-2 p-2.5 text-left transition hover:brightness-110 ${status === s ? "ring-2 ring-yellow" : ""}`}
          >
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: STATUS_COLOR[s] }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-black uppercase tracking-wider text-muted">{STATUS_LABEL[s]}</span>
              <span className="title-3d digits text-xl leading-none">{data.data ? (by[s] ?? 0).toLocaleString("en-NG") : "…"}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="mb-2 flex flex-col gap-2 lg:flex-row">
        <SearchField
          value={q}
          onChange={(v) => {
            setQ(v);
            reset();
          }}
          placeholder="Search name, @username, email or id"
        />
        <div className="lg:w-[25rem]">
          <Segmented<RoleFilter>
            label="Who"
            value={role}
            onChange={(v) => {
              setRole(v);
              reset();
            }}
            options={[
              { value: "humans", label: "Accounts" },
              { value: "player", label: "Players" },
              { value: "guest", label: "Guests" },
              { value: "admin", label: "Admins" },
              { value: "bot", label: "Bots" },
            ]}
          />
        </div>
      </div>
      <AppSplit apps={data.data?.apps} value={platform} onChange={(v) => { setPlatform(v); reset(); }} />

      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="sm:flex-1">
          <Segmented<StatusFilter>
            label="Status"
            value={status}
            onChange={(v) => {
              setStatus(v);
              reset();
            }}
            options={[
              { value: "all", label: "Any status" },
              { value: "online", label: "Around" },
              { value: "InMatch", label: "In match" },
              { value: "Offline", label: "Offline" },
            ]}
          />
        </div>
        <div className="sm:flex-1">
          <Segmented<PlayerSort>
            label="Sort"
            value={sort}
            onChange={(v) => {
              setSort(v);
              reset();
            }}
            options={[
              { value: "status", label: "Status" },
              { value: "lastSeen", label: "Last seen ↓" },
              { value: "lastSeenAsc", label: "Last seen ↑" },
              { value: "name", label: "Name" },
            ]}
          />
        </div>
      </div>

      {data.data && (
        <p className="mb-2 text-xs font-bold text-muted">
          {data.data.total.toLocaleString("en-NG")} found · {humans.toLocaleString("en-NG")} accounts · {data.data.online.toLocaleString("en-NG")} around now
          {role !== "guest" && !!data.data.guests && ` · ${data.data.guests.toLocaleString("en-NG")} guests hidden`} · as of{" "}
          {new Date(data.data.asOf).toLocaleTimeString()} {data.loading && "· updating…"}
        </p>
      )}

      {data.error !== undefined && !data.data ? (
        <Unavailable error={data.error} what="Players" onRetry={data.reload} />
      ) : !data.data ? (
        <Spinner />
      ) : data.data.players.length === 0 ? (
        <EmptyState icon="users" title="Nobody matches">
          Try another name, or clear the filters.
        </EmptyState>
      ) : (
        <>
          <ul className="grid gap-2 lg:grid-cols-2">
            {data.data.players.map((r) => (
              <li key={r.player.playerId}>
                <button onClick={() => setViewing(r.player.playerId)} className="panel flat flex w-full items-center gap-3 p-3 text-left transition hover:brightness-110">
                  <Face p={r.player} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="heading truncate text-[1.05rem]">{r.player.displayName}</span>
                      {r.player.isBot && <Icon name="robot" size={14} className="shrink-0 text-yellow" />}
                      <RoleChip role={r.role} />
                      <PlatformBadges platforms={r.platforms} last={r.lastPlatform} />
                      {r.suspended && <span className="shrink-0 rounded-full bg-coral/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-coral">Suspended</span>}
                    </span>
                    <span className="block truncate text-[11px] font-bold text-muted">
                      {r.player.username ? `@${r.player.username}` : r.player.isBot ? "bot" : "guest"} · Lv {r.player.level} · {r.player.wins}W {r.player.losses}L
                    </span>
                    <Presence p={r.player} tick={tick} />
                  </span>
                  <Coins value={r.balance.gameCoinsAvailable} size={15} className="shrink-0 text-sm" />
                </button>
              </li>
            ))}
          </ul>
          {data.data.total > PAGE && (
            <div className="mt-4 flex items-center justify-center gap-3">
              <button className="btn3d dark sm" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={data.loading || page === 0}>
                <Icon name="back" size={14} /> Prev
              </button>
              <span className="digits text-sm text-muted">
                {page + 1} / {Math.ceil(data.data.total / PAGE)}
              </span>
              <button className="btn3d dark sm" onClick={() => setPage((p) => p + 1)} disabled={data.loading || (page + 1) * PAGE >= data.data.total}>
                Next <Icon name="back" size={14} className="rotate-180" />
              </button>
            </div>
          )}
        </>
      )}

      {viewing && <PlayerDetail id={viewing} tick={tick} onClose={() => setViewing(null)} onChanged={data.reload} />}
    </div>
  );
}

function Meta({ k, v, mono, title }: { k: string; v: string; mono?: boolean; title?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 font-black text-muted">{k}</dt>
      <dd className={`min-w-0 truncate text-right font-bold ${mono ? "font-mono text-[11px]" : ""}`} title={title ?? v}>
        {v}
      </dd>
    </div>
  );
}

const CATEGORY_LABEL: Record<string, string> = { HandSkin: "Hands", Character: "Characters", Outfit: "Outfits", RoomTheme: "Rooms", ChantPack: "Chants" };
const GIFT_CATEGORIES = ["HandSkin", "Character", "Outfit", "RoomTheme", "ChantPack"] as const;

function PlayerDetail({ id, tick, onClose, onChanged }: { id: string; tick: number; onClose: () => void; onChanged: () => void }) {
  const { confirm, toast, playerId: myId } = useAdmin();
  const detail = useAdminData(() => adminOps.player(id), `${id}`);
  const [gifting, setGifting] = useState(false);
  const [coins, setCoins] = useState(false);
  const d = detail.data;

  const refresh = () => {
    detail.reload();
    onChanged();
  };

  async function takeBack(item: OwnedItemView) {
    const key = newKey();
    const reason = await confirm({
      title: `Take back ${item.name}?`,
      body: (
        <>
          It leaves {d?.player.displayName}&apos;s collection{item.equipped ? " and, since it's equipped, they go back to the default" : ""}. Coins they paid are not refunded. They&apos;ll see a notice next time they open the app.
        </>
      ),
      confirmLabel: "Take it back",
      tone: "coral",
      reason: { label: "Reason (for the audit log)", placeholder: "e.g. Gifted by mistake" },
    });
    if (reason === null) return;
    try {
      const r = await adminOps.takeBack(id, item.itemId, reason, key);
      toast(`${r.itemName} taken back${r.unequipped ? `; back on ${r.equippedNow ?? "no character"}` : ""}.`);
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not take it back.", false);
    }
  }

  async function changeRole() {
    if (!d) return;
    const next = d.role === "admin" ? "player" : "admin";
    const reason = await confirm({
      title: next === "admin" ? `Make ${d.player.displayName} an admin?` : `Remove ${d.player.displayName}'s admin role?`,
      body: next === "admin" ? "They'll be able to open the back room with their own email and password." : "They lose back-room access at once and are signed out of their sessions.",
      confirmLabel: next === "admin" ? "Promote" : "Demote",
      tone: next === "admin" ? "green" : "coral",
      reason: { label: "Reason (for the audit log)" },
    });
    if (reason === null) return;
    try {
      await admin.setRole(id, next, reason);
      toast(next === "admin" ? `${d.player.displayName} is now an admin.` : `${d.player.displayName} is a player again.`);
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not change the role.", false);
    }
  }

  const groups = useMemo(() => {
    const m = new Map<string, OwnedItemView[]>();
    for (const i of d?.inventory ?? []) m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m.entries()];
  }, [d?.inventory]);

  return (
    <>
    <Modal open={!gifting && !coins} onClose={onClose} title={<h2 className="title-3d truncate text-2xl">{d?.player.displayName ?? "Player"}</h2>}>
      {detail.error !== undefined && !d ? (
        <Unavailable error={detail.error} what="This player" onRetry={detail.reload} />
      ) : !d ? (
        <Spinner />
      ) : (
        <div>
          <div className="flex items-center gap-3">
            <Face p={d.player} size={64} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-black">{d.player.username ? `@${d.player.username}` : d.player.isBot ? "Bot player" : "Guest (no account yet)"}</span>
                <RoleChip role={d.role} />
              </div>
              <Presence p={d.player} tick={tick} />
              {d.player.botDifficulty && <BotBadge difficulty={d.player.botDifficulty} className="mt-1" />}
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ["Level", d.player.level],
              ["Wins", d.player.wins],
              ["Played", d.player.matchesPlayed],
              ["Coins", d.balance.gameCoinsAvailable],
              ["Held", d.balance.gameCoinsHeld],
              ["Streak", d.dailyStreak],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-xl bg-ink-deep/60 py-2">
                <dd className="title-3d digits text-xl">{(v as number).toLocaleString("en-NG")}</dd>
                <dt className="text-[9px] font-black uppercase tracking-wider text-muted">{k}</dt>
              </div>
            ))}
          </dl>
          <dl className="mt-3 space-y-1 rounded-xl bg-ink-deep/60 p-3 text-xs">
            <Meta k="Player id" v={d.player.playerId} mono />
            {d.email && <Meta k="Email" v={d.email} />}
            <Meta k="Status" v={STATUS_LABEL[d.player.status] ?? d.player.status} />
            <Meta k="Last seen" v={`${timeAgo(d.player.lastSeenAt)} · ${exact(d.player.lastSeenAt)}`} />
            {d.lastLoginAt && <Meta k="Last sign-in" v={exact(d.lastLoginAt)} />}
            {!d.player.isBot && <Meta k="Joined" v={exact(d.createdAt)} />}
            <Meta k="Round Points" v={d.balance.roundPoints.toLocaleString("en-NG")} />
            {d.player.matchId && <Meta k="Match" v={d.player.matchId} mono />}
          </dl>

          {!d.player.isBot && (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button className="btn3d yellow sm" onClick={() => setCoins(true)}>
                  <i className="coin" style={{ ["--s" as string]: "16px" }} /> Coins
                </button>
                <button className="btn3d sm" onClick={() => setGifting(true)}>
                  <Icon name="gift" size={16} /> Gift an item
                </button>
                <Link href={`/admin/moderation?player=${encodeURIComponent(d.player.playerId)}`} className="btn3d coral sm">
                  <Icon name="shield" size={16} /> Moderation
                </Link>
                {d.player.playerId === myId ? (
                  <span className="flex items-center justify-center text-center text-[10px] font-bold text-muted">This is you</span>
                ) : (
                  d.role !== "guest" && (
                    <button className={`btn3d sm ${d.role === "admin" ? "dark" : "blue"}`} onClick={changeRole}>
                      <Icon name="shield" size={16} /> {d.role === "admin" ? "Demote" : "Make admin"}
                    </button>
                  )
                )}
              </div>

              <h3 className="eyebrow mt-5">Collection</h3>
              <div className="mt-2 space-y-3">
                {groups.map(([cat, items]) => (
                  <div key={cat}>
                    <div className="mb-1 text-[10px] font-black uppercase tracking-wider text-muted">{CATEGORY_LABEL[cat] ?? cat}</div>
                    <ul className="space-y-1.5">
                      {items.map((i) => (
                        <li key={i.itemId} className="flex items-center gap-2 rounded-xl bg-ink-deep/60 p-1.5">
                          <Art url={i.assetUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-black">{i.name}</span>
                            <span className="block truncate text-[10px] font-bold text-muted">
                              {i.default ? "starter" : i.source}
                              {i.acquiredAt ? ` · ${exact(i.acquiredAt)}` : ""}
                              {i.equipped && <span className="text-green-glow"> · equipped</span>}
                            </span>
                          </span>
                          {i.default ? (
                            <span className="px-2 text-[10px] font-black text-muted">can&apos;t take</span>
                          ) : (
                            <button className="btn3d coral sm !min-h-8 !px-2.5 !text-xs" onClick={() => takeBack(i)}>
                              Take back
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {d.itemHistory.length > 0 && (
                <>
                  <h3 className="eyebrow mt-5">Gift history</h3>
                  <ul className="mt-2 space-y-1 text-[11px]">
                    {d.itemHistory.slice(0, 12).map((g) => (
                      <li key={g.id} className="flex justify-between gap-2 rounded-lg bg-ink-deep/50 px-2 py-1">
                        <span className="min-w-0 truncate font-bold">
                          <span className={g.action === "grant" ? "text-green-glow" : "text-coral"}>{g.action === "grant" ? "+" : "−"}</span> {g.itemId}
                          <span className="text-muted"> · {g.source === "streak" ? "7-day streak" : `${g.actor}: ${g.reason ?? ""}`}</span>
                        </span>
                        <span className="shrink-0 text-muted" title={exact(g.at)}>
                          {timeAgo(g.at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
      {gifting && d && <GiftDialog playerId={id} name={d.player.displayName} owned={new Set(d.inventory.map((i) => i.itemId))} onClose={() => setGifting(false)} onDone={refresh} />}
      {coins && d && <CoinsDialog playerId={id} name={d.player.displayName} have={d.balance.gameCoinsAvailable} onClose={() => setCoins(false)} onDone={refresh} />}
    </>
  );
}

function GiftDialog({ playerId, name, owned, onClose, onDone }: { playerId: string; name: string; owned: Set<string>; onClose: () => void; onDone: () => void }) {
  const { toast } = useAdmin();
  const catalog = useAdminData(() => admin.catalog(), "catalog");
  const [cat, setCat] = useState<(typeof GIFT_CATEGORIES)[number]>("HandSkin");
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<CatalogItemView | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  // One key per chosen item: a double click or a retry applies the gift once.
  const [key, setKey] = useState(newKey);
  const items = (catalog.data ?? []).filter((i) => i.category === cat && (!q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase()) || i.id.includes(q.trim().toLowerCase())));

  async function send() {
    if (!pick || !reason.trim()) return;
    setBusy(true);
    try {
      const r = await adminOps.gift(playerId, pick.id, reason.trim(), key);
      toast(`${r.itemName} gifted to ${name}${r.replayed ? " (already done)" : ""}.`);
      onDone();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not gift it.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={<h2 className="title-3d text-2xl leading-tight">Gift to {name}</h2>}>
      <Segmented<(typeof GIFT_CATEGORIES)[number]>
        label="Kind"
        value={cat}
        onChange={(v) => {
          setCat(v);
          setPick(null);
        }}
        options={GIFT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
      />
      <div className="mt-2">
        <SearchField value={q} onChange={setQ} placeholder="Search items" />
      </div>
      <ul className="mt-2 grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-1">
        {!catalog.data && <Spinner />}
        {items.map((i) => {
          const has = owned.has(i.id) || i.defaultOwned;
          return (
            <li key={i.id}>
              <button
                disabled={has}
                onClick={() => {
                  setPick(i);
                  setKey(newKey());
                }}
                className={`flex w-full items-center gap-2 rounded-xl bg-ink-deep/60 p-1.5 text-left transition disabled:opacity-40 ${pick?.id === i.id ? "ring-2 ring-yellow" : "hover:bg-ink-deep"}`}
              >
                <Art url={i.assetUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-black">{i.name}</span>
                  <span className="flex items-center gap-1">
                    <TierBadge tier={i.tier} className="!px-1.5 !text-[8px]" />
                    {has && <span className="text-[9px] font-black text-muted">owned</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <input className="field mt-3" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, goes in the audit log)" aria-label="Reason" />
      <button className="btn3d mt-3 w-full" disabled={!pick || !reason.trim() || busy} onClick={send}>
        <Icon name="gift" size={18} /> {busy ? "…" : pick ? `Gift ${pick.name}` : "Pick an item"}
      </button>
      <p className="mt-2 text-[11px] font-bold text-muted">They&apos;ll see “You received {pick?.name ?? "…"}” the next time they open the app. Story and streak characters can be gifted too.</p>
    </Modal>
  );
}

function CoinsDialog({ playerId, name, have, onClose, onDone }: { playerId: string; name: string; have: number; onClose: () => void; onDone: () => void }) {
  const { toast } = useAdmin();
  const [mode, setMode] = useState<"grant" | "deduct">("grant");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newKey);
  const n = Number(amount);
  const valid = n > 0 && n <= 1_000_000 && reason.trim().length > 0 && (mode === "grant" || n <= have);
  const after = mode === "grant" ? have + n : have - n;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await adminOps.adjustCoins(playerId, mode === "grant" ? n : -n, reason.trim(), `${key}:${mode}:${n}`);
      toast(`${mode === "grant" ? "Granted" : "Deducted"} ${n.toLocaleString("en-NG")} coins ${mode === "grant" ? "to" : "from"} ${name}.`);
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed.");
      setStep("form");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={<h2 className="title-3d text-2xl leading-tight">{step === "confirm" ? "Sure?" : `Coins for ${name}`}</h2>}>
      <div className="mb-3 flex items-center justify-between rounded-2xl bg-ink-deep/60 p-3">
        <span className="text-[11px] font-bold text-muted">has</span>
        <Coins value={have} size={18} className="text-lg" />
      </div>
      {step === "form" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) setStep("confirm");
          }}
          className="space-y-3"
        >
          <Segmented<"grant" | "deduct">
            label="Direction"
            value={mode}
            onChange={setMode}
            options={[
              { value: "grant", label: "Grant +" },
              { value: "deduct", label: "Deduct −" },
            ]}
            color={(v) => (v === "grant" ? "#2ed38f" : "#f05d4e")}
          />
          <input className="field digits !text-xl" inputMode="numeric" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 7))} placeholder="Amount" aria-label="Amount" />
          <input className="field" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, goes in the audit log)" aria-label="Reason" />
          {mode === "deduct" && n > have && <p className="text-xs font-bold text-coral">They only have {have.toLocaleString("en-NG")} coins.</p>}
          {error && <p className="rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral">{error}</p>}
          <button className={`btn3d w-full ${mode === "deduct" ? "coral" : ""}`} disabled={!valid}>
            Continue
          </button>
        </form>
      ) : (
        <div>
          <p className="text-sm font-semibold text-cream/90">
            {mode === "grant" ? "Grant" : "Deduct"} <span className="digits text-yellow">{n.toLocaleString("en-NG")}</span> Game Coins. Balance goes from <span className="digits">{have.toLocaleString("en-NG")}</span> to{" "}
            <span className={`digits ${mode === "grant" ? "text-green-glow" : "text-coral"}`}>{after.toLocaleString("en-NG")}</span>.
          </p>
          <p className="mt-2 rounded-xl bg-ink-deep/60 px-3 py-2 text-xs font-bold text-muted">Reason: {reason}</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button className="btn3d dark" onClick={() => setStep("form")} disabled={busy}>
              Back
            </button>
            <button className={`btn3d ${mode === "deduct" ? "coral" : ""}`} onClick={submit} disabled={busy}>
              {busy ? "…" : mode === "grant" ? "Grant coins" : "Deduct coins"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Web vs mobile at a glance (signed-up players, last 30 days); each tile also filters the list. */
function AppSplit({ apps, value, onChange }: { apps?: { web: number; mobile: number; both: number; webOnly: number; mobileOnly: number; lagosLife?: number; windowDays: number }; value: PlatformFilter; onChange: (v: PlatformFilter) => void }) {
  const tiles: { id: PlatformFilter; label: string; glyph: string; n?: number; hint: string }[] = [
    { id: "web", label: "Web", glyph: "🌐", n: apps?.web, hint: apps ? `${apps.webOnly.toLocaleString("en-NG")} web only` : "" },
    { id: "mobile", label: "Mobile app", glyph: "📱", n: apps?.mobile, hint: apps ? `${apps.mobileOnly.toLocaleString("en-NG")} app only` : "" },
    { id: "both", label: "Both", glyph: "🔁", n: apps?.both, hint: "web and app" },
    { id: "lagoslife", label: "Lagos Life", glyph: "👑", n: apps?.lagosLife, hint: "plays inside Lagos Life" },
  ];
  return (
    <section className="mb-3" aria-label="Web, mobile and Lagos Life players">
      <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-muted">Plays on · last {apps?.windowDays ?? 30} days · tap to filter</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((t) => (
          <button
            key={t.id}
            onClick={() => onChange(value === t.id ? "all" : t.id)}
            aria-pressed={value === t.id}
            className={`panel flat flex items-center gap-2 p-2.5 text-left transition hover:brightness-110 ${value === t.id ? "ring-2 ring-yellow" : ""}`}
          >
            <span className="text-xl" aria-hidden>
              {t.glyph}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-black uppercase tracking-wider text-muted">{t.label}</span>
              <span className="title-3d digits text-xl leading-none">{t.n === undefined ? "…" : t.n.toLocaleString("en-NG")}</span>
              <span className="block truncate text-[10px] font-bold text-muted">{t.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
