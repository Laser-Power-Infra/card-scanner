import type { Metadata } from "next";

import { setAccess, setAdmin } from "@/app/actions/people";
import ResetPasswordButton from "@/components/ResetPasswordButton";
import { getCurrentSession, managesPeople } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "People — Cardfile" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  self: "You cannot change your own access or role.",
  gone: "That account is no longer there.",
};
const ROLES: Record<string, string> = { ADMIN: "Admin", DEVELOPER: "Developer", USER: "Member" };

const day = (d: Date) =>
  d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Everyone with an account, those waiting for access first. */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [session, { error }] = await Promise.all([getCurrentSession(), searchParams]);

  if (!managesPeople(session)) {
    return (
      <main id="main" className="px-6 py-12 text-sm text-stone-600">
        Only an admin can open this page.
      </main>
    );
  }

  const people = await prisma.user.findMany({
    select: { id: true, name: true, email: true, role: true, active: true, createdAt: true },
    orderBy: [{ active: "asc" }, { createdAt: "desc" }],
  });
  const waiting = people.filter((p) => !p.active).length;

  return (
    <main id="main" className="px-4 py-8 sm:px-6">
      <h1 className="font-display text-3xl font-medium tracking-tight text-ink">People</h1>
      <p className="mt-2 text-sm text-stone-600">
        <b className="text-ink">{waiting}</b> without access,{" "}
        <b className="text-ink">{people.length - waiting}</b> with access. Anyone can make an
        account, but it shows nothing until you give access here. The app does not check that an
        email is really the person&apos;s, so ask the person before you give access.
      </p>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          {ERRORS[error] ?? "Please try again."}
        </p>
      )}

      <div className="mt-6 overflow-x-auto rounded-2xl bg-white shadow-soft ring-1 ring-stone-900/[0.04]">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-stone-200 text-stone-500">
            <tr>
              {["Name", "Email", "Role", "Account made", "Access", "Change"].map((h) => (
                <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {people.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3 font-medium text-ink">{p.name}</td>
                <td className="px-4 py-3 text-stone-600">{p.email}</td>
                <td className="px-4 py-3 text-stone-600">{ROLES[p.role] ?? p.role}</td>
                <td className="whitespace-nowrap px-4 py-3 text-stone-600">{day(p.createdAt)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                      p.active ? "bg-accent-50 text-accent-800" : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {p.active ? "Has access" : "No access"}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  {p.id === session.user.id ? (
                    <span className="text-stone-500">You</span>
                  ) : (
                    <div className="flex gap-2">
                    <form action={setAccess}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="access" value={p.active ? "take" : "give"} />
                      <button
                        type="submit"
                        aria-label={`${p.active ? "Remove" : "Give"} access: ${p.email}`}
                        className={`rounded-lg px-3 py-1.5 font-medium transition active:scale-[.98] ${
                          p.active
                            ? "text-stone-600 ring-1 ring-stone-200 hover:text-ink"
                            : "bg-accent-700 text-white hover:bg-accent-800"
                        }`}
                      >
                        {p.active ? "Remove access" : "Give access"}
                      </button>
                    </form>
                    {p.active && p.role !== "DEVELOPER" && (
                      <form action={setAdmin}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="admin" value={p.role === "ADMIN" ? "remove" : "make"} />
                        <button
                          type="submit"
                          aria-label={`${p.role === "ADMIN" ? "Remove admin" : "Make admin"}: ${p.email}`}
                          className="rounded-lg px-3 py-1.5 font-medium text-stone-600 ring-1 ring-stone-200 transition hover:text-ink active:scale-[.98]"
                        >
                          {p.role === "ADMIN" ? "Remove admin" : "Make admin"}
                        </button>
                      </form>
                    )}
                    {(p.role !== "DEVELOPER" || session.user.role === "DEVELOPER") && (
                      <ResetPasswordButton id={p.id} email={p.email} />
                    )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
