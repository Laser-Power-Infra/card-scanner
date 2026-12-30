import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, KeyRound } from "lucide-react";

export const metadata: Metadata = { title: "Forgot password — Cardfile" };

/** A password is reset only by an admin, on the People page (Puja, 30 Dec 2026). */
export default function ForgotPasswordPage() {
  return (
    <div id="main" className="bg-grain flex min-h-[calc(100dvh-64px)] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md animate-rise rounded-2xl bg-white px-8 py-10 text-center shadow-lift ring-1 ring-stone-900/[0.04]">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
          <KeyRound size={22} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <h1 className="mt-5 font-display text-3xl font-medium tracking-tight text-ink">
          Forgot password
        </h1>
        <p className="mt-3 text-sm text-stone-600">
          Ask an admin to reset it on the People page. The admin gives you a one-time password. Log
          in with it, then choose your own.
        </p>
        <Link
          href="/login"
          className="mt-7 inline-flex items-center gap-2 text-sm font-medium text-accent-700 hover:underline"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to log in
        </Link>
      </div>
    </div>
  );
}
