// Seeds a believable world through the real API: a cast of players with levels, coins and leaderboard history (they really play
// computer matches), a hero ("Tobi") two levels into Story Mode with heritage hands gifted by the admin, and a fresh player for the
// prologue / clan choice. Idempotent enough to re-run (accounts are signed in when they exist).
//
//   node tools/seed.mjs            # everything
//   node tools/seed.mjs --cast     # only the cast's matches
//   node tools/seed.mjs --hero     # only the hero
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as A from "./api.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const CAST_FILE = path.join(here, "..", ".work", "cast.json");
const only = process.argv.slice(2);
const want = (k) => !only.length || only.includes(`--${k}`);

export const HERO = { email: "tobi@afterround1.local", username: "tobi_lagos", displayName: "Tobi", avatarId: "avatar-3" };
export const ROOKIE = { email: "kemi@afterround1.local", username: "kemi_vibes", displayName: "Kemi", avatarId: "avatar-12" };
export const CAST = [
  { email: "amaka@afterround1.local", username: "amaka_ng", displayName: "Amaka", avatarId: "avatar-4", matches: 4 },
  { email: "chidi@afterround1.local", username: "chidi_odogwu", displayName: "Chidi", avatarId: "avatar-2", matches: 3 },
  { email: "zainab@afterround1.local", username: "zainab_k", displayName: "Zainab", avatarId: "avatar-10", matches: 3 },
  { email: "kunle@afterround1.local", username: "kunle_baba", displayName: "Kunle", avatarId: "avatar-8", matches: 2 },
  { email: "efe@afterround1.local", username: "efe_warri", displayName: "Efe", avatarId: "avatar-7", matches: 2 },
  { email: "musa@afterround1.local", username: "musa_kano", displayName: "Musa", avatarId: "avatar-9", matches: 2 },
  { email: "ngozi@afterround1.local", username: "ngozi_queen", displayName: "Ngozi", avatarId: "avatar-3", matches: 1 },
  { email: "emeka@afterround1.local", username: "emeka_enugu", displayName: "Emeka", avatarId: "avatar-11", matches: 1 },
  { email: "seyi@afterround1.local", username: "seyi_ibadan", displayName: "Seyi", avatarId: "avatar-1", matches: 1 },
];
const HERO_HANDS = ["hand-benin-bronze", "hand-adire-indigo", "hand-ankara-palm", "hand-durbar-royal", "hand-tiv-anger"];
const HERO_DUEL_HAND = "hand-benin-bronze"; // a slow (Calm) needle: the green zone is ±16 ms wide instead of ±4 ms
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function playComputer(p, n, difficulty) {
  for (let i = 0; i < n; i++) {
    const env = await A.computerMatch(p.auth.accessToken, difficulty, 3);
    const fin = await A.autoplay(p.auth.accessToken, env.match.matchId);
    const meRow = fin.match.players.find((x) => !x.isBot);
    log(`${p.displayName}: match ${i + 1}/${n} vs ${fin.match.players.find((x) => x.isBot)?.displayName} ${meRow?.score}-${fin.match.players.find((x) => x.isBot)?.score}`);
  }
}

/** Plays a story level until it is won (losing just means another try, as in the game). */
async function clearLevel(token, levelId, name) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const env = await A.startLevel(token, levelId);
    const fin = await A.autoplay(token, env.match.matchId);
    const s = await A.story(token);
    const lvl = s.levels.find((l) => l.id === levelId);
    log(`${name}: ${levelId} attempt ${attempt}: ${lvl.status} (${lvl.stars ?? 0}★)`);
    if (lvl.status === "cleared" || lvl.status === "completed" || (lvl.stars ?? 0) > 0) return true;
  }
  return false;
}

const adminAuth = await A.admin();
const AT = adminAuth.accessToken;
fs.mkdirSync(path.dirname(CAST_FILE), { recursive: true });

const hero = { ...HERO, auth: await A.account(HERO) };
const rookie = { ...ROOKIE, auth: await A.account(ROOKIE) };
const cast = [];
for (const c of CAST) cast.push({ ...c, auth: await A.account(c) });
fs.writeFileSync(CAST_FILE, JSON.stringify({ hero: { ...HERO, id: hero.auth.player.id }, rookie: { ...ROOKIE, id: rookie.auth.player.id }, cast: cast.map(({ auth, ...c }) => ({ ...c, id: auth.player.id })) }, null, 2));
log(`accounts ready: hero ${hero.auth.player.id}, ${cast.length} cast, rookie`);

const jobs = [];
if (want("cast")) {
  // Coins that look lived-in (gifts from the admin, as a launch promo would be), then real matches for points and levels.
  for (const [i, c] of cast.entries()) {
    jobs.push(
      (async () => {
        await A.giftCoins(AT, c.auth.player.id, 400 + ((i * 737) % 2600), "Launch crew bonus").catch((e) => log(c.displayName, e.message));
        await A.ackNotices(c.auth.accessToken).catch(() => undefined);
        await A.claimDaily(c.auth.accessToken).catch(() => undefined);
        await playComputer(c, c.matches, i % 3 === 0 ? "Sharp" : "Chill");
        if (i < 4) {
          await A.prologueSeen(c.auth.accessToken).catch(() => undefined);
          await A.chooseClan(c.auth.accessToken, ["clan-bronze", "clan-indigo", "clan-kola", "clan-creek"][i]).catch(() => undefined);
          await clearLevel(c.auth.accessToken, "L01", c.displayName);
        }
      })().catch((e) => log(`${c.displayName} failed: ${e.message}`)),
    );
  }
}
if (want("hero")) {
  jobs.push(
    (async () => {
      const T = hero.auth.accessToken;
      await A.giftCoins(AT, hero.auth.player.id, 4200, "Welcome to the launch crew").catch((e) => log("hero coins", e.message));
      for (const h of HERO_HANDS) await A.giftItem(AT, hero.auth.player.id, h, "Launch crew hand").catch((e) => log("gift", h, e.message));
      await A.ackNotices(T).catch(() => undefined);
      await A.equip(T, HERO_DUEL_HAND);
      const s = await A.story(T);
      if (!s.prologueSeen) await A.prologueSeen(T);
      if (!s.clan) await A.chooseClan(T, "clan-palmwine");
      await playComputer(hero, 2, "Sharp");
      for (const id of ["L01", "L02"]) {
        const lvl = (await A.story(T)).levels.find((l) => l.id === id);
        if (lvl.status === "open" || !(lvl.stars > 0)) await clearLevel(T, id, "Tobi");
      }
      log("hero story:", (await A.story(T)).levels.slice(0, 4).map((l) => `${l.id}:${l.status}:${l.stars ?? 0}`).join(" "));
    })().catch((e) => log(`hero failed: ${e.message}`)),
  );
}
await Promise.all(jobs);
log("seed done");
