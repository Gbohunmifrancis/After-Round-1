import { notFound } from "next/navigation";
import { DevCrown } from "./DevCrown";

/** Development only: the Lagos Life crown card and leaderboard banner with sample data, to look at them without Lagos Life. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevCrown />;
}
