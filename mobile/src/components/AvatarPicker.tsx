import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { sfx } from "@/lib/sound";
import { api, featuredCharacters } from "@/shared/api";
import { avatarSrc, img, mediaUrl, starterAvatars } from "@/shared/assets";
import type { AvatarOptions, FeaturedCharacter, PlayerView } from "@/shared/types";
import { Body, Btn, ErrorLine, Heading, Img } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

/**
 * Profile pictures (the web's components/AvatarPicker.tsx): a few free starter faces for everyone; a character's picture only for players
 * who own that character (the server checks). A picture never changes powers.
 */

const grey = { tintColor: undefined, opacity: 0.45 } as const;

function LockBadge({ size = 22 }: { size?: number }) {
  return (
    <View style={[s.lock, { width: size, height: size, borderRadius: size / 2 }]}>
      <Icon name="lock" size={Math.round(size * 0.55)} color={C.yellow} />
    </View>
  );
}

/** The starter faces as a 4-column grid with names; the chosen one ringed in gold with a tick. */
export function StarterPicker({ value, onChange, size = 62 }: { value: string; onChange: (id: string) => void; size?: number }) {
  return (
    <View style={s.grid} accessibilityRole="radiogroup">
      {starterAvatars.map((a) => {
        const on = value === a.id;
        return (
          <Pressable
            key={a.id}
            onPress={() => {
              sfx("select");
              onChange(a.id);
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={a.name}
            style={s.cell}
          >
            <View style={[s.ring, { width: size + 8, height: size + 8, borderRadius: (size + 8) / 2 }, on && s.ringOn]}>
              <Img source={img(a.src)} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />
              {on && (
                <View style={s.tick}>
                  <Icon name="check" size={13} color={C.ink} />
                </View>
              )}
            </View>
            <Text style={[s.name, on && { color: C.yellow }]}>{a.name}</Text>
          </Pressable>
        );
      })}
    </View>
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
    <View style={s.teaser}>
      <Heading style={{ fontSize: 17 }}>Characters with powers</Heading>
      <Body muted style={{ fontSize: 11 }}>
        Their faces come with the character. Unlock them in the Shop, then use them as your picture too.
      </Body>
      <View style={[s.grid, { marginTop: 6 }]}>
        {list.map((c) => (
          <View key={c.characterId} style={s.cell}>
            <View>
              <Img source={img(mediaUrl(c.src))} style={[{ width: 56, height: 56, borderRadius: 28 }, grey]} contentFit="cover" />
              <LockBadge />
            </View>
            <Text style={s.name} numberOfLines={1}>
              {c.name}
            </Text>
            <Text style={s.price}>{c.priceGameCoins.toLocaleString()} coins</Text>
          </View>
        ))}
      </View>
    </View>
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
  const pickedChar = owned.find((c) => `char:${c.characterId}` === pick);
  const preview = pickedChar ? img(mediaUrl(pickedChar.src)) : img(avatarSrc(pick ?? options?.current));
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
    <Sheet open={open} onClose={onClose} title="Your picture">
      {!options ? (
        <Body muted style={{ textAlign: "center", paddingVertical: 20 }}>
          {error ?? "Loading…"}
        </Body>
      ) : (
        <View style={{ gap: 14 }}>
          <View style={{ alignItems: "center" }}>
            <Img source={preview} style={s.preview} contentFit="cover" />
          </View>

          <View style={{ gap: 6 }}>
            <Heading style={{ fontSize: 16 }}>Starter faces</Heading>
            <Body muted style={{ fontSize: 11 }}>
              Free for everyone
            </Body>
            <StarterPicker value={pick ?? ""} onChange={setPick} size={50} />
          </View>

          <View style={{ gap: 6 }}>
            <Heading style={{ fontSize: 16 }}>Your characters</Heading>
            <Body muted style={{ fontSize: 11 }}>
              Characters you own: their picture is yours to use
            </Body>
            {owned.length === 0 ? (
              <Body muted style={s.empty}>
                You don&apos;t have a character yet. Unlock one in the Shop to use their picture.
              </Body>
            ) : (
              <View style={[s.grid, { justifyContent: "flex-start", gap: 14 }]}>
                {owned.map((c) => {
                  const id = `char:${c.characterId}`;
                  const on = pick === id;
                  return (
                    <Pressable
                      key={c.characterId}
                      onPress={() => {
                        sfx("select");
                        setPick(id);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={c.name}
                      style={{ alignItems: "center", width: 76 }}
                    >
                      <View style={[s.ring, { width: 70, height: 70, borderRadius: 35, borderColor: on ? C.yellow : C.greenGlow }]}>
                        <Img source={img(mediaUrl(c.src))} style={{ width: 62, height: 62, borderRadius: 31 }} contentFit="cover" />
                        <Text style={s.charTag}>CHARACTER</Text>
                      </View>
                      <Text style={s.name} numberOfLines={1}>
                        {c.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {locked.length > 0 && (
            <View style={{ gap: 6 }}>
              <Heading style={{ fontSize: 16 }}>More characters</Heading>
              <Body muted style={{ fontSize: 11 }}>
                Unlock in the Shop to use their picture
              </Body>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {locked.map((c) => (
                  <View key={c.characterId} accessibilityLabel={`${c.name}, locked`}>
                    <Img source={img(mediaUrl(c.src))} style={[{ width: 46, height: 46, borderRadius: 23 }, grey]} contentFit="cover" />
                    <LockBadge size={18} />
                  </View>
                ))}
              </View>
              <Text
                style={s.link}
                onPress={() => {
                  onClose();
                  router.push("/shop?tab=Character");
                }}
              >
                Go to the Shop ›
              </Text>
            </View>
          )}

          {error && <ErrorLine message={error} />}
          <Btn label={busy ? "Saving…" : "Save picture"} tone="yellow" size="xl" busy={busy} disabled={!changed} onPress={() => void save()} />
          <Body muted style={{ fontSize: 11, textAlign: "center" }}>
            Your picture never changes your powers.
          </Body>
        </View>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 },
  cell: { width: "24%", alignItems: "center", gap: 4 },
  ring: { alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(255,255,255,0.15)" },
  ringOn: { borderWidth: 3, borderColor: C.yellow, shadowColor: C.yellow, shadowOpacity: 0.7, shadowRadius: 10, elevation: 6 },
  tick: { position: "absolute", top: -4, right: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: C.greenGlow, alignItems: "center", justifyContent: "center" },
  name: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream },
  price: { fontFamily: F.bodyBlack, fontSize: 10, color: C.yellow },
  lock: { position: "absolute", right: -2, bottom: -2, backgroundColor: C.inkDeep, borderWidth: 2, borderColor: C.yellow, alignItems: "center", justifyContent: "center" },
  teaser: { borderRadius: 18, padding: 12, gap: 2, backgroundColor: "rgba(10,14,34,0.6)", borderWidth: 1.5, borderColor: "rgba(130,110,220,0.35)" },
  preview: { width: 96, height: 96, borderRadius: 48, borderWidth: 4, borderColor: C.yellow },
  charTag: { position: "absolute", bottom: -6, overflow: "hidden", borderRadius: 999, backgroundColor: C.greenGlow, paddingHorizontal: 5, fontFamily: F.bodyBlack, fontSize: 8, color: C.ink },
  empty: { fontSize: 12, borderRadius: 12, padding: 10, backgroundColor: "rgba(10,14,34,0.6)" },
  link: { fontFamily: F.bodyBlack, fontSize: 13, color: C.greenGlow },
});
