import { afterEach, describe, expect, it, vi } from "vitest";

import { setAccess } from "@/app/actions/people";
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
