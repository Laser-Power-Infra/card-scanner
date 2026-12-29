import { beforeEach, describe, expect, it, vi } from "vitest";
import { setSession } from "../helpers/session";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/prisma";
import { GET } from "@/app/api/contacts/route";

const get = (qs: string) =>
  GET(new NextRequest(new URL(`/api/contacts?${qs}`, "http://localhost")));

const calls = () =>
  vi.mocked(prisma.$queryRaw).mock.calls.map((c) => c[0] as unknown as { sql: string; values: unknown[] });

beforeEach(() => vi.mocked(prisma.$queryRaw).mockClear());

// Every contact, scan and map route needs a session.
beforeEach(async () => {
  await setSession();
});

describe("GET /api/contacts", () => {
  it("clamps page and pageSize", async () => {
    const body = await (await get("page=-3&pageSize=9999")).json();

    expect(body).toMatchObject({ page: 1, pageSize: 200 });
    expect((await (await get("pageSize=0")).json()).pageSize).toBe(25);
  });

  it("always restricts to active contacts", async () => {
    await get("");

    expect(calls().length).toBe(7);
    for (const c of calls()) expect(c.sql).toContain(`"status" = 'active'`);
  });

  it("passes q as an escaped parameter, never as SQL text", async () => {
    await get("q=50%25");

    for (const c of calls()) {
      expect(c.sql).not.toContain("50");
      expect(c.values).toContain("%50\\%%");
    }
  });

  it("includes each contact's locations, primary first, with only map-facing columns", async () => {
    await get("");

    const args = vi.mocked(prisma.contact.findMany).mock.calls.at(-1)?.[0] as unknown as {
      include: { companyLocations: { select: Record<string, boolean>; orderBy: unknown } };
    };
    const { select, orderBy } = args.include.companyLocations;

    expect(orderBy).toEqual([{ is_primary: "desc" }, { found_count: "desc" }]);
    expect(select).toMatchObject({ city: true, state: true, latitude: true, longitude: true, is_primary: true });
    // Evidence and provenance stay server-side.
    expect(select).not.toHaveProperty("source_url");
    expect(select).not.toHaveProperty("source_urls");
    expect(select).not.toHaveProperty("evidence_saved");
  });
});
