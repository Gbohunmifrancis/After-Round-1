"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LL, LagosLifeMark } from "@/components/LagosLifeBrand";
import { Logo } from "@/components/Logo";
import { enterVatar, startVatar, useVatar } from "@/lib/vatar";

/**
 * The game's address in Lagos Life (register https://afterround1.tech/lagos in the Vatar dashboard). Turns on Lagos Life mode, signs in
 * with the player's Lagos Life identity, then opens the home screen. Outside Lagos Life's frame it says where to open the game instead.
 */
export default function LagosEntry() {
  const router = useRouter();
  const status = useVatar((s) => s.status);
  const error = useVatar((s) => s.error);

  useEffect(() => {
    if (window.self === window.top) {
      useVatar.setState({ status: "error", error: "Open After Round 1 from the Games app in Lagos Life." });
      return;
    }
    enterVatar();
    startVatar()
      .then(() => router.replace("/"))
      .catch(() => undefined);
  }, [router]);

  return (
    <main className="adire flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <Logo />
      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em]" style={{ color: LL.mint }}>
        <span className="text-cream/50">on</span> <LagosLifeMark size={22} /> Lagos Life
      </div>
      {status === "error" ? (
        <>
          <p className="max-w-xs text-sm font-bold text-cream/90" role="alert">
            {error}
          </p>
          {typeof window !== "undefined" && window.self !== window.top && (
            <button className="btn3d" onClick={() => window.location.reload()} data-sfx="open">
              Try again
            </button>
          )}
        </>
      ) : (
        <p className="text-sm font-bold text-muted" role="status">
          Getting your table ready…
        </p>
      )}
    </main>
  );
}
