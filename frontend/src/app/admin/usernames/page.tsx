"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { USERNAME_CLASSES, admin, type ReservedUsernameView, type UsernameClass } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { EmptyState, Glyph, PageHeader, SearchField, Segmented, Spinner, Toggle, Unavailable, fmtTime, useAdminData } from "../_components/ui";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
const CLASS_INFO: Record<UsernameClass, { color: string; blurb: string; price: number }> = {
  System: { color: palette.muted, blurb: "Never available (admin, support, brand words).", price: 0 },
  Game: { color: palette.greenGlow, blurb: "Game words. Premium, sold for coins.", price: 5000 },
  Celebrity: { color: palette.yellow, blurb: "Well-known names. Premium.", price: 25000 },
};

function ClassChip({ cls }: { cls: UsernameClass }) {
  const c = CLASS_INFO[cls]?.color ?? palette.muted;
  return (
    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider" style={{ color: c, boxShadow: `inset 0 0 0 1.5px ${c}99`, background: `${c}1a` }}>
      {cls}
    </span>
  );
}

export default function UsernamesPage() {
  const { toast, confirm } = useAdmin();
  const list = useAdminData(() => admin.usernames(), "usernames");
  const [cls, setCls] = useState<UsernameClass | "all">("all");
  const [q, setQ] = useState("");
  const [sale, setSale] = useState<"any" | "forSale" | "sold">("any");
  const [busy, setBusy] = useState<string | null>(null);
  const [limit, setLimit] = useState(60);

  // add form
  const [name, setName] = useState("");
  const [newCls, setNewCls] = useState<UsernameClass>("Game");
  const [price, setPrice] = useState("");
  const [forSale, setForSale] = useState(true);
  const [addError, setAddError] = useState<string | null>(null);

  const upsertLocal = (r: ReservedUsernameView) =>
    list.setData((prev = []) => {
      const i = prev.findIndex((x) => x.name.toLowerCase() === r.name.toLowerCase());
      return i >= 0 ? prev.map((x, j) => (j === i ? r : x)) : [r, ...prev];
    });

  async function save(r: { name: string; class: UsernameClass; priceGameCoins?: number; forSale?: boolean }, msg: string) {
    setBusy(r.name);
    try {
      const next = await admin.saveUsername(r);
      upsertLocal(next);
      toast(msg.replace("{name}", next.name));
      return next;
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
      throw e;
    } finally {
      setBusy(null);
    }
  }

  async function toggleSale(r: ReservedUsernameView, next: boolean) {
    if (!next) {
      const ok = await confirm({ title: `Take @${r.name} off sale?`, body: "It stays reserved: nobody can register it or buy it until you put it back on sale.", confirmLabel: "Take off sale", tone: "yellow" });
      if (ok === null) return;
    }
    save({ name: r.name, class: r.class, priceGameCoins: r.priceGameCoins, forSale: next }, next ? "@{name} is on sale." : "@{name} is off sale.").catch(() => undefined);
  }

  async function release(r: ReservedUsernameView) {
    const ok = await confirm({
      title: `Release @${r.name}?`,
      body: "It stops being reserved and anyone can register it for free. Names somebody bought can't be released.",
      confirmLabel: "Release name",
    });
    if (ok === null) return;
    setBusy(r.name);
    try {
      await admin.releaseUsername(r.name);
      list.setData((prev = []) => prev.filter((x) => x.name !== r.name));
      toast(`@${r.name} released.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't release.", false);
    } finally {
      setBusy(null);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    const n = name.trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_.]{3,20}$/.test(n)) {
      setAddError("Usernames are 3–20 characters: letters, numbers, _ or .");
      return;
    }
    const exists = list.data?.find((x) => x.name.toLowerCase() === n);
    try {
      await save(
        { name: n, class: newCls, priceGameCoins: newCls === "System" ? 0 : price ? Number(price) : CLASS_INFO[newCls].price, forSale: newCls === "System" ? false : forSale },
        exists ? "@{name} updated." : "@{name} reserved.",
      );
      setName("");
      setPrice("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Couldn't save.");
    }
  }

  const needle = q.trim().toLowerCase().replace(/^@/, "");
  const all = list.data ?? [];
  const shown = all.filter((r) => (cls === "all" || r.class === cls) && (!needle || r.name.toLowerCase().includes(needle)) && (sale === "any" || (sale === "sold" ? !!r.ownerPlayerId : r.forSale && !r.ownerPlayerId)));
  

  return (
    <div>
      <PageHeader eyebrow="Usernames" title="Reserved names" sub="Players can't register these. Look-alikes (D4v_ido) and decorations (realdavido) are caught too. Game and celebrity names can be sold for coins." />

      <div className="grid gap-5 2xl:grid-cols-[22rem_1fr]">
        <section className="panel flat h-fit p-4">
          <h2 className="title-3d mb-3 text-2xl">Reserve a name</h2>
          <form onSubmit={add} className="space-y-3">
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
                <Glyph name="at" size={18} />
              </span>
              <input className={`field !h-11 !pl-10 ${addError ? "invalid" : ""}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="username" maxLength={21} aria-label="Username" spellCheck={false} autoCapitalize="none" />
            </div>
            <Segmented<UsernameClass> label="Class" value={newCls} onChange={setNewCls} options={USERNAME_CLASSES.map((c) => ({ value: c, label: c }))} color={(c) => CLASS_INFO[c].color} />
            <p className="text-[11px] font-bold text-muted">{CLASS_INFO[newCls].blurb}</p>
            {newCls !== "System" && (
              <div className="flex items-center gap-3">
                <div className="relative flex-1">
                  <Coin size="sm" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                  <input className="field !h-11 !pl-10" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} placeholder={CLASS_INFO[newCls].price.toLocaleString("en-NG")} aria-label="Price in Game Coins" />
                </div>
                <label className="flex items-center gap-2 text-xs font-black">
                  For sale <Toggle on={forSale} onChange={setForSale} label="For sale" />
                </label>
              </div>
            )}
            {addError && <p className="text-xs font-bold text-coral">{addError}</p>}
            <button className="btn3d w-full" disabled={!name.trim() || busy !== null}>
              <Icon name="lock" size={18} /> Reserve
            </button>
            <p className="text-[11px] text-muted">Reserving an existing name updates its class, price and sale state.</p>
          </form>
        </section>

        <section className="panel flat min-w-0 p-3 sm:p-4">
          <div className="mb-3 flex flex-col gap-2 lg:flex-row">
            <SearchField value={q} onChange={setQ} placeholder="Search names" />
            <select className="field !h-11 lg:!w-40" value={sale} onChange={(e) => setSale(e.target.value as typeof sale)} aria-label="Sale filter">
              <option value="any">Any status</option>
              <option value="forSale">On sale</option>
              <option value="sold">Sold</option>
            </select>
          </div>
          <div className="scrollbar-none -mx-1 mb-3 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="Class">
            {(["all", ...USERNAME_CLASSES] as const).map((c) => (
              <button
                key={c}
                role="tab"
                aria-selected={cls === c}
                onClick={() => setCls(c)}
                className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-black ${cls === c ? "text-ink shadow-[0_3px_0_rgba(0,0,0,.35)]" : "bg-ink-soft text-muted"}`}
                style={cls === c ? { background: c === "all" ? palette.greenGlow : CLASS_INFO[c].color } : undefined}
              >
                {c === "all" ? "All" : c} <span className="opacity-70">{c === "all" ? all.length : all.filter((r) => r.class === c).length}</span>
              </button>
            ))}
          </div>

          {list.error !== undefined && !list.data ? (
            <Unavailable error={list.error} what="Reserved names" onRetry={list.reload} />
          ) : !list.data ? (
            <Spinner />
          ) : shown.length === 0 ? (
            <EmptyState icon="search" title="No names match" />
          ) : (
            <>
              <div className="hidden grid-cols-[minmax(0,1.4fr)_6.5rem_8rem_5.5rem_minmax(0,1fr)_2.5rem] gap-3 px-3 pb-1.5 text-[10px] font-black uppercase tracking-wider text-muted md:grid">
                <span>Name</span>
                <span>Class</span>
                <span>Price</span>
                <span>For sale</span>
                <span>Owner</span>
                <span />
              </div>
              <ul className="space-y-1.5">
                {shown.slice(0, limit).map((r) => (
                  <Row key={r.name} r={r} busy={busy === r.name} onSale={(v) => toggleSale(r, v)} onRelease={() => release(r)} onPrice={(p) => save({ name: r.name, class: r.class, priceGameCoins: p, forSale: r.forSale }, "@{name} now costs " + p.toLocaleString("en-NG") + " coins.").catch(() => undefined)} />
                ))}
              </ul>
              {shown.length > limit && (
                <div className="mt-3 flex flex-col items-center gap-1">
                  <button className="btn3d dark sm" onClick={() => setLimit((l) => l + 60)}>
                    Show more
                  </button>
                  <p className="text-[11px] font-bold text-muted">
                    Showing {limit} of {shown.length}. Search or filter to narrow it down.
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function Row({ r, busy, onSale, onRelease, onPrice }: { r: ReservedUsernameView; busy: boolean; onSale: (v: boolean) => void; onRelease: () => void; onPrice: (p: number) => void }) {
  const [price, setPrice] = useState(String(r.priceGameCoins));
  const sold = !!r.ownerPlayerId;
  const system = r.class === "System";
  const commit = () => {
    const p = Number(price);
    if (price !== "" && p !== r.priceGameCoins) onPrice(p);
  };
  return (
    <li className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-xl bg-ink-deep/60 px-3 py-2 md:grid-cols-[minmax(0,1.4fr)_6.5rem_8rem_5.5rem_minmax(0,1fr)_2.5rem] ${busy ? "opacity-60" : ""}`}>
      <span className="min-w-0 truncate font-black">
        <span className="text-muted">@</span>
        {r.name}
      </span>
      <span className="justify-self-end md:justify-self-start">
        <ClassChip cls={r.class} />
      </span>
      <span className="flex items-center gap-1.5">
        {system ? (
          <span className="text-xs font-bold text-muted">never sold</span>
        ) : (
          <>
            <Coin size="xs" className="shrink-0" />
            <input
              className="field !h-8 !w-24 !rounded-lg !px-2 !text-sm digits"
              inputMode="numeric"
              value={price}
              disabled={sold || busy}
              onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))}
              onBlur={commit}
              onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
              aria-label={`Price of ${r.name}`}
            />
          </>
        )}
      </span>
      <span className="flex items-center justify-end gap-2 md:justify-start">
        <span className="text-[10px] font-black uppercase text-muted md:hidden">For sale</span>
        <Toggle size="sm" on={r.forSale && !sold} disabled={system || sold || busy} onChange={onSale} label={r.forSale ? `Take ${r.name} off sale` : `Put ${r.name} on sale`} />
      </span>
      <span className="col-span-2 min-w-0 truncate text-xs font-bold md:col-span-1">
        {sold ? (
          <span className="text-yellow" title={r.ownerPlayerId ?? ""}>
            Sold {fmtTime(r.soldAt)} · <code className="text-[10px]">{r.ownerPlayerId}</code>
          </span>
        ) : (
          <span className="text-muted">—</span>
        )}
      </span>
      <button className="icon-btn col-start-2 row-start-1 hidden !h-9 !w-9 justify-self-end !bg-gradient-to-b !from-coral !to-coral-deep disabled:opacity-30 md:col-start-auto md:row-start-auto md:inline-flex" onClick={onRelease} disabled={sold || busy} aria-label={`Release ${r.name}`} title={sold ? "Bought names can't be released" : "Release"}>
        <Glyph name="trash" size={15} />
      </button>
      <button className="btn btn-ghost col-span-2 !min-h-8 !rounded-lg text-xs text-coral md:hidden" onClick={onRelease} disabled={sold || busy}>
        <Glyph name="trash" size={13} /> Release
      </button>
    </li>
  );
}
