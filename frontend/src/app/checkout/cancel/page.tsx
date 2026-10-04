import Link from "next/link";
import { Shell, TopBar } from "@/components/Shell";

export default function CheckoutCancelPage() {
  return (
    <Shell>
      <TopBar title="Payment" />
      <section className="card p-5 text-center">
        <div className="text-5xl" aria-hidden>
          🙂
        </div>
        <h2 className="title-3d mt-2 text-2xl">No wahala</h2>
        <p className="text-sm text-muted">The payment was cancelled or did not go through. Nothing was charged and no coins were added.</p>
        <Link href="/shop" className="btn btn-ghost mt-4 w-full">
          Back to shop
        </Link>
      </section>
    </Shell>
  );
}
