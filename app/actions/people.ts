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
