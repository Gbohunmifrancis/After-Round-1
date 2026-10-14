"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { Modal } from "./Modal";

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirm: string;
  cancel?: string;
  /** A destructive choice (forfeit, leave, remove) is coral; anything else is the usual green. */
  destructive?: boolean;
}

/**
 * The player-side confirm: one look for every "are you sure?" (forfeit, leave a room…), in the app's own sheet instead of the
 * browser's confirm(), which can be blocked inside Lagos Life's frame. `ask(options)` resolves true or false.
 */
export function useConfirm(): [ReactNode, (options: ConfirmOptions) => Promise<boolean>] {
  const [open, setOpen] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const ask = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOpen(options);
      }),
    [],
  );
  const answer = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(null);
  }, []);
  const sheet = (
    <Modal open={!!open} onClose={() => answer(false)} title={open ? <h2 className="title-3d text-2xl">{open.title}</h2> : undefined}>
      {open && (
        <>
          <div className="text-sm font-semibold text-cream/90">{open.message}</div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button type="button" className="btn btn-ghost" onClick={() => answer(false)}>
              {open.cancel ?? "Cancel"}
            </button>
            <button type="button" className={`btn3d sm ${open.destructive ? "coral" : ""}`} onClick={() => answer(true)}>
              {open.confirm}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
  return [sheet, ask];
}
