"use client";

import { API_URL, ApiError, authFetch, errorFrom, parseJson } from "./http";
import type { ActionOutcome, MatchEnvelope } from "./types";
import type {
  AdminStoryLevelView,
  AdminStoryPlayerView,
  ClanBoardPeriod,
  ClanBoardView,
  StoryLevelOverrideInput,
  StoryScriptView,
  StoryView,
} from "./story";

/** REST calls for Story Mode (docs/story-api.md). Auth and token refresh are handled by http.ts. */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) };
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = parseJson(await res.text());
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

const post = (body?: unknown): RequestInit => ({ method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

/** Match actions answer 409 with an ActionOutcome body when refused; surface it as an outcome, not a throw. */
async function action(path: string, body: unknown): Promise<ActionOutcome> {
  try {
    const res = await authFetch(`${API_URL}/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const parsed = parseJson(await res.text()) as (Partial<ActionOutcome> & { detail?: string; title?: string }) | null;
    if (parsed && typeof parsed.ok === "boolean") return parsed as ActionOutcome;
    return { ok: res.ok, code: res.ok ? null : (parsed?.code ?? `HTTP_${res.status}`), message: parsed?.message ?? parsed?.detail ?? null };
  } catch {
    return { ok: false, code: "NETWORK", message: "Connection hiccup. Try again." };
  }
}

export const storyApi = {
  story: () => call<StoryView>("/story"),
  script: () => call<StoryScriptView>("/story/script"),
  prologueSeen: () => call<void>("/story/prologue-seen", post()),
  /** Scenes watched (lvl:<id>, ch:<id>, res:<id>:win|loss): played only once per account. */
  scenesSeen: (keys: string[]) => call<void>("/story/scenes-seen", post({ keys })),
  /** CLAN_UNKNOWN, CLAN_LOCKED (after level 3 is cleared). */
  chooseClan: (clanId: string) => call<StoryView>("/story/clan", post({ clanId })),
  /** CLAN_REQUIRED, LEVEL_LOCKED, LEVEL_UNKNOWN, ALREADY_IN_MATCH. */
  startLevel: (levelId: string) => call<MatchEnvelope>(`/story/levels/${encodeURIComponent(levelId)}/start`, post()),
  /** Story Whisper levels spend one whisper; normal non-ranked matches turn the Full whisper on or off. */
  whisper: (matchId: string, on?: boolean) => action(`/matches/${encodeURIComponent(matchId)}/whisper`, on === undefined ? {} : { on }),
  clanBoard: (period: ClanBoardPeriod = "weekly") => call<ClanBoardView>(`/story/clans/board?period=${encodeURIComponent(period)}`),
};

export const storyAdminApi = {
  levels: () => call<AdminStoryLevelView[]>("/admin/story/levels"),
  updateLevel: (levelId: string, input: StoryLevelOverrideInput) => call<AdminStoryLevelView>(`/admin/story/levels/${encodeURIComponent(levelId)}`, { method: "PUT", body: JSON.stringify(input) }),
  player: (playerId: string) => call<AdminStoryPlayerView>(`/admin/story/players/${encodeURIComponent(playerId)}`),
  resetPlayer: (playerId: string, reason: string) => call<void>(`/admin/story/players/${encodeURIComponent(playerId)}/reset`, post({ reason })),
};

/* ---------------------------------------------------------------- cache (one load per page; refreshed after anything that changes progress) */

let storyPromise: Promise<StoryView> | null = null;
let scriptPromise: Promise<StoryScriptView> | null = null;

export function loadStory(fresh = false): Promise<StoryView> {
  if (fresh) storyPromise = null;
  storyPromise ??= storyApi.story().catch((e) => {
    storyPromise = null;
    throw e;
  });
  return storyPromise;
}

/** The script is per player (placeholders resolved), so it is reloaded after the clan changes. */
export function loadScript(fresh = false): Promise<StoryScriptView> {
  if (fresh) scriptPromise = null;
  scriptPromise ??= storyApi.script().catch((e) => {
    scriptPromise = null;
    throw e;
  });
  return scriptPromise;
}

/** Store a StoryView the server just returned (clan choice) so the next loadStory() uses it. */
export function primeStory(view: StoryView) {
  storyPromise = Promise.resolve(view);
}
