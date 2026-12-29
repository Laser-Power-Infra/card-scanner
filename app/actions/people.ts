"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentSession, managesPeople } from "@/lib/permissions";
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
