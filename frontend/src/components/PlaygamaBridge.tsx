"use client";

import { useEffect } from "react";
import { isPlaygama } from "@/lib/host";
import { startPlaygama } from "@/lib/playgama";

/** Inside Playgama (lib/playgama.ts): signs in through Playgama on every load of the game's frame. */
export function PlaygamaBridge() {
  useEffect(() => {
    if (isPlaygama()) startPlaygama().catch(() => undefined);
  }, []);
  return null;
}
