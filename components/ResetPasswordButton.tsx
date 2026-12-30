"use client";

import { useActionState } from "react";

import { resetPassword } from "@/app/actions/people";

/** Admin's "Reset password" on /people. The new one-time password is shown here once. */
export default function ResetPasswordButton({ id, email }: { id: string; email: string }) {
  const [result, action, busy] = useActionState(resetPassword, {});

  if (result.password) {
    return (
      <span role="status" className="rounded-lg bg-accent-50 px-3 py-1.5 text-accent-800">
        One-time password: <code className="select-all font-mono font-medium">{result.password}</code>
        <span className="block text-xs">Give it to the person now. It is not shown again.</span>
      </span>
    );
  }

  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`Reset the password of ${email}? Their present password stops working.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={busy}
        aria-label={`Reset password: ${email}`}
        className="rounded-lg px-3 py-1.5 font-medium text-stone-600 ring-1 ring-stone-200 transition hover:text-ink active:scale-[.98] disabled:opacity-60"
      >
        {busy ? "Resetting" : "Reset password"}
      </button>
      {result.error && <span role="alert" className="ml-2 text-red-800">{result.error}</span>}
    </form>
  );
}
