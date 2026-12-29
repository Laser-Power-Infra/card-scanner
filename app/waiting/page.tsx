"use client";

import { useEffect, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { Clock, Loader2 } from "lucide-react";

/**
 * Where a signed-in person without access lands (middleware.ts). Nothing of the
 * app is shown. Access is given on /people; reading the session again picks it
 * up and refreshes the cookie the middleware looks at.
 */
export default function WaitingPage() {
  const { data: session, status, update } = useSession();
  const [checking, setChecking] = useState(false);

  const access = session?.user?.access === true;

  useEffect(() => {
    // A full page load, so the middleware sees the refreshed cookie.
    if (access) window.location.replace("/");
  }, [access]);

  async function checkAgain() {
    setChecking(true);
    await update();
    setChecking(false);
  }

  return (
    <div id="main" className="bg-grain flex min-h-[calc(100dvh-64px)] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md animate-rise rounded-2xl bg-white px-8 py-10 text-center shadow-lift ring-1 ring-stone-900/[0.04]">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
          <Clock size={22} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <h1 className="mt-5 font-display text-3xl font-medium tracking-tight text-ink">
          No access yet
        </h1>
        <p className="mt-3 break-words text-sm text-stone-600">
          {status === "loading" || !session?.user
            ? "Reading your account."
            : `You are signed in as ${session.user.email}. An admin gives access on the People page. Nothing is shown until then.`}
        </p>
        <button
          type="button"
          onClick={checkAgain}
          disabled={checking}
          className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-accent-700 py-3 font-medium text-white shadow-soft transition duration-200 ease-spring hover:bg-accent-800 active:scale-[.98] disabled:opacity-60"
        >
          {checking && <Loader2 size={18} className="animate-spin" aria-hidden="true" />}
          Check again
        </button>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: `${window.location.origin}/login` })}
          className="mt-3 w-full rounded-xl py-2.5 text-sm font-medium text-stone-600 transition hover:text-ink"
        >
          Log out
        </button>
      </div>
    </div>
  );
}
