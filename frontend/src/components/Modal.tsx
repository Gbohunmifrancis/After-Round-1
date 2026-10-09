"use client";

import { useEffect, type ReactNode } from "react";
import { Icon } from "./Icon";
import { sfx } from "@/lib/sound";

export function Modal({ open, onClose, title, children, tone = "panel" }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; tone?: "panel" | "wood" }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" onClick={onClose}>
      <div className={`${tone === "wood" ? "wood-panel" : "panel"} anim-bounce-in max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain p-5`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          {title ? <div className="min-w-0 flex-1">{title}</div> : <span />}
          <button
            className="icon-btn !h-9 !w-9 shrink-0"
            data-sfx="none"
            onClick={() => {
              sfx("close");
              onClose();
            }}
            aria-label="Close"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
