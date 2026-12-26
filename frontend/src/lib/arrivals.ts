import type { FriendEventPayload } from "@/lib/game-api";

/** What the server sends every few seconds to everybody who watches: who came online, by name, and how many more there were. */
export interface ArrivalsPayload {
  players: FriendEventPayload[];
  more: number;
}

/** Who of them gets into the popup: not the player themself (they have just come online too), and nobody whose own popup (a friend's) is still up. */
export const toAnnounce = (batch: ArrivalsPayload, me: string | undefined, hasOwnPopup: (playerId: string) => boolean) =>
  batch.players.filter((p) => p.playerId !== me && !hasOwnPopup(p.playerId));
