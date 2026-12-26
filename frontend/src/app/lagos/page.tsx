"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { framed } from "@/lib/host";
import { OPEN_THERE, startVatar, useVatar } from "@/lib/vatar";

/**
 * The game's address for Vatar's worlds (https://afterround1.tech/lagos in their dashboard): signs in with the player the world names,
 * then opens the home screen. The loading screen stays up until then (components/Splash.tsx), so this page only shows when that takes
 * long, when it fails, or when someone opens the address outside a world. In the world's look, dark or light (globals.css, .world-look).
 */
export default function LagosEntry() {
  const router = useRouter();
  const error = useVatar((s) => s.error);
  const [outside, setOutside] = useState(false);

  useEffect(() => {
    if (!framed()) {
      queueMicrotask(() => setOutside(true));
      return;
    }
    startVatar()
      .then(() => router.replace("/"))
      .catch(() => undefined);
  }, [router]);

  return (
    <main className="adire world-look flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <span className="plaque">
        <Logo />
      </span>
      {outside || error ? (
        <>
          <p className="max-w-xs text-sm font-bold text-cream" role={error ? "alert" : undefined}>
            {error ?? OPEN_THERE}
          </p>
          {error ? (
            <button className="btn3d" onClick={() => window.location.reload()} data-sfx="open">
              Try again
            </button>
          ) : (
            <button className="btn3d" onClick={() => router.replace("/")} data-sfx="open">
              Play on this website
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
