import { notFound } from "next/navigation";
import { DevTable } from "./DevTable";

/** Development only: the 3D match table with mock players, to look at themes, hands and the drop without a live match.
 * ?tilted=1 shows Lagos Life's view. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tilted?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevTable tilted={(await searchParams).tilted === "1"} />;
}
