import { afterEach, describe, expect, it, vi } from "vitest";

import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const signIn = authOptions.callbacks!.signIn!;

const run = (
  email: string | undefined,
  emailVerified: boolean | undefined,
  provider = "google"
) =>
  signIn({
    user: { email },
    account: { provider },
    profile: { email_verified: emailVerified },
  } as never);

describe("Google sign-in allowlist", () => {
  afterEach(() => {
    vi.mocked(prisma.user.findUnique).mockReset();
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
  });

  it("allows an active user with a verified email, matched case-insensitively", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ active: true } as never);

    expect(await run(" Ada@Example.com ", true)).toBe(true);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: "ada@example.com" },
      select: { active: true },
    });
  });

  it("refuses an email that is not in the User table", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

    expect(await run("nobody@example.com", true)).toBe(false);
  });

  it("lets a user without access sign in: they see only /waiting", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ active: false } as never);

    expect(await run("ada@example.com", true)).toBe(true);
  });

  it("refuses an unverified Google email without querying the database", async () => {
    expect(await run("ada@example.com", false)).toBe(false);
    expect(await run("ada@example.com", undefined)).toBe(false);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it("refuses when the database read fails", async () => {
    vi.mocked(prisma.user.findUnique).mockRejectedValue(new Error("offline"));

    expect(await run("ada@example.com", true)).toBe(false);
  });

  it("does not gate other providers", async () => {
    expect(await run(undefined, undefined, "credentials")).toBe(true);
  });
});
