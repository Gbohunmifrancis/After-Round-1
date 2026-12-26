import type { MatchView } from "@/lib/types";

/**
 * What leaving a match means, in the words of the sheet that asks. The server decides it (backend Game/MatchOrchestrator.cs): a 1 v 1 that
 * nobody has won a round of yet is called off, and a match through a Vatar world then ends as a draw, which gives the stakes back.
 */
export function leaveMessage(match: Pick<MatchView, "history" | "format" | "lagosStake">): string {
  const staked = (match.lagosStake?.stake ?? 0) > 0;
  if (!match.format && match.history.length === 0) {
    return `No round is decided yet, so the match is called off: nobody wins or loses anything.${staked ? " Every stake goes back." : ""}`;
  }
  return `You'll forfeit it: it counts as a loss${staked ? ", and your stake goes to the winner" : ""}.`;
}
