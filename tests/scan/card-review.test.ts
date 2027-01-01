import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import * as XLSX from "xlsx";

import { setSession } from "../helpers/session";
import { POST } from "@/app/api/scan/route";
import { addNotes, cleanCard, doubtfulFields, jobChanges, metLine, type ReadCard } from "@/lib/cardReview";
import { extractCardFromImage } from "@/lib/extractCard";
import { prisma } from "@/lib/prisma";
import { buildOriginalImageKey, uploadOriginalImage } from "@/lib/s3";

vi.mock("@/lib/extractCard", () => ({ extractCardFromImage: vi.fn(), extractCardFromImages: vi.fn() }));

const CARD: ReadCard = {
  fullName: "Ada Lovelace", jobTitle: "Director", company: "New Engines Ltd", mobileNumbers: ["+919999999999"], telephoneNumbers: [],
  faxNumbers: ["033 2222 3333"], emails: ["ada@example.com"], website: null, address: null, companyLocation: null, linkedin: null,
  otherSocials: [], rawNotes: null, unsure: ["jobTitle"],
};
const KNOWN = {
  id: "c1", fullName: "Ada Lovelace", jobTitle: "Manager", company: "Old Engines", mobileNumbers: ["+919999999999"], telephoneNumbers: [],
  emails: ["ada@example.com"], rawNotes: "Likes copper", originalImageUrl: "x", originalBackImageUrl: "y",
};

const send = async (extra: Record<string, string>) => {
  const form = new FormData();
  form.append("images", new File([new Uint8Array([1])], "a.png", { type: "image/png" }));
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  const res = await POST(new NextRequest("http://localhost/api/scan", { method: "POST", body: form } as never));
  return { status: res.status, json: await res.json() };
};
const written = (fn: unknown) => (fn as { mock: { calls: [{ data: Record<string, unknown> }][] } }).mock.calls.at(-1)![0].data;

beforeEach(async () => {
  await setSession();
  vi.mocked(extractCardFromImage).mockResolvedValue(CARD);
  vi.mocked(buildOriginalImageKey).mockReturnValue("k");
  vi.mocked(uploadOriginalImage).mockResolvedValue(undefined);
  vi.mocked(prisma.contact.findMany).mockResolvedValue([]);
  vi.mocked(prisma.contact.create).mockResolvedValue({ id: "new" } as never);
  vi.mocked(prisma.contact.update).mockResolvedValue({ id: "c1" } as never);
});
afterEach(() => vi.clearAllMocks());

describe("a card is checked before it is saved", () => {
  it("reading saves nothing and says what is doubtful and what changed", async () => {
    vi.mocked(prisma.contact.findMany).mockResolvedValue([KNOWN] as never);
    const { json } = await send({ step: "read" });
    expect(json.check).toEqual({
      doubtful: ["jobTitle"],
      known: { id: "c1", fullName: "Ada Lovelace", changes: [{ field: "company", old: "Old Engines", new: "New Engines Ltd" }, { field: "jobTitle", old: "Manager", new: "Director" }] },
    });
    expect(prisma.contact.create).not.toHaveBeenCalled();
    expect(prisma.contact.update).not.toHaveBeenCalled();
    expect(uploadOriginalImage).not.toHaveBeenCalled();
  });

  it("saves the corrected card without reading it again, fax and meeting in the notes", async () => {
    const { json } = await send({ card: JSON.stringify({ ...CARD, fullName: "Ada King" }), met: JSON.stringify({ event: "ELECRAMA 2027", date: "2027-01-30", by: "Puja", forCompany: "GMD" }) });
    expect(json.success).toBe(true);
    expect(extractCardFromImage).not.toHaveBeenCalled();
    expect(written(prisma.contact.create)).toMatchObject({
      fullName: "Ada King", telephoneNumbers: [], rawNotes: "Fax: 033 2222 3333\nMet at ELECRAMA 2027, on 2027-01-30, by Puja, for GMD",
    });
  });

  it("replaces only the job a person chose, and only on that contact; notes stay", async () => {
    vi.mocked(prisma.contact.findMany).mockResolvedValue([KNOWN] as never);
    await send({ card: JSON.stringify(CARD), known: "c1", replace: "company" });
    const data = written(prisma.contact.update);
    expect(data).toMatchObject({ company: "New Engines Ltd", rawNotes: "Likes copper\nFax: 033 2222 3333" });
    expect(data).not.toHaveProperty("jobTitle");
    await send({ card: JSON.stringify(CARD), known: "someone-else", replace: "company" });
    expect(written(prisma.contact.update)).not.toHaveProperty("company");
  });

  it("keeps a card without a name, and never gives it to a colleague with the same phone", async () => {
    vi.mocked(prisma.contact.findMany).mockResolvedValue([KNOWN] as never);
    const { json } = await send({ card: JSON.stringify({ ...CARD, fullName: "" }) });
    expect(json.alreadyExists).toBeUndefined();
    expect(written(prisma.contact.create)).toMatchObject({ fullName: null, company: "New Engines Ltd" });
  });

  it("refuses an empty card and a broken one", async () => {
    expect((await send({ card: "{}" })).status).toBe(400);
    expect((await send({ card: "{" })).status).toBe(400);
  });
});

it("a spreadsheet keeps rows without a company and counts those that name nobody", async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Name", "Company", "Fax", "City"], ["Ada", "", "123456", ""], ["", "", "", "Delhi"], ["", "", "", ""]]), "S");
  const form = new FormData();
  form.append("file", new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], "a.xlsx"));
  const json = await (await POST(new NextRequest("http://localhost/api/scan", { method: "POST", body: form } as never))).json();
  expect(json).toMatchObject({ leftOut: 1 });
  expect(json.data).toHaveLength(1);
  expect(written(prisma.contact.create)).toMatchObject({ fullName: "Ada", company: null, rawNotes: "Fax: 123456" });
});

describe("rules of the check", () => {
  it("marks empty and odd values", () => {
    expect(doubtfulFields({ ...CARD, unsure: ["nonsense"], company: null, emails: ["ada@"], mobileNumbers: ["123"] }).sort()).toEqual(["company", "emails", "mobileNumbers"]);
    expect(doubtfulFields({ ...CARD, unsure: [] })).toEqual([]);
  });
  it("does not call a spelling of the same company a change", () => {
    expect(jobChanges({ company: "LASER POWER LTD.", jobTitle: null }, { company: "Laser Power Limited", jobTitle: "GM" })).toEqual([]);
  });
  it("cleans what is sent and adds each note once", () => {
    expect(cleanCard({ fullName: " A ", status: "inactive", emails: ["a", "a", 3, ""] })).toMatchObject({ fullName: "A", emails: ["a"] });
    expect(cleanCard({ status: "inactive" })).not.toHaveProperty("status");
    expect(addNotes("x\nMet at Y", ["Met at Y", null, "z"])).toBe("x\nMet at Y\nz");
    expect(metLine({ event: " " })).toBeNull();
  });
});
