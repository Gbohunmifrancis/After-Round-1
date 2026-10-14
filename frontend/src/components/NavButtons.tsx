"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "./Icon";

export function BackButton() {
  const router = useRouter();
  return (
    <button
      className="icon-btn shrink-0 !bg-gradient-to-b !from-green !to-green-deep"
      aria-label="Back"
      data-sfx="close"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
    >
      <Icon name="back" size={18} />
    </button>
  );
}

/** Reloads the page: every screen loads its data from the server, so this is a true refresh (the session stays signed in). */
export function RefreshButton({ className = "" }: { className?: string }) {
  const [spin, setSpin] = useState(false);
  return (
    <button
      className={`icon-btn ${className}`}
      aria-label="Refresh"
      onClick={() => {
        setSpin(true);
        window.location.reload();
      }}
    >
      <Icon name="refresh" size={18} className={spin ? "animate-spin" : ""} />
    </button>
  );
}

export function MenuGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h11" />
    </svg>
  );
}

