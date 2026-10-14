"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Hand } from "@/components/Hand";
import { Icon } from "@/components/Icon";
import { Tilt } from "@/components/Tilt";
import { admin, assetSrc, type CatalogCategory, type CatalogItemView, type PowerView, type SoundEventView } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { AnyIconView, Art, BotBadge, Coins, DiabolicalBadge, EmptyState, PageHeader, SearchField, Spinner, TierBadge, Toggle, Unavailable, useAdminData } from "../_components/ui";
import { CATEGORY_TABS, artFor, tabFor } from "./categories";
import { CatalogEditor } from "./Editor";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
export default function CatalogPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Catalog />
    </Suspense>
  );
}

type StatusFilter = "all" | "on" | "off" | "diabolical";

function Catalog() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { toast, confirm } = useAdmin();
  const tab = (CATEGORY_TABS.find((t) => t.key === params.get("tab"))?.key ?? "HandSkin") as CatalogCategory;
  const editId = params.get("edit");
  const creating = params.get("new") === "1";
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [busy, setBusy] = useState<string | null>(null);

  const items = useAdminData(() => admin.catalog(), "catalog");
  const powers = useAdminData<PowerView[]>(() => admin.powers(), "powers");
  const events = useAdminData<SoundEventView[]>(() => admin.soundEvents(), "events");

  const go = (next: { tab?: CatalogCategory; edit?: string | null; new?: boolean }) => {
    const s = new URLSearchParams();
    s.set("tab", next.tab ?? tab);
    if (next.edit) s.set("edit", next.edit);
    if (next.new) s.set("new", "1");
    router.replace(`${pathname}?${s.toString()}`, { scroll: false });
  };

  const current = tabFor(tab);
  const all = items.data ?? [];
  const needle = q.trim().toLowerCase();
  const list = all
    .filter((i) => i.category === tab)
    .filter((i) => !needle || i.name.toLowerCase().includes(needle) || i.id.includes(needle) || (i.region ?? "").toLowerCase().includes(needle) || (i.soundEvent ?? "").includes(needle))
    .filter((i) => (status === "on" ? i.enabled : status === "off" ? !i.enabled : status === "diabolical" ? i.diabolical : true));
  const editing = editId ? all.find((i) => i.id === editId) : undefined;

  function replace(item: CatalogItemView) {
    items.setData((prev = []) => (prev.some((i) => i.id === item.id) ? prev.map((i) => (i.id === item.id ? item : i)) : [...prev, item]));
  }

  async function setEnabled(item: CatalogItemView, enabled: boolean) {
    if (!enabled) {
      const ok = await confirm({
        title: `Disable ${item.name}?`,
        body: (
          <>
            It disappears from the shop{item.botDifficulty ? " and stops being dealt as a bot" : ""}
            {item.diabolical ? ", and its powers switch off" : ""}. Players who own it keep it in their inventory. You can switch it back on any time.
          </>
        ),
        confirmLabel: "Disable",
      });
      if (ok === null) return;
    }
    setBusy(item.id);
    try {
      const next = await admin.setEnabled(item.id, enabled);
      replace(next);
      toast(`${next.name} ${enabled ? "is live again" : "is switched off"}.`);
      if (item.category === "Sound") items.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't change it.", false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Catalog"
        title="Shelves"
        sub="Hands, characters, skins, rooms, chants, sounds and coin packs. Edits go live immediately."
        right={
          <button className="btn3d" onClick={() => go({ new: true })}>
            <Icon name="plus" size={18} /> New {current.one}
          </button>
        }
      />

      <div className="scrollbar-none -mx-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0" role="tablist" aria-label="Category">
        {CATEGORY_TABS.map((t) => {
          const n = all.filter((i) => i.category === t.key).length;
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={active}
              onClick={() => go({ tab: t.key })}
              className={`flex min-w-[5.6rem] shrink-0 flex-col items-center gap-0.5 rounded-t-2xl px-2.5 pb-2 pt-2.5 text-[11px] font-black transition ${active ? "bg-gradient-to-b from-green to-green-deep text-soft shadow-[inset_0_-3px_0_var(--color-yellow)]" : "bg-ink-soft text-muted hover:text-soft"}`}
            >
              <AnyIconView i={t.icon} size={20} />
              <span className="whitespace-nowrap">
                {t.label} <span className="opacity-70">{items.data ? n : ""}</span>
              </span>
            </button>
          );
        })}
      </div>

      <section className="panel flat rounded-tl-none p-3 sm:p-4">
        <p className="mb-3 text-xs font-bold text-muted">{current.tagline}</p>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
          <SearchField value={q} onChange={setQ} placeholder={`Search ${current.label.toLowerCase()}`} />
          <div className="flex gap-1 overflow-x-auto rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]" role="radiogroup" aria-label="Status filter">
            {(["all", "on", "off", ...(tab === "HandSkin" || tab === "Character" ? ["diabolical"] : [])] as StatusFilter[]).map((s) => (
              <button
                key={s}
                role="radio"
                aria-checked={status === s}
                onClick={() => setStatus(s)}
                className={`min-h-9 shrink-0 rounded-xl px-3 text-xs font-black capitalize ${status === s ? (s === "diabolical" ? "bg-coral text-ink" : "bg-green text-ink") : "text-muted"}`}
              >
                {s === "on" ? "Enabled" : s === "off" ? "Disabled" : s}
              </button>
            ))}
          </div>
        </div>

        {items.error !== undefined && !items.data ? (
          <Unavailable error={items.error} what="The catalog" onRetry={items.reload} />
        ) : !items.data ? (
          <Spinner />
        ) : list.length === 0 ? (
          <EmptyState icon="search" title={needle || status !== "all" ? "Nothing matches" : `No ${current.label.toLowerCase()} yet`}>
            {needle || status !== "all" ? "Try another search or filter." : `Create the first ${current.one} with the button above.`}
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {list.map((item) => (
              <li key={item.id}>
                <ItemCard item={item} events={events.data ?? []} busy={busy === item.id} onEdit={() => go({ edit: item.id })} onToggle={(v) => setEnabled(item, v)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {(creating || editing) && (
        <CatalogEditor
          key={editing?.id ?? `new-${tab}`}
          category={editing?.category ?? tab}
          item={editing}
          powers={powers.data ?? []}
          soundEvents={events.data ?? []}
          onClose={() => go({})}
          onSaved={(saved, created) => {
            replace(saved);
            toast(created ? `${saved.name} created.` : `${saved.name} saved.`);
            if (saved.category === "Sound") {
              items.reload();
              events.reload();
            }
            go({ tab: saved.category });
          }}
        />
      )}
      {editId && items.data && !editing && (
        <div className="mt-3">
          <EmptyState icon="search" title={`No item called ${editId}`}>
            It may have a different id. <button className="font-black text-green-glow underline" onClick={() => go({})}>Back to the shelf</button>
          </EmptyState>
        </div>
      )}
    </div>
  );
}

function ItemCard({ item, events, busy, onEdit, onToggle }: { item: CatalogItemView; events: SoundEventView[]; busy: boolean; onEdit: () => void; onToggle: (v: boolean) => void }) {
  const art = artFor(item);
  const ring = !item.enabled
    ? "shadow-[0_0_0_1.5px_rgba(255,255,255,.08)]"
    : item.diabolical
      ? "shadow-[0_0_0_2px_var(--color-coral),0_0_18px_rgba(240,93,78,.4)]"
      : "shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]";
  const event = events.find((e) => e.event === item.soundEvent);
  return (
    <Tilt max={6}>
      <article className={`relative flex h-full flex-col overflow-hidden rounded-2xl bg-ink-deep/70 ${ring}`}>
        <button className={`relative flex h-32 items-center justify-center overflow-hidden ${item.enabled ? "" : "opacity-45 grayscale"}`} onClick={onEdit} aria-label={`Edit ${item.name}`}>
          {item.category === "CoinPack" ? (
            <div className="flex flex-col items-center">
              <div className="flex -space-x-3">
                {Array.from({ length: Math.max(1, Math.min(4, Math.ceil(item.grantsGameCoins / 800))) }).map((_, i) => (
                  <Coin key={i} size="hero" style={{ animationDelay: `${i * 0.2}s` }} />
                ))}
              </div>
              <span className="title-3d gold mt-1 text-xl">{item.grantsGameCoins.toLocaleString("en-NG")}</span>
            </div>
          ) : item.category === "Sound" ? (
            <div className="flex flex-col items-center gap-1 text-yellow">
              <Icon name={item.soundEvent?.startsWith("music") ? "music" : "sound"} size={44} />
              <span className="chip !py-0.5 font-mono !text-[10px] text-soft">{item.soundEvent ?? "no event"}</span>
            </div>
          ) : art ? (
            <Art url={art} alt="" className="h-full w-full" fit={item.category === "HandSkin" ? "contain" : "cover"} />
          ) : item.id === "hand-classic" ? (
            <Hand fingers={5} size={100} />
          ) : (
            <Art url={null} className="h-full w-full" />
          )}
          <TierBadge tier={item.tier} className="absolute left-2 top-2" />
          {item.diabolical && <DiabolicalBadge compact className="absolute right-2 top-2" />}
          {item.botDifficulty && <BotBadge difficulty={item.botDifficulty} className="absolute bottom-2 left-2" />}
          {!item.enabled && <span className="anim-stamp absolute rounded-lg border-2 border-coral px-2 py-0.5 text-sm font-black uppercase tracking-widest text-coral">Off</span>}
        </button>
        <div className="flex flex-1 flex-col p-2.5">
          <div className="heading truncate text-[1.05rem] leading-tight" title={item.name}>
            {item.name}
          </div>
          <code className="truncate text-[10px] text-muted" title={item.id}>
            {item.id}
          </code>
          {item.category === "Sound" ? (
            <>
              <p className="mt-1 line-clamp-1 text-[11px] font-bold text-cream/80">{event?.label ?? item.soundEvent}</p>
              {item.assetUrl ? <audio controls preload="none" src={assetSrc(item.assetUrl)} className="mt-1 h-8 w-full" aria-label={`Play ${item.name}`} /> : <p className="mt-1 text-[11px] text-muted">No file yet</p>}
            </>
          ) : (
            <p className="mt-1 line-clamp-2 min-h-8 text-[11px] text-muted">{item.description || item.region || "—"}</p>
          )}
          {item.category === "HandSkin" && (
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[10px] font-black">
              <MiniBar label="PWR" v={item.power} color={palette.coral} />
              <MiniBar label="GRD" v={item.guard} color={palette.sky} />
            </div>
          )}
          <div className="mt-auto flex items-center justify-between gap-2 pt-2">
            <span className="min-w-0 truncate text-sm">
              {item.category === "CoinPack" ? (
                <span className="digits text-yellow">
                  {item.moneyCurrency === "NGN" || !item.moneyCurrency ? "₦" : `${item.moneyCurrency} `}
                  {Number(item.priceMoney ?? 0).toLocaleString("en-NG")}
                </span>
              ) : item.defaultOwned ? (
                <span className="text-xs font-black text-green-glow">Starter</span>
              ) : item.category === "Sound" ? (
                <span className="text-xs font-black text-muted">{item.enabled ? "Active" : "Inactive"}</span>
              ) : item.priceGameCoins === 0 ? (
                <span className="text-xs font-black text-green-glow">Free</span>
              ) : (
                <Coins value={item.priceGameCoins} size={15} />
              )}
            </span>
            <Toggle size="sm" on={item.enabled} disabled={busy || (item.defaultOwned && item.enabled)} onChange={onToggle} label={item.enabled ? `Disable ${item.name}` : `Enable ${item.name}`} />
          </div>
          <button className="btn3d dark sm mt-2 w-full !min-h-9" onClick={onEdit}>
            <Icon name="settings" size={14} /> Edit
          </button>
        </div>
      </article>
    </Tilt>
  );
}

function MiniBar({ label, v, color }: { label: string; v: number; color: string }) {
  return (
    <span className="block">
      <span className="flex justify-between text-muted">
        <span>{label}</span>
        <span className="digits text-soft">{v.toFixed(2)}</span>
      </span>
      <span className="xpbar mt-0.5 block !h-1.5">
        <span style={{ width: `${((v - 1) / 0.6) * 100}%`, minWidth: 3, background: color, boxShadow: `0 0 6px ${color}` }} />
      </span>
    </span>
  );
}
