"use client";

import { Icon } from "./Icon";

/** The one close (×) button for dialogs, sheets, the menu and dismissable cards: the same size, icon, sound and label everywhere. */
export function CloseButton({ onClick, label = "Close", className = "" }: { onClick: () => void; label?: string; className?: string }) {
  return (
    <button type="button" className={`icon-btn !h-9 !w-9 shrink-0 ${className}`} onClick={onClick} aria-label={label} data-sfx="close">
      <Icon name="x" size={16} />
    </button>
  );
}
