"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { api, featuredCharacters } from "@/lib/api";
import { avatarSrc, mediaUrl, starterAvatars } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import type { AvatarOptions, FeaturedCharacter, PlayerView } from "@/lib/types";

/**
 * Profile pictures: a few free starter faces for everyone; a character's picture only for players who own that character (the server
 * checks, Content/AvatarService). A picture never changes powers. Shared by the sign-up form and the profile.
 */

function LockBadge({ size = 22 }: { size?: number }) {
  return (
    <span className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full bg-ink-deep text-yellow shadow-[0_0_0_2px_var(--color-yellow)]" style={{ width: size, height: size }} aria-hidden>
      <Icon name="lock" size={Math.round(size * 0.55)} />
    </span>
  );
}

/** The starter faces as a 4-column grid with names; the chosen one ringed in gold with a tick. */
export function StarterPicker({ value, onChange, size = 64 }: { value: string; onChange: (id: string) => void; size?: number }) {
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-3" role="radiogroup" aria-label="Starter face">
      {starterAvatars.map((a) => {
        const on = value === a.id;
        return (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={a.name}
            data-sfx="select"
            onClick={() => onChange(a.id)}
            className="flex flex-col items-center gap-1"
          >
            <span className={`relative rounded-full transition ${on ? "scale-105 shadow-[0_0_0_3px_var(--color-yellow),0_0_18px_rgba(246,199,68,.55)]" : "opacity-80 shadow-[0_0_0_2px_rgba(255,255,255,.15)] hover:opacity-100"}`}>
              <img src={a.src} alt="" width={size} height={size} className="rounded-full" style={{ width: size, height: size }} />
              {on && (
                <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-green-glow text-ink shadow">
                  <Icon name="check" size={14} />
                </span>
              )}
            </span>
            <span className={`text-xs font-black ${on ? "text-yellow" : "text-cream/90"}`}>{a.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Sign-up teaser: characters with powers, locked, from the live catalog. Hidden if the list can't load. */
export function CharacterTeaser() {
  const [list, setList] = useState<FeaturedCharacter[] | null>(null);
  useEffect(() => {
    let live = true;
    featuredCharacters()
      .then((l) => live && setList(l))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, []);
  if (!list?.length) return null;
  return (
    <div className="rounded-2xl bg-ink-deep/60 p-3 shadow-[inset_0_0_0_1.5px_rgba(130,110,220,.35)]">
      <p className="heading text-base">Characters with powers</p>
      <p className="text-[11px] text-muted">Their faces come with the character. Unlock them in the Shop, then use them as your picture too.</p>
      <ul className="mt-2 grid grid-cols-4 gap-2">
        {list.map((c) => (
          <li key={c.characterId} className="flex flex-col items-center text-center">
            <span className="relative">
              <img src={mediaUrl(c.src)} alt="" className="h-14 w-14 rounded-full object-cover opacity-60 grayscale" />
              <LockBadge />
            </span>
            <span className="mt-1 line-clamp-1 text-[11px] font-black">{c.name}</span>
            <span className="text-[10px] font-bold text-yellow">{c.priceGameCoins.toLocaleString("en-NG")} coins</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The profile's picture chooser: starter faces, characters the player owns, and the rest locked with a way to the Shop. */
export function PictureChooser({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (p: PlayerView) => void }) {
  const [options, setOptions] = useState<AvatarOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .avatarOptions()
      .then((o) => {
        if (!live) return;
        setOptions(o);
        setPick(o.currentCharacterId ? `char:${o.currentCharacterId}` : o.current);
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [open]);

  const owned = options?.characters.filter((c) => c.owned) ?? [];
  const locked = options?.characters.filter((c) => !c.owned) ?? [];
  const previewSrc = pick?.startsWith("char:") ? mediaUrl(owned.find((c) => `char:${c.characterId}` === pick)?.src ?? "") : avatarSrc(pick ?? options?.current);
  const changed = !!options && pick !== (options.currentCharacterId ? `char:${options.currentCharacterId}` : options.current);

  async function save() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.updateProfile({ avatarId: pick });
      sfx("lock");
      onSaved(p);
      onClose();
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Couldn't save your picture.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d text-3xl">Your picture</h2>}>
      {!options ? (
        <p className="py-6 text-center text-sm text-muted">{error ?? "Loading…"}</p>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-center">
            <img src={previewSrc} alt="" className="h-24 w-24 rounded-full object-cover shadow-[0_0_0_4px_var(--color-yellow),0_0_24px_rgba(246,199,68,.45)]" />
          </div>

          <section>
            <h3 className="heading text-base">Starter faces</h3>
            <p className="mb-2 text-[11px] text-muted">Free for everyone</p>
            <StarterPicker value={pick ?? ""} onChange={setPick} size={52} />
          </section>

          <section>
            <h3 className="heading text-base">Your characters</h3>
            <p className="mb-2 text-[11px] text-muted">Characters you own: their picture is yours to use</p>
            {owned.length === 0 ? (
              <p className="rounded-xl bg-ink-deep/60 p-3 text-xs text-muted">You don&apos;t have a character yet. Unlock one in the Shop to use their picture.</p>
            ) : (
              <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Your characters">
                {owned.map((c) => {
                  const id = `char:${c.characterId}`;
                  const on = pick === id;
                  return (
                    <button key={c.characterId} type="button" role="radio" aria-checked={on} data-sfx="select" onClick={() => setPick(id)} className="flex w-20 flex-col items-center gap-1">
                      <span className={`relative rounded-full ${on ? "shadow-[0_0_0_3px_var(--color-yellow),0_0_18px_rgba(246,199,68,.55)]" : "shadow-[0_0_0_2px_var(--color-green-glow)]"}`}>
                        <img src={mediaUrl(c.src)} alt="" className="h-16 w-16 rounded-full object-cover" />
                        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-green-glow px-1.5 text-[10px] font-black uppercase tracking-wider text-ink">Character</span>
                      </span>
                      <span className="line-clamp-1 text-[11px] font-black">{c.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {locked.length > 0 && (
            <section>
              <h3 className="heading text-base">More characters</h3>
              <p className="mb-2 text-[11px] text-muted">Unlock in the Shop to use their picture</p>
              <ul className="flex flex-wrap gap-2">
                {locked.map((c) => (
                  <li key={c.characterId} title={`${c.name}: ${c.unlock ? "earned, not sold" : `${c.priceGameCoins.toLocaleString("en-NG")} coins`}`} className="relative">
                    <img src={mediaUrl(c.src)} alt={c.name} className="h-12 w-12 rounded-full object-cover opacity-55 grayscale" />
                    <LockBadge size={18} />
                  </li>
                ))}
              </ul>
              <Link href="/shop?tab=Character" className="mt-2 inline-block text-xs font-black text-green-glow" onClick={onClose}>
                Go to the Shop ›
              </Link>
            </section>
          )}

          {error && <p className="text-center text-sm font-bold text-coral">{error}</p>}
          <button className="btn3d yellow xl w-full" disabled={!changed || busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save picture"}
          </button>
          <p className="text-center text-[11px] text-muted">Your picture never changes your powers.</p>
        </div>
      )}
    </Modal>
  );
}
