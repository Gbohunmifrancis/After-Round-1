import { notFound } from "next/navigation";
import { DevDuel } from "./DevDuel";

/** Development only: the top-down slap duel fed mock events, to look at the scenes (?s=slap|dodge|carried&at=live|result). */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevDuel />;
}
