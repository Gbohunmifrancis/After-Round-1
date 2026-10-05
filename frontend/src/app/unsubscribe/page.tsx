"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ErrorLine } from "@/components/AccountBits";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Shell } from "@/components/Shell";
import { MailIcon } from "@/components/VerifyEmail";
import { resubscribe, subscription, unsubscribe, type Subscription } from "@/lib/account-api";
import { ApiError } from "@/lib/http";

export default function UnsubscribePage() {
  return (
    <Suspense fallback={null}>
      <Unsubscribe />
    </Suspense>
  );
}

/**
 * The page behind the unsubscribe link in every feature-update email. It asks before changing anything (link scanners open links;
 * one-click unsubscribe from the mail app goes straight to the API instead). Account emails are not affected.
 */
function Unsubscribe() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<{ sub?: Subscription; error?: string; loaded: boolean }>({ loaded: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (token ? subscription(token) : Promise.reject(new ApiError("BAD_LINK", "This link is missing its token.", 404))).then(
      (sub) => live && setState({ sub, loaded: true }),
      (e) => live && setState({ error: e instanceof ApiError ? e.message : "Couldn't open this link.", loaded: true }),
    );
    return () => {
      live = false;
    };
  }, [token]);

  async function change(on: boolean) {
    setBusy(true);
    try {
      const sub = on ? await resubscribe(token) : await unsubscribe(token);
      setState({ sub, loaded: true });
    } catch (e) {
      setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : "Something went wrong." }));
    } finally {
      setBusy(false);
    }
  }

  const sub = state.sub;
  return (
    <Shell nav={false} publicPage>
      <div className="flex min-h-dvh flex-col justify-center pb-10">
        <div className="mb-6 flex justify-center">
          <Logo size="md" tagline={false} />
        </div>
        <section className="panel anim-bounce-in p-5 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-yellow text-ink shadow-[0_4px_0_#a8790f]">
            <MailIcon size={30} />
          </span>
          {!state.loaded ? (
            <p className="mt-4 text-sm font-bold text-muted">Opening…</p>
          ) : !sub ? (
            <div className="mt-4 space-y-3 text-left">
              <ErrorLine message={state.error ?? "This link isn't valid."} />
              <p className="text-sm text-muted">Sign in and choose your emails on your profile instead.</p>
            </div>
          ) : sub.featureUpdates ? (
            <>
              <h1 className="title-3d mt-3 text-[2rem] leading-tight">Stop feature updates?</h1>
              <p className="mt-2 text-sm font-semibold text-cream/90">
                <b className="text-yellow">{sub.email}</b> gets news about new games, story chapters and events. You&apos;ll still get account emails (codes, password and security alerts).
              </p>
              <button className="btn3d coral xl mt-5 w-full" disabled={busy} onClick={() => change(false)}>
                {busy ? "Saving…" : "Unsubscribe"}
              </button>
            </>
          ) : (
            <>
              <h1 className="title-3d mt-3 text-[2rem] leading-tight">You&apos;re unsubscribed</h1>
              <p className="mt-2 text-sm font-semibold text-cream/90">
                <b className="text-yellow">{sub.email}</b> won&apos;t get feature updates any more. Account emails still arrive when you need them.
              </p>
              <button className="btn3d dark mt-5 w-full" disabled={busy} onClick={() => change(true)}>
                {busy ? "Saving…" : "Oops, keep sending me updates"}
              </button>
            </>
          )}
          {state.error && sub && <div className="mt-3 text-left"><ErrorLine message={state.error} /></div>}
        </section>
        <Link href="/" className="mx-auto mt-6 flex items-center gap-1 text-sm font-black text-muted hover:text-soft">
          <Icon name="back" size={14} /> Back to the game
        </Link>
      </div>
    </Shell>
  );
}
