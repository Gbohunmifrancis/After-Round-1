"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import {
  ApiError,
  DIFFICULTIES,
  TIERS,
  TIER_COLOR,
  admin,
  assetSrc,
  type BotDifficulty,
  type CatalogCategory,
  type CatalogItemInput,
  type CatalogItemView,
  type ItemTier,
  type PowerView,
  type SoundEventView,
} from "@/lib/admin";
import { ArtField, AssetPicker } from "../_components/AssetPicker";
import { BotBadge, DIFFICULTY_COLOR, DiabolicalBadge, Label, Segmented, Toggle, Glyph } from "../_components/ui";
import { ID_PATTERN, THEMES, slug, tabFor } from "./categories";

interface Draft {
  id: string;
  name: string;
  description: string;
  tier: ItemTier;
  price: string;
  priceMoney: string;
  grants: string;
  theme: string;
  defaultOwned: boolean;
  assetUrl: string;
  assets: { key: string; value: string }[];
  power: number;
  guard: number;
  powers: { kind: string; uses: number }[];
  bot: BotDifficulty | "";
  soundEvent: string;
  region: string;
  sortOrder: string;
  enabled: boolean;
  /** Characters: the personality (CharacterKits); sent only when edited. */
  kitTitle: string;
  kitFrame: string;
  kitEntrance: string;
  /** One taunt per line. */
  kitTaunts: string;
  kitVictory: string;
  kitTheme: string;
  kitPerks: Record<string, number>;
  kitDirty: boolean;
  resetKit: boolean;
}

/** The avatar frames the table can draw, and the perks a character can give (with the server's limits, CharacterKits.MaxPerk). */
const FRAMES = ["ankara", "chalk", "creek", "ember", "emerald", "gold", "neon", "royal"];
const PERKS: { kind: string; name: string; max: number; hint: string }[] = [
  { kind: "CoinBoost", name: "Coin Boost (%)", max: 100, hint: "extra Game Coins on every match win" },
  { kind: "ChestBoost", name: "Fat Chest (%)", max: 100, hint: "extra coins from the daily chest" },
  { kind: "StreakShield", name: "Streak Shield (0 or 1)", max: 1, hint: "missing a day keeps the daily streak" },
  { kind: "StoryWhisper", name: "Oracle's Favour (max 5)", max: 5, hint: "extra Oracle's Whispers in Story levels" },
];
const tauntList = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

function draftFrom(category: CatalogCategory, item?: CatalogItemView): Draft {
  return {
    id: item?.id ?? "",
    name: item?.name ?? "",
    description: item?.description ?? "",
    tier: item?.tier ?? "Common",
    price: String(item?.priceGameCoins ?? 0),
    priceMoney: item?.priceMoney ?? "",
    grants: String(item?.grantsGameCoins ?? 0),
    theme: item?.theme ?? (category === "CoinPack" ? "shop" : "lagos-night"),
    defaultOwned: item?.defaultOwned ?? false,
    assetUrl: item?.assetUrl ?? "",
    assets: Object.entries(item?.assets ?? {}).map(([key, value]) => ({ key, value })),
    power: item?.power ?? 1,
    guard: item?.guard ?? 1,
    powers: item?.powers.map((p) => ({ kind: p.kind, uses: p.usesPerMatch })) ?? [],
    bot: item?.botDifficulty ?? "",
    soundEvent: item?.soundEvent ?? "",
    region: item?.region ?? "",
    sortOrder: String(item?.sortOrder ?? 0),
    enabled: item?.enabled ?? true,
    kitTitle: item?.kit?.title ?? "",
    kitFrame: item?.kit?.frame ?? "gold",
    kitEntrance: item?.kit?.entrance ?? "",
    kitTaunts: (item?.kit?.taunts ?? []).join("\n"),
    kitVictory: item?.kit?.victory ?? "",
    kitTheme: item?.kit?.theme ?? "",
    kitPerks: Object.fromEntries(PERKS.map((p) => [p.kind, item?.kit?.perks.find((x) => x.kind === p.kind)?.value ?? 0])),
    // A new character starts its own personality; an existing one sends it only once it's touched.
    kitDirty: !item && category === "Character",
    resetKit: false,
  };
}

