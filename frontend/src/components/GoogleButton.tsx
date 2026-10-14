"use client";

import { useEffect, useRef, useState } from "react";
import { authProviders } from "@/lib/api";
import { nativeGoogleSignIn, useInApp } from "@/lib/app-bridge";

type GsiButtonOptions = { type: "standard"; theme: "filled_black" | "outline" | "filled_blue"; size: "large"; text: "signup_with" | "signin_with" | "continue_with"; shape: "pill"; logo_alignment: "left"; width: number };
type Gsi = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: "popup"; auto_select?: boolean; itp_support?: boolean }) => void;
      renderButton: (el: HTMLElement, o: GsiButtonOptions) => void;
    };
  };
};

const SCRIPT = "https://accounts.google.com/gsi/client";
let clientId: Promise<string | null> | null = null;
let script: Promise<Gsi | null> | null = null;

function loadGsi(): Promise<Gsi | null> {
  script ??= new Promise((resolve) => {
    const w = window as unknown as { google?: Gsi };
    if (w.google?.accounts?.id) return resolve(w.google);
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve(w.google ?? null);
    s.onerror = () => {
      script = null;
      resolve(null);
    };
    document.head.appendChild(s);
  });
  return script;
}

/**
 * Google's own branded "Sign up with Google" / "Sign in with Google" button (Google Identity Services renders it, so it follows Google's
 * branding rules). Hidden when the API has Google sign-in switched off or Google can't be reached. Hands the ID token to `onCredential`.
 */
export function GoogleButton(props: { mode: "create" | "login"; onCredential: (credential: string) => void; disabled?: boolean }) {
  const app = useInApp();
  return app ? <NativeGoogleButton {...props} /> : <WebGoogleButton {...props} />;
}

/** Google's "G" mark, unmodified (Google's branding rules allow custom buttons that carry it as-is). */
function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** The game's cream button (like the "Create account" tab) carrying Google's G in a white badge. */
const FACE =
  "relative mx-auto flex h-12 w-full max-w-[400px] items-center justify-center gap-3 rounded-2xl bg-gradient-to-b from-cream to-[#e6d6ad] pl-14 pr-5 text-wood-dark shadow-[0_4px_0_#8a5529,0_8px_18px_rgba(0,0,0,.35)] transition disabled:opacity-60";

function Face({ label }: { label: string }) {
  return (
    <>
      <span className="absolute left-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl bg-white shadow-[0_1px_3px_rgba(0,0,0,.25)]">
        <GoogleG />
      </span>
      <span className="heading text-[1.05rem]">{label}</span>
    </>
  );
}

/**
 * In the Android app Google's web sign-in is blocked (embedded browsers), so this button asks the app to sign in natively. It follows
 * Google's branding for custom buttons: the standard "G" mark on a dark pill with Google's wording.
 */
function NativeGoogleButton({ mode, onCredential, disabled = false }: { mode: "create" | "login"; onCredential: (credential: string) => void; disabled?: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    clientId ??= authProviders()
      .then((p) => p.google?.webClientId ?? null)
      .catch(() => {
        clientId = null;
        return null;
      });
    void clientId.then((id) => alive && setEnabled(!!id));
    return () => {
      alive = false;
    };
  }, []);
  if (!enabled) return null;
  return (
    <div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setError(null);
          nativeGoogleSignIn()
            .then((credential) => credential && onCredential(credential))
            .catch((e: Error) => setError(e.message));
        }}
        // Pressed: the edge shrinks but the button stays under the finger (moving it cancels the tap on phones).
        className={`${FACE} active:shadow-[0_1px_0_#8a5529] active:brightness-95`}
      >
        <Face label={mode === "create" ? "Sign up with Google" : "Sign in with Google"} />
      </button>
      {error && <p className="mt-2 text-center text-xs font-bold text-coral">{error}</p>}
      <div className="my-4 flex items-center gap-3 text-[11px] font-black uppercase tracking-widest text-muted" aria-hidden>
        <span className="h-px flex-1 bg-white/15" /> or use email <span className="h-px flex-1 bg-white/15" />
      </div>
    </div>
  );
}

function WebGoogleButton({ mode, onCredential, disabled = false }: { mode: "create" | "login"; onCredential: (credential: string) => void; disabled?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const handler = useRef(onCredential);
  const [id, setId] = useState<string | null>(null);

  useEffect(() => {
    handler.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let alive = true;
    clientId ??= authProviders()
      .then((p) => p.google?.webClientId ?? null)
      .catch(() => {
        clientId = null;
        return null;
      });
    void clientId.then((v) => alive && setId(v));
    return () => {
      alive = false;
    };
  }, []);

  // Rendered once the branded face is on screen, so Google's button is measured at the face's full width and covers all of it.
  useEffect(() => {
    if (!id) return;
    let alive = true;
    void (async () => {
      const gsi = await loadGsi();
      if (!gsi || !alive || !box.current) return;
      gsi.accounts.id.initialize({ client_id: id, ux_mode: "popup", itp_support: true, callback: (r) => r.credential && handler.current(r.credential) });
      box.current.innerHTML = "";
      gsi.accounts.id.renderButton(box.current, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        text: mode === "create" ? "signup_with" : "signin_with",
        shape: "pill",
        logo_alignment: "left",
        width: Math.min(400, Math.max(220, Math.round(box.current.clientWidth || 320))),
      });
    })();
    return () => {
      alive = false;
    };
  }, [id, mode]);

  // Google's own button can't be restyled (it's an iframe), so it sits invisibly over the game's button: the click still goes to Google's
  // button and its secure popup, while players see the branded one.
  const label = mode === "create" ? "Sign up with Google" : "Sign in with Google";
  return (
    <div className={id ? "" : "hidden"}>
      <div
        className={`${FACE} hover:brightness-105 hover:shadow-[0_4px_0_#8a5529,0_0_0_3px_rgba(246,199,68,.45),0_8px_18px_rgba(0,0,0,.35)] ${disabled ? "pointer-events-none opacity-60" : ""}`}
      >
        <Face label={label} />
        {/* The Google GSI iframe sits on top of our button face; opacity nearly 0 so our design shows through. */}
        <div
          ref={box}
          className="pointer-events-auto absolute inset-0 z-10 flex items-center justify-center overflow-hidden opacity-[0.011]"
          aria-label={label}
          style={{ transform: "scaleY(1.15)" }}
        />
      </div>
      <div className="my-4 flex items-center gap-3 text-[11px] font-black uppercase tracking-widest text-muted" aria-hidden>
        <span className="h-px flex-1 bg-white/15" /> or use email <span className="h-px flex-1 bg-white/15" />
      </div>
    </div>
  );
}
