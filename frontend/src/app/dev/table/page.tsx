import { notFound } from "next/navigation";
import { DevTable } from "./DevTable";

/** Development only: the 3D match table with mock players, to look at themes, hands and the drop without a live match. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevTable />;
}
