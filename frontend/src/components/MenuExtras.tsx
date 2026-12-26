"use client";

/* eslint-disable @next/next/no-img-element */
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Modal } from "./Modal";
import { gameApi } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import { useInVatar } from "@/lib/vatar";
import { useOutsideLinks } from "@/lib/hosted";
import { useInPlaygama } from "@/lib/playgama";

/** The developer's site (Credits). */
export const DEVELOPER_URL = "https://dev-francis.tech/";

const KINDS = [
  { id: "idea", label: "💡 Idea" },
  { id: "bug", label: "🐞 Bug" },
  { id: "other", label: "💬 Other" },
] as const;

/** The menu's Feedback: an idea, a bug or anything else, sent straight to the developer (read in the admin dashboard). */
export function FeedbackModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const vatar = useInVatar();
  const pg = useInPlaygama();
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("idea");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    onClose();
    // Ready for the next one once the sheet is gone.
    setTimeout(() => {
      setSent(false);
      setError(null);
    }, 250);
  };

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await gameApi.sendFeedback({ kind, message: message.trim(), page: pathname, platform: vatar ? "lagos" : pg ? "playgama" : "web" });
      sfx("coin");
      setSent(true);
      setMessage("");
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Couldn't send it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title={<h2 className="title-3d text-3xl">{sent ? "Thank you!" : "Feedback"}</h2>}>
      {sent ? (
        <div className="text-center">
          <p className="text-sm font-bold text-cream/85">The developer reads every message. Ideas like yours shape what comes next.</p>
          <button className="btn3d mt-4 w-full" onClick={close}>
            Back to the game
          </button>
        </div>
      ) : (
        <div>
          <p className="text-sm font-bold text-cream/80">Tell us what to add, what broke or what you love. It goes straight to the developer.</p>
          <div className="mt-3 flex gap-2" role="radiogroup" aria-label="What is it about?">
            {KINDS.map((k) => (
              <button
                key={k.id}
                role="radio"
                aria-checked={kind === k.id}
                onClick={() => setKind(k.id)}
                className={`flex-1 rounded-xl py-2 text-sm font-black transition ${kind === k.id ? "bg-gradient-to-b from-green to-green-deep text-white shadow-[0_0_0_2px_var(--color-yellow)]" : "bg-ink-deep/70 text-cream/80 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]"}`}
              >
                {k.label}
              </button>
            ))}
          </div>
          <textarea
            className="field mt-3 !h-32 w-full resize-none !py-2.5 leading-snug"
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 1000))}
            placeholder={kind === "bug" ? "What happened, and what were you doing?" : kind === "idea" ? "What should we add or change?" : "Say anything"}
            aria-label="Your message"
            maxLength={1000}
          />
          <div className="mt-1 text-right text-[11px] font-bold text-muted">{message.length}/1000</div>
          {error && (
            <p className="mt-1 text-sm font-bold text-coral" role="alert">
              {error}
            </p>
          )}
          <button className="btn3d yellow mt-2 w-full" onClick={() => void send()} disabled={busy || message.trim().length < 3}>
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Credits: who made the game, in his own words, and where to read more. */
export function CreditsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const links = useOutsideLinks();
  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d text-3xl">Credits</h2>}>
      <div className="text-center">
        <img src="/icons/icon-192.png" alt="" className="mx-auto h-16 w-16 rounded-2xl shadow-[0_3px_0_rgba(0,0,0,.35)]" />
        <div className="eyebrow mt-3">After Round 1 · designed and built by</div>
        <div className="title-3d gold mt-1 text-[1.9rem] leading-none">Francis Gbohunmi</div>
        <div className="mt-1 text-sm font-black text-cream/85">Software engineer · Lagos, Nigeria</div>
        <p className="mx-auto mt-3 max-w-[19rem] text-sm font-bold leading-snug text-cream/80">
          &ldquo;I build the APIs, data models, and systems behind products people use every day.&rdquo;
        </p>
        {links && (
          <a href={DEVELOPER_URL} target="_blank" rel="noopener noreferrer" className="btn3d mt-4 w-full" data-sfx="open">
            Read about me at dev-francis.tech ↗
          </a>
        )}
        <p className="mt-3 text-xs font-bold text-muted">Thank you for playing. Gbede ooh! ✋</p>
      </div>
    </Modal>
  );
}
