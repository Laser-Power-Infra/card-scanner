"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";

import { oneTimePassword } from "@/lib/oneTimePassword";
import { getCurrentSession, managesPeople, Role } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * Give or take a person's access (User.active). Admins and developers only, and
 * nobody can take their own, so somebody who can give access always remains.
 */
export async function setAccess(form: FormData) {
  const session = await getCurrentSession();
  if (!managesPeople(session)) throw new Error("Forbidden");

  const id = String(form.get("id") ?? "");
  const active = form.get("access") === "give";

  if (id === session.user.id) redirect("/people?error=self");

  const { count } = await prisma.user.updateMany({ where: { id }, data: { active } });
  console.log(`[Access] ${session.user.id} ${active ? "gave" : "took"} access: ${id}`);

  revalidatePath("/people");
  redirect(count ? "/people" : "/people?error=gone");
}

/**
 * Make a person who has access an admin, or a member again (Puja, 30 Dec 2026:
 * management has full admin access). Admins and developers only, never one's own
 * role, and a developer's role is not touched.
 */
export async function setAdmin(form: FormData) {
  const session = await getCurrentSession();
  if (!managesPeople(session)) throw new Error("Forbidden");

  const id = String(form.get("id") ?? "");
  const make = form.get("admin") === "make";

  if (id === session.user.id) redirect("/people?error=self");

  const { count } = await prisma.user.updateMany({
    where: make ? { id, active: true, role: "USER" } : { id, role: "ADMIN" },
    data: { role: make ? "ADMIN" : "USER" },
  });
  console.log(`[Access] ${session.user.id} ${make ? "made admin" : "took admin from"}: ${id}`);

  revalidatePath("/people");
  redirect(count ? "/people" : "/people?error=gone");
}

export type ResetResult = { password?: string; error?: string };

/**
 * Give a person a random one-time password, shown once to the admin who asked
 * (Puja, 30 Dec 2026: only an admin resets a password). The person must choose
 * their own at the next log in. Never one's own, and a developer's password is
 * reset only by a developer.
 */
export async function resetPassword(_: ResetResult, form: FormData): Promise<ResetResult> {
  const session = await getCurrentSession();
  if (!managesPeople(session)) throw new Error("Forbidden");

  const id = String(form.get("id") ?? "");
  if (id === session.user.id) return { error: "You cannot reset your own password here." };

  const password = oneTimePassword();
  const { count } = await prisma.user.updateMany({
    where: session.user.role === Role.DEVELOPER ? { id } : { id, role: { not: "DEVELOPER" } },
    data: { password: await bcrypt.hash(password, 10), mustResetPassword: true },
  });
  if (!count) return { error: "This password could not be reset." };

  console.log(`[Access] ${session.user.id} reset the password of: ${id}`);
  return { password };
}
