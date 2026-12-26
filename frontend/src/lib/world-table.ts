/** What our server answers while the other players' games are still opening, or while it or the world's can't be reached. */
const NOT_YET = new Set(["LAGOS_PLAYER_NOT_READY", "LAGOS_MATCH_NOT_PLAYING", "VATAR_UNAVAILABLE", "NETWORK"]);
const GIVE_UP_MS = 90_000;

interface Table {
  /** Asks our server to play the world's match; the id of our match. */
  play(id: string): Promise<{ matchId: string }>;
  starting(on: boolean): void;
  seated(matchId: string): void;
  failed(why: string): void;
}

/**
 * Our table for a match that a Vatar world says is playing (components/LagosStakes.tsx). The world tells about the same match again and
 * again, so this goes by its id: it is asked for once, then every two seconds until everybody's game is there.
 */
export function worldTable(on: Table, everyMs = 2_000) {
  let current: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function ask(id: string, until: number) {
    try {
      const { matchId } = await on.play(id);
      if (current === id) on.seated(matchId);
    } catch (e) {
      if (current !== id) return;
      if (NOT_YET.has((e as { code?: string } | null)?.code ?? "") && Date.now() < until) {
        timer = setTimeout(() => void ask(id, until), everyMs);
        return;
      }
      on.starting(false);
      on.failed(e instanceof Error ? e.message : "Couldn't start the match.");
    }
  }

  return {
    tell(match: { id: string; status: string } | null) {
      if (match?.status !== "playing" || match.id === current) return;
      clearTimeout(timer);
      current = match.id;
      on.starting(true);
      void ask(match.id, Date.now() + GIVE_UP_MS);
    },
    stop() {
      current = null;
      clearTimeout(timer);
    },
  };
}
