"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Icon } from "@/components/Icon";
import { avatarSrc } from "@/lib/assets";
import { adminAccounts, type BanView, type TestAccountView, type AccountCluster, type ClusterBy, type GuardPolicy, type LinkedAccount, type ModPlayer, type ModPlayerDetail } from "@/lib/admin-accounts";
import { useAdmin } from "../_components/AdminShell";
import { EmptyState, ErrorNote, Label, PageHeader, SearchField, Segmented, Spinner, Toggle, Unavailable, copyText, fmtTime, timeAgo, useAdminData, useDebounced } from "../_components/ui";

/** /admin/moderation?player=<id> opens that player (other admin pages link here). */
export default function ModerationPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Moderation />
    </Suspense>
  );
}

type Section = "players" | "suspended" | "bans" | "tests" | "linked" | "policy";

function Moderation() {
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("player");
  const [section, setSection] = useState<Section>("players");
  const select = (id: string | null) => router.replace(id ? `/admin/moderation?player=${encodeURIComponent(id)}` : "/admin/moderation", { scroll: false });

  return (
    <div>
      <PageHeader eyebrow="Moderation" title="Fair play" sub="Suspend and reinstate players, see accounts that share a device or network, and set the multiple-accounts policy. Every action is audited." />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Segmented<Section>
            label="Section"
            value={section}
            onChange={setSection}
            options={[
              { value: "players", label: "Players" },
              { value: "suspended", label: "Suspended" },
              { value: "bans", label: "Bans" },
              { value: "tests", label: "Test accounts" },
              { value: "linked", label: "Linked" },
              { value: "policy", label: "Policy" },
            ]}
          />
          {section === "players" && <PlayerSearch selected={selected} onSelect={select} />}
          {section === "suspended" && <SuspendedList selected={selected} onSelect={select} />}
          {section === "bans" && <BanList onSelect={select} />}
          {section === "tests" && <TestAccounts onSelect={select} />}
          {section === "linked" && <Clusters onSelect={select} />}
          {section === "policy" && <Policy />}
        </div>
        <div>{selected ? <PlayerPanel key={selected} id={selected} onSelect={select} /> : <EmptyState icon="shield" title="Pick a player">Search on the left, or open one from Players, Suspended or Linked.</EmptyState>}</div>
      </div>
    </div>
  );
}

function StatusBadge({ p }: { p: Pick<ModPlayer, "suspended" | "role"> }) {
  if (p.suspended) return <span className="rounded-full bg-coral px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-ink">Suspended</span>;
  if (p.role === "admin") return <span className="rounded-full bg-green px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-ink">Admin</span>;
  if (p.role === "guest") return <span className="rounded-full bg-yellow px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-ink">Guest</span>;
  return null;
}

