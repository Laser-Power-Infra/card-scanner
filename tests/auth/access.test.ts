import { afterEach, describe, expect, it, vi } from "vitest";

import bcrypt from "bcryptjs";

import { resetPassword, setAccess, setAdmin } from "@/app/actions/people";
import { requireApiSession } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

import { clearSession, setSession } from "../helpers/session";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const as = (role: string, access = true) =>
  setSession({
    expires: "2999-01-01T00:00:00.000Z",
    user: { id: "me", name: "Me", email: "me@example.com", role, access },
  } as never);

const form = (id: string, access: "give" | "take") => {
  const f = new FormData();
  f.set("id", id);
  f.set("access", access);
  return f;
};

afterEach(async () => {
  await clearSession();
  vi.clearAllMocks();
});

describe("a signed-in person without access", () => {
  it("gets 403 from the data routes, whatever the role", async () => {
    await as("ADMIN", false);
    expect((await requireApiSession())?.status).toBe(403);
    await as("USER");
    expect(await requireApiSession()).toBeNull();
  });
});

describe("giving access", () => {
  it("is refused to a member, and to an admin without access", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    for (const [role, access] of [["USER", true], ["ADMIN", false]] as const) {
      await as(role, access);
      await expect(setAccess(form("other", "give"))).rejects.toThrow("Forbidden");
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("changes only the person named, and never one's own access", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    await as("ADMIN");
    await expect(setAccess(form("other", "give"))).rejects.toThrow("redirect:/people");
    expect(update).toHaveBeenCalledWith({ where: { id: "other" }, data: { active: true } });
    update.mockClear();
    await expect(setAccess(form("me", "take"))).rejects.toThrow("redirect:/people?error=self");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("making an admin", () => {
  const roleForm = (id: string, admin: "make" | "remove") => {
    const f = new FormData();
    f.set("id", id);
    f.set("admin", admin);
    return f;
  };

  it("is refused to a member, and never changes one's own role", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    await as("USER");
    await expect(setAdmin(roleForm("other", "make"))).rejects.toThrow("Forbidden");
    await as("ADMIN");
    await expect(setAdmin(roleForm("me", "remove"))).rejects.toThrow("redirect:/people?error=self");
    expect(update).not.toHaveBeenCalled();
  });

  it("needs a person with access, and leaves a developer alone", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    await as("ADMIN");
    await expect(setAdmin(roleForm("other", "make"))).rejects.toThrow("redirect:/people");
    expect(update).toHaveBeenCalledWith({ where: { id: "other", active: true, role: "USER" }, data: { role: "ADMIN" } });
    await expect(setAdmin(roleForm("other", "remove"))).rejects.toThrow("redirect:/people");
    expect(update).toHaveBeenLastCalledWith({ where: { id: "other", role: "ADMIN" }, data: { role: "USER" } });
  });
});

describe("resetting a password", () => {
  const idForm = (id: string) => {
    const f = new FormData();
    f.set("id", id);
    return f;
  };

  it("is refused to a member, and never changes one's own", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    await as("USER");
    await expect(resetPassword({}, idForm("other"))).rejects.toThrow("Forbidden");
    await as("ADMIN", false);
    await expect(resetPassword({}, idForm("other"))).rejects.toThrow("Forbidden");
    await as("ADMIN");
    expect((await resetPassword({}, idForm("me"))).error).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("gives a new random password each time, stored hashed, to be changed at log in", async () => {
    const update = vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 1 });
    await as("ADMIN");
    const first = await resetPassword({}, idForm("other"));
    const second = await resetPassword({}, idForm("other"));
    expect(first.password).toHaveLength(12);
    expect(second.password).not.toBe(first.password);
    const call = update.mock.calls[0][0] as { where: unknown; data: { password: string; mustResetPassword: boolean } };
    expect(call.where).toEqual({ id: "other", role: { not: "DEVELOPER" } });
    expect(call.data.mustResetPassword).toBe(true);
    expect(await bcrypt.compare(first.password!, call.data.password)).toBe(true);
  });

  it("shows no password when nothing was changed", async () => {
    vi.spyOn(prisma.user, "updateMany").mockResolvedValue({ count: 0 });
    await as("ADMIN");
    expect(await resetPassword({}, idForm("gone"))).toEqual({ error: "This password could not be reset." });
  });
});
