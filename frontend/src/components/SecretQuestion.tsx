"use client";

import { useState } from "react";
import { Icon } from "./Icon";
import { setSecretQuestion } from "@/lib/api";
import { useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";

const SUGGESTIONS = [
  "What was the name of my first primary school?",
  "What did my grandmother call me?",
  "What street did I grow up on?",
  "Who was my best friend at break time?",
];

/**
 * The secret question: only the owner knows the answer. If the account ever shows unusual activity, it is asked at sign-in instead
 * of suspending the account, so the owner can clear the air and keep playing. Changing it needs the current password.
 */
export function SecretQuestionCard() {
  const account = useSession((s) => s.account);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!account || account.isGuest) return null;
  const has = !!account.hasSecretQuestion;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await setSecretQuestion(question.trim(), answer, password);
      sfx("lock");
      setMsg({ ok: true, text: "Saved. Only you know the answer." });
      setOpen(false);
      setAnswer("");
      setPassword("");
    } catch (err) {
      sfx("error");
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Could not save." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`panel flat mt-4 p-4 ${has ? "" : "!shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_0_0_2px_var(--color-yellow)]"}`} aria-label="Secret question">
      <div className="flex items-start gap-3">
        <span className="text-2xl" aria-hidden>
          🗝️
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="heading text-lg leading-tight">Secret question {has ? <span className="text-sm text-green-glow">✓ set</span> : <span className="text-sm text-yellow">not set</span>}</h2>
          <p className="text-xs font-bold text-muted">
            {has
              ? `"${account.secretQuestion}". If we ever see unusual activity, we ask it instead of locking you out.`
              : "Protect your account: if we ever see unusual activity, you answer this to keep playing instead of being locked out."}
          </p>
        </div>
      </div>
      {msg && <p className={`mt-2 text-xs font-black ${msg.ok ? "text-green-glow" : "text-coral"}`}>{msg.text}</p>}
      {!open ? (
        <button className="btn3d sm mt-3 w-full" onClick={() => setOpen(true)}>
          <Icon name="lock" size={16} /> {has ? "Change it" : "Set my secret question"}
        </button>
      ) : (
        <form onSubmit={save} className="mt-3 space-y-2">
          <input className="field" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Your question" maxLength={160} aria-label="Question" list="secret-suggestions" />
          <datalist id="secret-suggestions">
            {SUGGESTIONS.map((q) => (
              <option key={q} value={q} />
            ))}
          </datalist>
          <input className="field" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="The answer (only you know it)" maxLength={80} autoComplete="off" aria-label="Answer" />
          <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your current password" autoComplete="current-password" aria-label="Current password" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn3d dark sm" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className="btn3d sm" disabled={busy || question.trim().length < 8 || answer.trim().length < 3 || !password}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