function PlayerRow({ p, active, onClick }: { p: ModPlayer; active: boolean; onClick: () => void }) {
  return (
    <li>
      <button onClick={onClick} className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${active ? "bg-gradient-to-b from-[#1d2558] to-ink-deep shadow-[inset_0_0_0_2px_#f6c744]" : "bg-ink-deep/60 hover:bg-ink-deep"}`}>
        <img src={avatarSrc(p.avatarId)} alt="" className="h-10 w-10 shrink-0 rounded-full bg-ink-soft object-cover" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-black">{p.displayName}</span>
            <StatusBadge p={p} />
          </span>
          <span className="block truncate text-xs font-bold text-muted">
            {p.username ? `@${p.username}` : "no username"} · {p.email ?? "no email"}
          </span>
        </span>
        <span className="shrink-0 text-[11px] font-bold text-muted">{timeAgo(p.lastSeenAt)}</span>
      </button>
    </li>
  );
}

function PlayerSearch({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 250);
  const list = useAdminData(() => adminAccounts.searchPlayers(dq), `mod-search:${dq}`);
  return (
    <section className="panel flat p-3">
      <SearchField value={q} onChange={setQ} placeholder="Name, @username, email or id" />
      <div className="mt-3">
        {list.error !== undefined && !list.data ? (
          <Unavailable error={list.error} what="Moderation" onRetry={list.reload} />
        ) : !list.data ? (
          <Spinner />
        ) : list.data.length === 0 ? (
          <p className="py-6 text-center text-sm font-bold text-muted">Nobody matches.</p>
        ) : (
          <ul className="space-y-1.5">
            {list.data.map((p) => (
              <PlayerRow key={p.playerId} p={p} active={p.playerId === selected} onClick={() => onSelect(p.playerId)} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function SuspendedList({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const list = useAdminData(() => adminAccounts.suspended(), "mod-suspended");
  return (
    <section className="panel flat p-3">
      {!list.data ? (
        list.error !== undefined ? <ErrorNote error={list.error} onRetry={list.reload} /> : <Spinner />
      ) : list.data.length === 0 ? (
        <EmptyState icon="check" title="Nobody is suspended">Clean table. Long may it last.</EmptyState>
      ) : (
        <ul className="space-y-1.5">
          {list.data.map((p) => (
            <li key={p.playerId}>
              <PlayerRow p={p} active={p.playerId === selected} onClick={() => onSelect(p.playerId)} />
              <p className="px-3 pb-1 pt-0.5 text-[11px] font-bold text-muted">
                {p.suspendedUntil ? `until ${fmtTime(p.suspendedUntil)}` : "indefinitely"} · {p.suspensionReason}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Accounts that look like tests (test email domains, test names): review, untick any to keep, delete the rest in one go. */
function TestAccounts({ onSelect }: { onSelect: (id: string) => void }) {
  const list = useAdminData(() => adminAccounts.testAccounts(), "mod-tests");
  const { toast, confirm } = useAdmin();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const chosen = (list.data ?? []).filter((a) => !skip.has(a.playerId));

  async function removeAll() {
    const why = await confirm({
      title: `Delete ${chosen.length} test account${chosen.length === 1 ? "" : "s"}?`,
      body: "Each account and all its data (coins, items, story, friends, history) is removed for good. This can't be undone.",
      confirmLabel: "Delete for good",
      tone: "coral",
      reason: { label: "Reason (for the audit log)", placeholder: "test accounts" },
    });
    if (why === null) return;
    setBusy(true);
    try {
      const results = await adminAccounts.deletePlayers(chosen.map((a) => a.playerId), why || "test accounts");
      const done = results.filter((r) => r.deleted).length;
      const kept = results.filter((r) => !r.deleted);
      toast(kept.length ? `Deleted ${done}. Kept ${kept.length}: ${kept[0].reason}` : `Deleted ${done} test account${done === 1 ? "" : "s"}.`, kept.length === 0);
      setSkip(new Set());
      list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't delete.", false);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setSkip((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <section className="panel flat p-3">
      <p className="mb-2 text-xs font-bold text-muted">Accounts with test email domains (resend.dev, test.local, example.com) or test names. Untick any you want to keep.</p>
      {!list.data ? (
        list.error !== undefined ? <ErrorNote error={list.error} onRetry={list.reload} /> : <Spinner />
      ) : list.data.length === 0 ? (
        <EmptyState icon="check" title="No test accounts">Nothing to clean up.</EmptyState>
      ) : (
        <>
          <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
            {list.data.map((a: TestAccountView) => (
              <li key={a.playerId} className="flex items-center gap-2 rounded-xl bg-ink-deep/50 px-2 py-1.5">
                <input type="checkbox" className="h-4 w-4 accent-coral" checked={!skip.has(a.playerId)} onChange={() => toggle(a.playerId)} aria-label={`Delete ${a.displayName}`} />
                <button className="min-w-0 flex-1 text-left" onClick={() => onSelect(a.playerId)}>
                  <span className="block truncate text-sm font-black">
                    {a.displayName} {a.username ? <span className="text-muted">@{a.username}</span> : null}
                  </span>
                  <span className="block truncate text-[11px] font-bold text-muted">
                    {a.email ?? a.role} · {a.why} · seen {timeAgo(a.lastSeenAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button className="btn3d coral mt-3 w-full" disabled={busy || chosen.length === 0} onClick={removeAll}>
            Delete {chosen.length} test account{chosen.length === 1 ? "" : "s"}
          </button>
        </>
      )}
    </section>
  );
}

/** Permanent address and device bans (non-admins who probed the admin area). Lifting a ban doesn't reinstate the account. */
function BanList({ onSelect }: { onSelect: (id: string) => void }) {
  const list = useAdminData(() => adminAccounts.bans(), "mod-bans");
  const { toast } = useAdmin();
  const [busy, setBusy] = useState<string | null>(null);
  async function lift(b: BanView) {
    setBusy(b.id);
    try {
      await adminAccounts.liftBan(b.id);
      toast(`Lifted the ${b.kind} ban on ${b.value}`);
      list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not lift the ban.", false);
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="panel flat p-3">
      <p className="mb-2 text-xs font-bold text-muted">Signed-in players who open the admin area without admin rights are suspended, and their address and device are refused for good.</p>
      {!list.data ? (
        list.error !== undefined ? <ErrorNote error={list.error} onRetry={list.reload} /> : <Spinner />
      ) : list.data.length === 0 ? (
        <EmptyState icon="check" title="No bans">Nobody has tried the back door.</EmptyState>
      ) : (
        <ul className="space-y-1.5">
          {list.data.map((b) => (
            <li key={b.id} className="rounded-xl bg-ink-deep/50 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-coral px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-ink">{b.kind}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{b.value}</span>
                <button className="btn3d dark sm !min-h-8 !px-2.5 !text-xs" disabled={busy === b.id} onClick={() => lift(b)}>
                  Lift
                </button>
              </div>
              <p className="mt-1 text-[11px] font-bold text-muted">
                {timeAgo(b.createdAt)} · {b.reason}
                {b.playerId && (
                  <>
                    {" · "}
                    <button className="font-black text-green-glow underline" onClick={() => onSelect(b.playerId!)}>
                      open player
                    </button>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SHARED_LABEL: Record<string, string> = { device: "same device", fingerprint: "same browser + network", network: "same network" };

function LinkedRow({ a, onSelect }: { a: LinkedAccount; onSelect: (id: string) => void }) {
  return (
    <li>
      <button onClick={() => onSelect(a.playerId)} className="flex w-full items-center gap-2 rounded-xl bg-ink-deep/50 px-2.5 py-2 text-left hover:bg-ink-deep">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-black">{a.displayName}</span>
            <StatusBadge p={a} />
          </span>
          <span className="block truncate text-[11px] font-bold text-muted">
            {a.username ? `@${a.username}` : a.role} · joined {fmtTime(a.createdAt)} · seen {timeAgo(a.lastSeenAt)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          {a.shared.map((s) => (
            <span key={s} className={`rounded-full px-1.5 py-px text-[9px] font-black uppercase tracking-wider ${s === "device" ? "bg-coral text-ink" : s === "fingerprint" ? "bg-yellow text-ink" : "bg-white/10 text-muted"}`}>
              {SHARED_LABEL[s] ?? s}
            </span>
          ))}
        </span>
      </button>
    </li>
  );
}

function Clusters({ onSelect }: { onSelect: (id: string) => void }) {
  const [by, setBy] = useState<ClusterBy>("device");
  const [days, setDays] = useState(30);
  const list = useAdminData(() => adminAccounts.clusters(by, days), `clusters:${by}:${days}`);
  return (
    <section className="panel flat space-y-3 p-3">
      <Segmented<ClusterBy>
        label="Group by"
        value={by}
        onChange={setBy}
        options={[
          { value: "device", label: "Device" },
          { value: "fingerprint", label: "Browser+net" },
          { value: "network", label: "Network" },
        ]}
      />
      <label className="flex items-center gap-2 text-xs font-bold text-muted">
        Last
        <select className="field !h-9 !w-24 !py-0 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              {d} days
            </option>
          ))}
        </select>
      </label>
      {by === "network" && <p className="text-[11px] font-bold text-muted">Mobile networks put many people behind one address: a shared network alone proves little.</p>}
      {!list.data ? (
        list.error !== undefined ? <ErrorNote error={list.error} onRetry={list.reload} /> : <Spinner />
      ) : list.data.length === 0 ? (
        <EmptyState icon="users" title="No shared devices">No {by === "network" ? "network" : by} was used by more than one account.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.data.map((c) => (
            <ClusterCard key={c.value} c={c} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ClusterCard({ c, onSelect }: { c: AccountCluster; onSelect: (id: string) => void }) {
  return (
    <li className="rounded-2xl bg-ink-deep/40 p-2.5 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,.06)]">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="heading text-[15px] leading-tight">
            These <span className="text-yellow">{c.accounts}</span> accounts share a {c.by === "network" ? "network" : c.by === "fingerprint" ? "browser on one network" : "device"}
          </p>
          <code className="block truncate text-[10px] text-muted" title={c.value}>
            {c.value}
          </code>
        </div>
        {c.allowlisted && <span className="shrink-0 rounded-full bg-green px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-ink">Allowed</span>}
      </div>
      <ul className="space-y-1">
        {c.players.map((a) => (
          <LinkedRow key={a.playerId} a={a} onSelect={onSelect} />
        ))}
      </ul>
    </li>
  );
}

/* ---------- One player ---------- */

const DURATIONS: { value: string; label: string }[] = [
  { value: "1", label: "1 day" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "date", label: "Until…" },
  { value: "forever", label: "Indefinitely" },
];

function PlayerPanel({ id, onSelect }: { id: string; onSelect: (id: string | null) => void }) {
  const { toast, confirm, playerId: me } = useAdmin();
  const detail = useAdminData(() => adminAccounts.player(id), `mod-player:${id}`);
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState("3");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);

  if (detail.error !== undefined && !detail.data) return <ErrorNote error={detail.error} onRetry={detail.reload} />;
  if (!detail.data) return <Spinner />;
  const { player: p, sightings, linked } = detail.data;
  const blocked = p.isBot ? "Bots can't be suspended." : p.playerId === me ? "You can't suspend yourself." : p.role === "admin" ? "Admins can't be suspended: remove the admin role in Players first." : null;
  const update = (np: ModPlayer) => detail.setData((d) => ({ ...(d as ModPlayerDetail), player: np }));

  async function suspend() {
    const indefinite = duration === "forever";
    const input = duration === "date" ? { reason: reason.trim(), until: new Date(until).toISOString() } : indefinite ? { reason: reason.trim(), indefinite: true } : { reason: reason.trim(), days: Number(duration) };
    const label = indefinite ? "indefinitely" : duration === "date" ? `until ${new Date(until).toLocaleString("en-NG")}` : `for ${DURATIONS.find((d) => d.value === duration)?.label}`;
    const ok = await confirm({
      title: `Suspend ${p.displayName}?`,
      body: (
        <span>
          They&apos;re signed out everywhere right now and can&apos;t sign in {label}. They get an email with your reason: <b className="text-yellow">{reason.trim()}</b>
        </span>
      ),
      confirmLabel: "Suspend",
      tone: "coral",
    });
    if (ok === null) return;
    setBusy(true);
    try {
      update(await adminAccounts.suspend(p.playerId, input));
      setReason("");
      toast(`${p.displayName} is suspended.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't suspend.", false);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const why = await confirm({
      title: `Delete ${p.displayName}?`,
      body: "Their account, coins, items, story progress, friends and history are removed for good. This can't be undone. Accounts with payments are refused (suspend them instead).",
      confirmLabel: "Delete for good",
      tone: "coral",
      reason: { label: "Reason (for the audit log)", placeholder: "e.g. test account" },
    });
    if (why === null) return;
    setBusy(true);
    try {
      const [r] = await adminAccounts.deletePlayers([p.playerId], why);
      if (r?.deleted) {
        toast(`${p.displayName} was deleted.`);
        onSelect(null);
      } else {
        toast(r?.reason ?? "Couldn't delete.", false);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't delete.", false);
    } finally {
      setBusy(false);
    }
  }

  async function reinstate() {
    const why = await confirm({
      title: `Reinstate ${p.displayName}?`,
      body: "They can sign in and play straight away, and get a welcome-back email.",
      confirmLabel: "Reinstate",
      tone: "green",
      reason: { label: "Note (for the audit log)", placeholder: "e.g. appeal accepted" },
    });
    if (why === null) return;
    setBusy(true);
    try {
      update(await adminAccounts.reinstate(p.playerId, why));
      toast(`${p.displayName} is back.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't reinstate.", false);
    } finally {
      setBusy(false);
    }
  }

  async function allowDevice(deviceId: string) {
    const note = await confirm({ title: "Allow this device?", body: "It can make more accounts than the per-device limit (a family phone, a club tablet).", confirmLabel: "Allow", tone: "green", reason: { label: "Note", placeholder: "e.g. family tablet" } });
    if (note === null) return;
    try {
      await adminAccounts.allow("device", deviceId, note);
      toast("Device allowed.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't allow it.", false);
    }
  }

  const devices = [...new Set(sightings.map((s) => s.deviceId).filter((d): d is string => !!d))];
  const canSubmit = reason.trim().length > 0 && (duration !== "date" || !!until);

  return (
    <div className="space-y-4">
      <section className={`panel relative overflow-hidden p-4 ${p.suspended ? "shadow-[inset_0_0_0_2px_#f05d4e]" : ""}`}>
        <div className="flex items-start gap-3">
          <img src={avatarSrc(p.avatarId)} alt="" className="h-16 w-16 shrink-0 rounded-full bg-ink-soft object-cover" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="title-3d truncate text-[1.7rem] leading-tight">{p.displayName}</h2>
              <StatusBadge p={p} />
            </div>
            <p className="truncate text-sm font-bold text-muted">
              {p.username ? `@${p.username}` : "no username"} · {p.email ?? "no email"} {p.email && (p.emailVerified ? "· verified" : "· not verified")}
            </p>
            <p className="text-xs font-bold text-muted">
              Joined {fmtTime(p.createdAt)} · seen {timeAgo(p.lastSeenAt)} · id{" "}
              <button className="underline" onClick={() => copyText(p.playerId).then((ok) => ok && toast("Id copied."))}>
                {p.playerId}
              </button>
            </p>
          </div>
          <button className="icon-btn !h-9 !w-9" onClick={() => onSelect(null)} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>

        {p.suspended ? (
          <div className="mt-4 rounded-2xl bg-coral/10 p-3">
            <p className="font-black text-coral">
              Suspended {p.suspendedUntil ? `until ${fmtTime(p.suspendedUntil)}` : "indefinitely"}
            </p>
            <p className="text-sm font-bold text-cream/90">{p.suspensionReason}</p>
            <p className="text-[11px] font-bold text-muted">
              by {p.suspendedBy} · {fmtTime(p.suspendedAt)}
            </p>
            <button className="btn3d mt-3 w-full" disabled={busy} onClick={reinstate}>
              <Icon name="check" size={18} /> Reinstate
            </button>
          </div>
        ) : blocked ? (
          <p className="mt-4 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-bold text-muted">{blocked}</p>
        ) : (
          <div className="mt-4 space-y-3 rounded-2xl bg-ink-deep/50 p-3">
            <div>
              <Label htmlFor="mod-reason" hint="The player sees this">
                Reason
              </Label>
              <input id="mod-reason" className="field !h-11" value={reason} maxLength={500} placeholder="e.g. Farming duel coins with several accounts" onChange={(e) => setReason(e.target.value)} />
            </div>
            <div>
              <Label>How long</Label>
              <Segmented<string> label="Duration" value={duration} onChange={setDuration} options={DURATIONS} color={(v) => (v === "forever" ? "#f05d4e" : "#f6c744")} />
              {duration === "date" && <input className="field !h-11 mt-2" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} aria-label="Suspended until" />}
            </div>
            <button className="btn3d coral w-full" disabled={!canSubmit || busy} onClick={suspend}>
              <Icon name="lock" size={18} /> Suspend
            </button>
          </div>
        )}
        {!p.isBot && p.role !== "admin" && (
          <div className="mt-3 rounded-2xl bg-ink-deep/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-black">
                Fraud score{" "}
                <span className={(p.fraudScore ?? 0) >= 50 ? "text-coral" : (p.fraudScore ?? 0) >= 25 ? "text-yellow" : "text-green-glow"}>{(p.fraudScore ?? 0).toFixed(0)}</span>
                <span className="text-muted"> / 50 check · 120 suspend</span>
              </span>
              {((p.fraudScore ?? 0) > 0 || p.identityCheckRequired) && (
                <button
                  className="chip !py-1 text-[11px]"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      update(await adminAccounts.clearFraud(p.playerId));
                      toast("Fraud score cleared.");
                    } catch (e) {
                      toast(e instanceof Error ? e.message : "Couldn't clear it.", false);
                    }
                  }}
                >
                  <Icon name="check" size={12} /> Clear
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] font-bold text-muted">
              {p.identityCheckRequired ? "Must answer the secret question at the next sign-in. " : ""}
              {p.hasSecretQuestion ? "Secret question set." : "No secret question: a password reset by email passes the check."} Points come from admin-area probes and API floods, and halve every week.
            </p>
          </div>
        )}
        {!p.isBot && p.role !== "admin" && (
          <button className="mt-3 w-full text-center text-xs font-black text-coral underline" disabled={busy} onClick={remove}>
            Delete this player and all their data
          </button>
        )}
      </section>

      <section className="panel flat p-4">
        <h3 className="title-3d text-xl">Linked accounts</h3>
        <p className="mb-2 text-xs font-bold text-muted">Accounts seen on the same device, the same browser on the same network, or the same network.</p>
        {linked.length === 0 ? (
          <p className="py-3 text-sm font-bold text-muted">None found.</p>
        ) : (
          <>
            {linked.some((a) => a.shared.includes("device")) && (
              <p className="mb-2 rounded-xl bg-coral/10 px-3 py-2 text-sm font-black text-coral">
                {linked.filter((a) => a.shared.includes("device")).length + 1} accounts share a device with this player.
              </p>
            )}
            <ul className="space-y-1">
              {linked.map((a) => (
                <LinkedRow key={a.playerId} a={a} onSelect={onSelect} />
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel flat p-4">
        <h3 className="title-3d text-xl">Devices and sign-ins</h3>
        {devices.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {devices.map((d) => (
              <button key={d} className="chip !py-1 text-[11px]" onClick={() => allowDevice(d)} title="Allow this device to make more accounts">
                <Icon name="shield" size={12} /> {d.slice(0, 14)}…
              </button>
            ))}
          </div>
        )}
        {sightings.length === 0 ? (
          <p className="py-3 text-sm font-bold text-muted">No sign-ups or sign-ins recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="text-[10px] font-black uppercase tracking-widest text-muted">
                <tr>
                  <th className="py-1.5 pr-2">When</th>
                  <th className="py-1.5 pr-2">What</th>
                  <th className="py-1.5 pr-2">Device</th>
                  <th className="py-1.5 pr-2">Network</th>
                  <th className="py-1.5">Device id</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {sightings.map((s, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap py-1.5 pr-2 text-muted">{fmtTime(s.at)}</td>
                    <td className="py-1.5 pr-2 font-black capitalize">{s.kind}</td>
                    <td className="py-1.5 pr-2">{s.device}</td>
                    <td className="py-1.5 pr-2 font-mono">{s.ipPrefix ?? "—"}</td>
                    <td className="max-w-[9rem] truncate py-1.5 font-mono text-muted" title={s.deviceId ?? undefined}>
                      {s.deviceId ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------- Policy ---------- */

function Policy() {
  const { toast, confirm } = useAdmin();
  const policy = useAdminData(() => adminAccounts.policy(), "mod-policy");
  const [newKind, setNewKind] = useState<"device" | "ip">("ip");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");

  if (policy.error !== undefined && !policy.data) return <Unavailable error={policy.error} what="Policy" onRetry={policy.reload} />;
  if (!policy.data) return <Spinner />;
  const p = policy.data;

  async function save(change: Partial<GuardPolicy>, what: string) {
    const reason = await confirm({ title: `Change: ${what}?`, body: "Applies to new sign-ups at once.", confirmLabel: "Save", tone: "green", reason: { label: "Reason (for the audit log)" } });
    if (reason === null) return;
    try {
      policy.setData(await adminAccounts.savePolicy({ ...change, reason }));
      toast("Policy saved.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    }
  }

  async function add() {
    try {
      policy.setData(await adminAccounts.allow(newKind, value.trim(), note.trim() || undefined));
      setValue("");
      setNote("");
      toast("Allowed.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't add it.", false);
    }
  }

  async function remove(kind: "device" | "ip", v: string) {
    try {
      policy.setData(await adminAccounts.unallow(kind, v));
      toast("Removed from the allowlist.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't remove it.", false);
    }
  }

  const limits: { key: "maxAccountsPerDevice" | "maxAccountsPerIpPerDay" | "maxAccountsPerFingerprintPerNetworkPerDay"; label: string; help: string }[] = [
    { key: "maxAccountsPerDevice", label: "Accounts per device", help: "Guests count. Upgrading your own guest doesn't." },
    { key: "maxAccountsPerIpPerDay", label: "New accounts per address / day", help: "Soft: mobile networks share addresses." },
    { key: "maxAccountsPerFingerprintPerNetworkPerDay", label: "Same browser + network / day", help: "Catches cleared storage. Popular phones look alike: keep ≥ 2." },
  ];

  return (
    <section className="panel flat space-y-4 p-3">
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-ink-deep/60 p-3">
        <span>
          <span className="block font-black">Multiple-accounts limits</span>
          <span className="block text-xs font-bold text-muted">{p.enabled ? "On for sign-ups and guests" : "Off: anyone can make accounts"}</span>
        </span>
        <Toggle on={p.enabled} onChange={(v) => save({ enabled: v }, v ? "turn the limits on" : "turn the limits off")} label="Limits on" />
      </div>
      {limits.map((l) => (
        <LimitRow key={l.key} label={l.label} help={l.help} value={p[l.key]} onSave={(v) => save({ [l.key]: v }, `${l.label} = ${v === 0 ? "no limit" : v}`)} />
      ))}
      <p className="text-[11px] font-bold text-muted">0 = no limit. These stop casual duplicate accounts; a new browser, cleared storage or a VPN gets around them.</p>

      <div>
        <h3 className="heading text-lg">Allowlist</h3>
        <div className="mt-2 grid gap-2">
          <Segmented<"device" | "ip">
            label="Kind"
            value={newKind}
            onChange={setNewKind}
            options={[
              { value: "ip", label: "Address / network" },
              { value: "device", label: "Device id" },
            ]}
          />
          <input className="field !h-11" value={value} placeholder={newKind === "ip" ? "102.89.34.7 or 102.89.34.0/24" : "d_…"} onChange={(e) => setValue(e.target.value)} />
          <input className="field !h-11" value={note} placeholder="Note (e.g. school wifi)" onChange={(e) => setNote(e.target.value)} />
          <button className="btn3d sm" disabled={!value.trim()} onClick={add}>
            <Icon name="plus" size={16} /> Allow
          </button>
        </div>
        <ul className="mt-3 space-y-1">
          {[...p.allowedIps.map((e) => ({ ...e, kind: "ip" as const })), ...p.allowedDevices.map((e) => ({ ...e, kind: "device" as const }))].map((e) => (
            <li key={e.kind + e.value} className="flex items-center gap-2 rounded-xl bg-ink-deep/50 px-2.5 py-2 text-xs">
              <span className={`rounded-full px-1.5 py-px text-[9px] font-black uppercase ${e.kind === "ip" ? "bg-white/10 text-muted" : "bg-yellow text-ink"}`}>{e.kind}</span>
              <span className="min-w-0 flex-1">
                <code className="block truncate font-black text-cream">{e.value}</code>
                <span className="block truncate text-muted">
                  {e.note ?? "—"} · {e.addedBy} · {fmtTime(e.addedAt)}
                </span>
              </span>
              <button className="text-coral" onClick={() => remove(e.kind, e.value)} aria-label="Remove">
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
          {p.allowedIps.length + p.allowedDevices.length === 0 && <li className="text-xs font-bold text-muted">Nothing allowed yet.</li>}
        </ul>
      </div>
    </section>
  );
}

function LimitRow({ label, help, value, onSave }: { label: string; help: string; value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  const n = Math.max(0, Math.floor(Number(v) || 0));
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-ink-deep/40 p-3">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-black">{label}</span>
        <span className="block text-[11px] font-bold text-muted">{help}</span>
      </span>
      <input className="field !h-10 !w-20 text-center" type="number" min={0} value={v} onChange={(e) => setV(e.target.value)} aria-label={label} />
      <button className="btn3d sm !px-3" disabled={n === value} onClick={() => onSave(n)}>
        Save
      </button>
    </div>
  );
}
