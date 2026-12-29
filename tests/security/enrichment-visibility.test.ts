import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/prisma";

import { clearSession, setSession } from "../helpers/session";

import { GET as contactsGET } from "@/app/api/contacts/route";
import { GET as profileGET } from "@/app/api/profile/[id]/route";
import { GET as drawerProfileGET } from "@/app/api/contacts/[id]/profile/route";

/**
 * Contact reads need a session. Asserted on the Prisma call as well as the
 * status: tests/setup.ts mocks ignore their arguments, so the query is the
 * thing that can regress unseen.
 */

type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;

const req = (path: string, init?: NextRequestInit) =>
  new NextRequest(new URL(path, "http://localhost"), init);

const profileArgs = (id: string) =>
  profileGET(req(`/api/profile/${id}`), {
    params: Promise.resolve({ id }),
  } as never);

/** The single argument the route passed to Prisma, as a plain object. */
const lastArgs = (fn: unknown): Record<string, unknown> => {
  const mock = fn as { mock: { calls: unknown[][] } };

  return mock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
};

afterEach(async () => {
  await clearSession();
  vi.clearAllMocks();
});

describe("contact reads need a session", () => {
  it.each([
    ["list", () => contactsGET(req("/api/contacts")), () => prisma.contact.findMany],
    ["single contact", () => profileArgs("abc"), () => prisma.contact.findUnique],
    [
      "drawer",
      () => drawerProfileGET(req("/api/contacts/abc/profile"), { params: Promise.resolve({ id: "abc" }) } as never),
      () => prisma.contact.findUnique,
    ],
  ])("%s answers 401 without a session and never asks Prisma", async (_label, invoke, readFn) => {
    const response = (await invoke()) as unknown as Response;

    expect(response.status).toBe(401);
    expect(vi.mocked(readFn())).not.toHaveBeenCalled();
  });

  it("asks Prisma for the full enrichment row when there is a session", async () => {
    await setSession();
    await contactsGET(req("/api/contacts"));

    expect(lastArgs(prisma.contact.findMany)).toMatchObject({ include: { enrichment: true } });
  });

  it("loads the single contact in full once a session exists", async () => {
    await setSession();
    await profileArgs("abc");

    expect(lastArgs(prisma.contact.findUnique)).toMatchObject({ include: { enrichment: true } });
  });

  it("returns a page of contacts to a signed-in caller", async () => {
    await setSession();
    const response = await contactsGET(req("/api/contacts"));

    expect(Array.isArray((await response.json()).items)).toBe(true);
  });
});