/** Which field a server error code belongs to (ContentService.Upsert). */
const FIELD_OF: Record<string, string> = {
  INVALID_NAME: "name",
  INVALID_ID: "id",
  CATEGORY_MISMATCH: "id",
  INVALID_PRICE: "price",
  PRICE_REQUIRED: "price",
  INVALID_GRANT: "price",
  INVALID_TIER: "tier",
  INVALID_STATS: "stats",
  POWERS_NOT_ALLOWED: "powers",
  INVALID_POWER: "powers",
  INVALID_POWER_USES: "powers",
  BOT_NOT_ALLOWED: "bot",
  INVALID_DIFFICULTY: "bot",
  INVALID_SOUND_EVENT: "soundEvent",
  INVALID_ASSET_URL: "art",
  INVALID_KIT: "kit",
};

export function CatalogEditor({
  category,
  item,
  powers,
  soundEvents,
  onSaved,
  onClose,
}: {
  category: CatalogCategory;
  item?: CatalogItemView;
  powers: PowerView[];
  soundEvents: SoundEventView[];
  onSaved: (item: CatalogItemView, created: boolean) => void;
  onClose: () => void;
}) {
  const tab = tabFor(category);
  const [d, setDraft] = useState<Draft>(() => draftFrom(category, item));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  // Any edit clears stale errors: the next save re-validates.
  const setD = (fn: (x: Draft) => Draft) => {
    setDraft(fn);
    setError(null);
    setLocal({});
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  // Editing any personality field sends the whole personality on save (and cancels a pending reset).
  const setKit = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v, kitDirty: true, resetKit: false }));
  const isEdit = !!item;
  const isHand = category === "HandSkin";
  const isChar = category === "Character";
  const isSound = category === "Sound";
  const isPack = category === "CoinPack";
  const carriesPowers = isHand || isChar;
  const diabolical = carriesPowers && d.powers.length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[role=dialog][aria-modal=true]:not([data-editor])") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const autoId = `${tab.prefix}-${slug(d.name || "item")}`;
  const fieldErr = (f: string) => local[f] ?? (error && FIELD_OF[error.code] === f ? error.message : undefined);

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    const n = d.name.trim();
    if (n.length < 2 || n.length > 48) e.name = "Names are 2–48 characters.";
    if (!isEdit && d.id.trim() && !ID_PATTERN.test(d.id.trim())) e.id = "Lower-case letters, numbers and dashes (2–64).";
    if (!isPack && (!/^\d+$/.test(d.price) || Number(d.price) > 10_000_000)) e.price = "Whole coins, 0 to 10,000,000.";
    if (isPack) {
      if (!/^\d+(\.\d{1,2})?$/.test(d.priceMoney) || Number(d.priceMoney) <= 0) e.price = 'Money price like "1500.00".';
      else if (!/^\d+$/.test(d.grants) || Number(d.grants) <= 0) e.price = "Coin packs must grant coins.";
    }
    if (isSound && !d.soundEvent) e.soundEvent = "Pick the game event this sound plays on.";
    if (!/^-?\d+$/.test(d.sortOrder)) e.sortOrder = "Whole number.";
    const keys = d.assets.map((a) => a.key.trim()).filter(Boolean);
    if (new Set(keys).size !== keys.length) e.assets = "Each asset key once.";
    if (isChar && d.kitDirty) {
      const taunts = tauntList(d.kitTaunts);
      if (!d.kitTitle.trim() || !d.kitEntrance.trim() || !d.kitVictory.trim()) e.kit = "Give the character a title, an entrance line and a victory line.";
      else if (taunts.length < 1 || taunts.length > 8) e.kit = "Give the character 1 to 8 taunts (one per line).";
    }
    return e;
  }

  function toInput(): CatalogItemInput {
    const assets: Record<string, string> = {};
    for (const a of d.assets) if (a.key.trim() && a.value.trim()) assets[a.key.trim()] = a.value.trim();
    return {
      id: isEdit ? item!.id : d.id.trim() || null,
      category,
      name: d.name.trim(),
      description: d.description.trim(),
      tier: d.tier,
      priceGameCoins: isPack ? 0 : Number(d.price),
      priceMoney: isPack ? Number(d.priceMoney).toFixed(2) : undefined,
      grantsGameCoins: isPack ? Number(d.grants) : undefined,
      theme: d.theme,
      defaultOwned: d.defaultOwned,
      assetUrl: d.assetUrl.trim() || null,
      assets: isHand || isChar ? assets : undefined,
      power: isHand ? Math.round(d.power * 100) / 100 : undefined,
      guard: isHand ? Math.round(d.guard * 100) / 100 : undefined,
      powers: carriesPowers ? d.powers.map((p) => ({ kind: p.kind, usesPerMatch: p.uses })) : undefined,
      botDifficulty: isChar ? d.bot : undefined,
      soundEvent: isSound ? d.soundEvent : undefined,
      region: d.region.trim() || null,
      enabled: d.enabled,
      sortOrder: Number(d.sortOrder),
      kit:
        isChar && d.kitDirty
          ? {
              title: d.kitTitle.trim(),
              frame: d.kitFrame,
              entrance: d.kitEntrance.trim(),
              taunts: tauntList(d.kitTaunts),
              victory: d.kitVictory.trim(),
              perks: PERKS.map((p) => ({ kind: p.kind, value: d.kitPerks[p.kind] ?? 0 })).filter((p) => p.value > 0),
              theme: d.kitTheme.trim() || null,
            }
          : undefined,
      resetKit: isChar && d.resetKit ? true : undefined,
    };
  }

  async function save() {
    const v = validate();
    setLocal(v);
    setError(null);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      const input = toInput();
      const saved = isEdit ? await admin.updateItem(item!.id, input) : await admin.createItem(input);
      onSaved(saved, !isEdit);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError("ERROR", e instanceof Error ? e.message : "Save failed.", 0));
    } finally {
      setBusy(false);
    }
  }

  const unusedPowers = powers.filter((p) => !d.powers.some((x) => x.kind === p.kind));
  const currentEvent = soundEvents.find((e) => e.event === d.soundEvent);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" data-editor aria-label={isEdit ? `Edit ${item!.name}` : `New ${tab.one}`} onClick={onClose}>
      <form
        className={`panel anim-bounce-in flex max-h-[96dvh] w-full max-w-3xl flex-col overflow-hidden !rounded-b-none sm:!rounded-b-[1.4rem] ${diabolical ? "shadow-[0_0_0_3px_#f05d4e,0_0_40px_rgba(240,93,78,.45)]" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
      >
        {/* header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-4 pb-3 pt-4 sm:px-5">
          <div className="min-w-0">
            <div className="eyebrow">{isEdit ? `Edit ${tab.one}` : `New ${tab.one}`}</div>
            <h2 className="title-3d truncate text-2xl leading-tight sm:text-3xl">{d.name.trim() || (isEdit ? item!.name : `Untitled ${tab.one}`)}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="chip !py-0.5 font-mono !text-[10px]">{isEdit ? item!.id : d.id.trim() || autoId}</span>
              {diabolical && <DiabolicalBadge />}
              {isChar && d.bot && <BotBadge difficulty={d.bot} />}
              {!d.enabled && <span className="chip !bg-coral/20 !py-0.5 !text-coral">Disabled</span>}
            </div>
          </div>
          <button type="button" className="icon-btn !h-9 !w-9 shrink-0" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>

        {/* body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Name" hint="2–48 characters" error={fieldErr("name")} htmlFor="f-name">
              <input id="f-name" className={`field !h-11 ${fieldErr("name") ? "invalid" : ""}`} value={d.name} maxLength={48} onChange={(e) => set("name", e.target.value)} placeholder={isChar ? "e.g. Oga Juju" : "Name players see"} autoFocus={!isEdit} />
            </Field>
            <Field label="Id" hint={isEdit ? "Fixed once created" : "Optional slug"} error={fieldErr("id")} htmlFor="f-id">
              <input
                id="f-id"
                className={`field !h-11 font-mono !text-sm ${fieldErr("id") ? "invalid" : ""} ${isEdit ? "opacity-60" : ""}`}
                value={isEdit ? item!.id : d.id}
                readOnly={isEdit}
                onChange={(e) => set("id", e.target.value.toLowerCase())}
                placeholder={autoId}
                spellCheck={false}
              />
            </Field>

            <div className="md:col-span-2">
              <Field label="Description" hint={`${d.description.length}/280`} htmlFor="f-desc">
                <textarea id="f-desc" className="field !h-auto min-h-20 py-3 leading-snug" maxLength={280} rows={3} value={d.description} onChange={(e) => set("description", e.target.value)} placeholder="One or two lines for the shop card." />
              </Field>
            </div>

            <div className="md:col-span-2">
              <Field label="Tier" error={fieldErr("tier")}>
                <Segmented<ItemTier> label="Tier" value={d.tier} onChange={(v) => set("tier", v)} options={TIERS.map((t) => ({ value: t, label: t }))} color={(t) => TIER_COLOR[t]} />
              </Field>
            </div>

            {isPack ? (
              <>
                <Field label="Money price (NGN)" hint='e.g. "1500.00"' error={fieldErr("price")} htmlFor="f-money">
                  <div className="relative">
                    <span className="digits pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-yellow">₦</span>
                    <input id="f-money" className={`field !h-11 !pl-8 ${fieldErr("price") ? "invalid" : ""}`} inputMode="decimal" value={d.priceMoney} onChange={(e) => set("priceMoney", e.target.value)} placeholder="1500.00" />
                  </div>
                </Field>
                <Field label="Grants coins" htmlFor="f-grants">
                  <div className="relative">
                    <i className="coin pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ ["--s" as string]: "18px" }} />
                    <input id="f-grants" className="field !h-11 !pl-10" inputMode="numeric" value={d.grants} onChange={(e) => set("grants", e.target.value.replace(/\D/g, ""))} />
                  </div>
                </Field>
              </>
            ) : (
              <Field label="Price (Game Coins)" hint={Number(d.price) === 0 ? "Free" : undefined} error={fieldErr("price")} htmlFor="f-price">
                <div className="relative">
                  <i className="coin pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ ["--s" as string]: "18px" }} />
                  <input id="f-price" className={`field !h-11 !pl-10 ${fieldErr("price") ? "invalid" : ""}`} inputMode="numeric" value={d.price} onChange={(e) => set("price", e.target.value.replace(/\D/g, ""))} />
                </div>
              </Field>
            )}
            <Field label="Theme" htmlFor="f-theme">
              <select id="f-theme" className="field !h-11" value={d.theme} onChange={(e) => set("theme", e.target.value)}>
                {[...new Set([...THEMES, d.theme])].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>

            {/* Art */}
            <div className="md:col-span-2">
              <Field label={isSound ? "Sound file" : "Main art"} hint={isSound ? "MP3, OGG, WAV, WebM or M4A" : "PNG, JPEG, WebP or GIF"} error={fieldErr("art")}>
                <ArtField kind={isSound ? "audio" : "image"} value={d.assetUrl} onChange={(v) => set("assetUrl", v)} invalid={!!fieldErr("art")} />
              </Field>
            </div>

            {/* Sound event */}
            {isSound && (
              <div className="md:col-span-2">
                <Field label="Plays on" error={fieldErr("soundEvent")} htmlFor="f-event">
                  <select id="f-event" className={`field !h-11 ${fieldErr("soundEvent") ? "invalid" : ""}`} value={d.soundEvent} onChange={(e) => set("soundEvent", e.target.value)}>
                    <option value="">Pick a game event…</option>
                    {soundEvents.map((e) => (
                      <option key={e.event} value={e.event}>
                        {e.label} ({e.event}){e.uploadedUrl ? " · replaced" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                {currentEvent && (
                  <div className="mt-2 rounded-xl bg-ink-deep/60 p-2.5 text-xs font-bold text-muted">
                    {currentEvent.uploadedUrl && currentEvent.uploadedUrl !== d.assetUrl ? (
                      <>
                        <p className="mb-1.5">Now playing for this event (another upload). Saving this one enabled takes over, and the other is switched off.</p>
                        <audio controls preload="none" src={assetSrc(currentEvent.uploadedUrl)} className="h-9 w-full" />
                      </>
                    ) : currentEvent.uploadedUrl ? (
                      <p>This sound is the one playing for {currentEvent.label}.</p>
                    ) : (
                      <p>{currentEvent.label} uses the built-in synthesized sound until an upload is enabled.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Hand stats */}
            {isHand && (
              <div className="md:col-span-2">
                <Field label="Duel stats" hint="1.00 – 1.60 · coins only, never rank" error={fieldErr("stats")}>
                  <div className="grid gap-3 rounded-2xl bg-ink-deep/50 p-3 sm:grid-cols-2">
                    <StatSlider label="Power" value={d.power} onChange={(v) => set("power", v)} color="#f05d4e" />
                    <StatSlider label="Guard" value={d.guard} onChange={(v) => set("guard", v)} color="#38bdf8" />
                  </div>
                </Field>
              </div>
            )}

            {/* Bot */}
            {isChar && (
              <div className="md:col-span-2">
                <Field label="Computer opponent" error={fieldErr("bot")}>
                  <Segmented<BotDifficulty | "">
                    label="Bot difficulty"
                    value={d.bot}
                    onChange={(v) => set("bot", v)}
                    options={[{ value: "", label: "Not a bot" }, ...DIFFICULTIES.map((x) => ({ value: x, label: x }))]}
                    color={(v) => (v ? DIFFICULTY_COLOR[v] : "#9aa3c7")}
                  />
                </Field>
                <p className={`mt-2 flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-bold ${d.bot ? "bg-yellow/10 text-yellow" : "bg-ink-deep/50 text-muted"}`}>
                  <Icon name="robot" size={16} className="mt-px shrink-0" />
                  {d.bot
                    ? `This character is a bot. It can be dealt as a ${d.bot} computer opponent, keeps its own record on the leaderboard, and renaming it renames the bot everywhere.`
                    : "Players can equip this character, but it won't be dealt as a computer opponent."}
                </p>
              </div>
            )}

            {/* Personality */}
            {isChar && (
              <div className="md:col-span-2">
                <Field
                  label="Personality"
                  hint="Shown at the table for everyone who has this character equipped, and for its computer player. Perks apply at once."
                  error={fieldErr("kit")}
                >
                  <div className={`space-y-3 rounded-2xl p-3 ${d.resetKit ? "bg-yellow/10 shadow-[inset_0_0_0_1.5px_rgba(246,199,68,.5)]" : "bg-ink-deep/50"}`}>
                    {d.resetKit && <p className="text-xs font-black text-yellow">Goes back to the default personality when you save.</p>}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-bold text-muted">
                        Title
                        <input className="field mt-1" value={d.kitTitle} maxLength={40} onChange={(e) => setKit("kitTitle", e.target.value)} placeholder="e.g. The Gist Queen" />
                      </label>
                      <label className="block text-xs font-bold text-muted">
                        Avatar frame
                        <select className="field mt-1" value={d.kitFrame} onChange={(e) => setKit("kitFrame", e.target.value)}>
                          {FRAMES.map((f) => (
                            <option key={f} value={f}>
                              {f[0].toUpperCase() + f.slice(1)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="block text-xs font-bold text-muted">
                      Entrance line
                      <input className="field mt-1" value={d.kitEntrance} maxLength={140} onChange={(e) => setKit("kitEntrance", e.target.value)} placeholder="What they say as they sit down" />
                    </label>
                    <label className="block text-xs font-bold text-muted">
                      Taunts, one per line (up to 8, said when they win a round)
                      <textarea className="field mt-1 min-h-24" value={d.kitTaunts} onChange={(e) => setKit("kitTaunts", e.target.value)} />
                    </label>
                    <label className="block text-xs font-bold text-muted">
                      Victory line
                      <input className="field mt-1" value={d.kitVictory} maxLength={140} onChange={(e) => setKit("kitVictory", e.target.value)} />
                    </label>
                    <div>
                      <p className="text-xs font-bold text-muted">Perks (they never touch Round Points or the number round)</p>
                      <ul className="mt-1 grid gap-2 sm:grid-cols-2">
                        {PERKS.map((p) => (
                          <li key={p.kind} className="flex items-center gap-2 rounded-xl bg-ink-deep/80 p-2">
                            <input
                              type="number"
                              min={0}
                              max={p.max}
                              className="field !h-9 w-20 text-center"
                              value={d.kitPerks[p.kind] ?? 0}
                              onChange={(e) => setKit("kitPerks", { ...d.kitPerks, [p.kind]: Math.max(0, Math.min(p.max, Math.round(Number(e.target.value) || 0))) })}
                              aria-label={p.name}
                            />
                            <span className="min-w-0 text-xs">
                              <b className="block text-cream">{p.name}</b>
                              <span className="text-muted">{p.hint}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <label className="block text-xs font-bold text-muted">
                      Theme music (optional MP3 address, e.g. an upload)
                      <input className="field mt-1" value={d.kitTheme} onChange={(e) => setKit("kitTheme", e.target.value)} placeholder="/uploads/... or /assets/generated/music/..." />
                    </label>
                    {isEdit && item?.kitEdited && !d.resetKit && (
                      <button type="button" className="btn3d dark sm" onClick={() => setD((x) => ({ ...x, resetKit: true, kitDirty: false }))}>
                        <Icon name="refresh" size={14} /> Reset to default personality
                      </button>
                    )}
                  </div>
                </Field>
              </div>
            )}

            {/* Powers */}
            {carriesPowers && (
              <div className="md:col-span-2">
                <Field label="Diabolical powers" hint="Casual rooms only · never ranked" error={fieldErr("powers")}>
                  <div className={`rounded-2xl p-3 ${diabolical ? "bg-coral/10 shadow-[inset_0_0_0_1.5px_rgba(240,93,78,.55)]" : "bg-ink-deep/50"}`}>
                    {d.powers.length === 0 && <p className="mb-2 text-xs font-bold text-muted">No powers: a fair {tab.one}. Add one to make it diabolical.</p>}
                    <ul className="space-y-2">
                      {d.powers.map((p, idx) => {
                        const meta = powers.find((x) => x.kind === p.kind);
                        return (
                          <li key={p.kind} className="rounded-xl bg-ink-deep/80 p-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Icon name="bolt" size={18} className="shrink-0 text-coral" />
                              <select
                                className="field !h-10 min-w-[10rem] flex-1 !rounded-xl !text-sm"
                                aria-label="Power"
                                value={p.kind}
                                onChange={(e) => {
                                  const kind = e.target.value;
                                  const def = powers.find((x) => x.kind === kind)?.usesPerMatch ?? 1;
                                  setD((x) => ({ ...x, powers: x.powers.map((q, i) => (i === idx ? { kind, uses: def } : q)) }));
                                }}
                              >
                                {[meta ?? { kind: p.kind, name: p.kind }, ...unusedPowers].map((o) => (
                                  <option key={o.kind} value={o.kind}>
                                    {o.name}
                                  </option>
                                ))}
                              </select>
                              <Stepper value={p.uses} min={1} max={9} onChange={(uses) => setD((x) => ({ ...x, powers: x.powers.map((q, i) => (i === idx ? { ...q, uses } : q)) }))} />
                              <button type="button" className="icon-btn !h-9 !w-9 shrink-0" aria-label={`Remove ${meta?.name ?? p.kind}`} onClick={() => setD((x) => ({ ...x, powers: x.powers.filter((_, i) => i !== idx) }))}>
                                <Icon name="x" size={14} />
                              </button>
                            </div>
                            {meta && <p className="mt-1.5 pl-7 text-xs font-semibold text-cream/80">{meta.description}</p>}
                          </li>
                        );
                      })}
                    </ul>
                    {unusedPowers.length > 0 && (
                      <button type="button" className="btn3d coral sm mt-2" onClick={() => setD((x) => ({ ...x, powers: [...x.powers, { kind: unusedPowers[0].kind, uses: unusedPowers[0].usesPerMatch }] }))}>
                        <Icon name="plus" size={14} /> Add power
                      </button>
                    )}
                  </div>
                </Field>
              </div>
            )}

            {/* Extra assets */}
            {(isHand || isChar) && (
              <div className="md:col-span-2">
                <AssetsMap rows={d.assets} onChange={(rows) => set("assets", rows)} suggestions={tab.assetKeys ?? []} error={fieldErr("assets")} />
              </div>
            )}

            <Field label="Region" hint="e.g. Kano · North-West" htmlFor="f-region">
              <input id="f-region" className="field !h-11" value={d.region} maxLength={80} onChange={(e) => set("region", e.target.value)} />
            </Field>
            <Field label="Sort order" hint="Lower shows first" error={fieldErr("sortOrder")} htmlFor="f-sort">
              <input id="f-sort" className={`field !h-11 ${fieldErr("sortOrder") ? "invalid" : ""}`} inputMode="numeric" value={d.sortOrder} onChange={(e) => set("sortOrder", e.target.value.replace(/[^\d-]/g, ""))} />
            </Field>

            <div className="flex items-center justify-between gap-3 rounded-2xl bg-ink-deep/50 px-3 py-2.5">
              <span>
                <span className="block text-sm font-black">Enabled</span>
                <span className="block text-[11px] font-bold text-muted">Off hides it from the shop and the game.</span>
              </span>
              <Toggle on={d.enabled} onChange={(v) => set("enabled", v)} label="Enabled" disabled={d.defaultOwned && d.enabled} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-ink-deep/50 px-3 py-2.5">
              <span>
                <span className="block text-sm font-black">Starter item</span>
                <span className="block text-[11px] font-bold text-muted">Everyone owns it; can&apos;t be disabled.</span>
              </span>
              <Toggle on={d.defaultOwned} onChange={(v) => set("defaultOwned", v)} label="Starter item" />
            </div>
          </div>
        </div>

        {/* footer */}
        <div className="border-t border-white/10 bg-ink-deep/60 px-4 py-3 sm:px-5">
          {error && (
            <p className="anim-shake mb-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
              <code className="mr-1.5 rounded bg-coral/20 px-1.5 py-0.5 text-[11px] font-black">{error.code}</code>
              {error.message}
            </p>
          )}
          {Object.keys(local).length > 0 && !error && <p className="mb-2 text-sm font-bold text-coral">Fix the highlighted fields first.</p>}
          <div className="flex gap-3">
            <button type="button" className="btn3d dark flex-1 sm:flex-none sm:px-8" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={`btn3d flex-1 ${diabolical ? "coral" : ""}`} disabled={busy}>
              <Icon name="check" size={18} /> {busy ? (
                "Saving…"
              ) : (
                <>
                  <span className="sm:hidden">{isEdit ? "Save" : "Create"}</span>
                  <span className="hidden sm:inline">{isEdit ? "Save changes" : `Create ${tab.one}`}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="min-w-0">
      <Label hint={hint} htmlFor={htmlFor}>
        {label}
      </Label>
      {children}
      {error && (
        <p className="mt-1 text-xs font-bold text-coral" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function StatSlider({ label, value, onChange, color }: { label: string; value: number; onChange: (v: number) => void; color: string }) {
  const pct = ((value - 1) / 0.6) * 100;
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between">
        <span className="text-sm font-black">{label}</span>
        <span className="title-3d digits text-xl" style={{ color }}>
          {value.toFixed(2)}×
        </span>
      </span>
      <input
        type="range"
        min={1}
        max={1.6}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
        style={{ accentColor: color }}
        aria-label={label}
        aria-valuetext={`${value.toFixed(2)} times`}
      />
      <span className="xpbar mt-1 block !h-1.5">
        <span style={{ width: `${pct}%`, background: color, boxShadow: `0 0 8px ${color}` }} />
      </span>
    </label>
  );
}

function Stepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-xl bg-ink-deep p-1 shadow-[inset_0_2px_4px_rgba(0,0,0,.6)]" aria-label="Uses per match">
      <button type="button" className="h-8 w-8 rounded-lg bg-ink-soft font-black disabled:opacity-30" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="Fewer uses">
        −
      </button>
      <span className="digits w-12 text-center text-sm" aria-live="polite">
        {value}× <span className="sr-only">per match</span>
      </span>
      <button type="button" className="h-8 w-8 rounded-lg bg-ink-soft font-black disabled:opacity-30" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label="More uses">
        +
      </button>
    </div>
  );
}

function AssetsMap({ rows, onChange, suggestions, error }: { rows: { key: string; value: string }[]; onChange: (r: { key: string; value: string }[]) => void; suggestions: { key: string; hint: string }[]; error?: string }) {
  const [picking, setPicking] = useState<number | null>(null);
  const missing = useMemo(() => suggestions.filter((s) => !rows.some((r) => r.key === s.key)), [rows, suggestions]);
  const update = (i: number, patch: Partial<{ key: string; value: string }>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <Label hint="Extra art the game looks up by key">Extra assets</Label>
      <div className="rounded-2xl bg-ink-deep/50 p-3">
        {rows.length === 0 && <p className="mb-2 text-xs font-bold text-muted">None yet.</p>}
        <ul className="space-y-2">
          {rows.map((r, i) => {
            const hint = suggestions.find((s) => s.key === r.key)?.hint;
            return (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-deep/80 p-2 sm:flex-nowrap">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-ink-deep">
                  {r.value && /\.(png|jpe?g|webp|gif)$/i.test(r.value.replace("{n}", "5")) ? <img src={assetSrc(r.value)} alt="" className="h-full w-full object-contain" /> : <span className="flex h-full w-full items-center justify-center text-muted"><Icon name="sparkle" size={18} /></span>}
                </div>
                <input className="field !h-10 !w-32 shrink-0 !rounded-xl font-mono !text-xs" value={r.key} onChange={(e) => update(i, { key: e.target.value.replace(/\s/g, "") })} placeholder="key" aria-label="Asset key" title={hint} />
                <input className="field !h-10 min-w-0 flex-1 basis-40 !rounded-xl font-mono !text-xs" value={r.value} onChange={(e) => update(i, { value: e.target.value.trim() })} placeholder="/uploads/… or /assets/…" aria-label={`${r.key || "Asset"} URL`} />
                <button type="button" className="icon-btn !h-9 !w-9 shrink-0" onClick={() => setPicking(i)} aria-label="Pick from uploads" title="Pick from uploads">
                  <Icon name="grid" size={15} />
                </button>
                <button type="button" className="icon-btn !h-9 !w-9 shrink-0" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove ${r.key}`}>
                  <Icon name="x" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {missing.map((s) => (
            <button type="button" key={s.key} className="chip hover:bg-white/15" onClick={() => onChange([...rows, { key: s.key, value: "" }])} title={s.hint}>
              <Icon name="plus" size={11} /> {s.key}
            </button>
          ))}
          <button type="button" className="chip hover:bg-white/15" onClick={() => onChange([...rows, { key: "", value: "" }])}>
            <Glyph name="edit" size={11} /> custom key
          </button>
        </div>
        {suggestions.some((s) => s.key === "fingers") && <p className="mt-2 text-[11px] font-bold text-muted">Tip: fingers uses one path with {"{n}"} for the 0–5 poses, e.g. /assets/armory/classic/fingers-{"{n}"}.webp</p>}
        {error && <p className="mt-1 text-xs font-bold text-coral">{error}</p>}
      </div>
      <AssetPicker
        open={picking !== null}
        onClose={() => setPicking(null)}
        kind="image"
        onPick={(url) => {
          if (picking !== null) update(picking, { value: url });
          setPicking(null);
        }}
      />
    </div>
  );
}
