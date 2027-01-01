import { NextRequest, NextResponse, after } from "next/server";
import { extractCardFromImage, extractCardFromImages, type CardImage } from "@/lib/extractCard";
import type { ScanResponse } from "@/types/card";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import { requireApiSession } from "@/lib/permissions";
import {
  publishContactEnrichment,
  publishResearchTask,
} from "@/lib/queue/contactEnrichment";
import { processContactById } from "@/lib/contactPipeline";
import { resolveLocationCoords } from "@/lib/location";
import { MAX_CARD_PHOTOS } from "@/lib/scan";
import {
  buildOriginalImageKey,
  buildOriginalImageUrl,
  deleteOriginalImage,
  uploadOriginalImage,
} from "@/lib/s3";
import { contactDerivedFields, dedupeKey } from "@/lib/contact";
import { personKey, samePerson } from "@/lib/samePerson";
import { addNotes, cleanCard, doubtfulFields, faxLine, hasContent, jobChanges, metLine, type ReadCard } from "@/lib/cardReview";
import * as XLSX from "xlsx";

async function preCacheLocation(locationText?: string | null) {
  if (!locationText) return;
  const query = locationText.trim().toLowerCase();
  if (!query) return;
  try {
    const existing = await prisma.locationCache.findUnique({ where: { query } });
    if (!existing) {
      const coords = await resolveLocationCoords({
        companyLocation: locationText,
        address: locationText,
      });
      await prisma.locationCache.upsert({
        where: { query },
        create: {
          query,
          normalizedQuery: query.replace(/\s+/g, " ").trim().toLowerCase(),
          latitude: coords ? coords[0] : null,
          longitude: coords ? coords[1] : null,
          resolved: true,
        },
        update: {},
      });
    }
  } catch (err) {
    console.error("[preCacheLocation] Error:", err);
  }
}

export const runtime = "nodejs";
export const maxDuration = 60;

const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

const MAX_BYTES = 8 * 1024 * 1024; // 8MB

function isSpreadsheet(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    name.endsWith(".csv") ||
    name.endsWith(".xlsx") ||
    name.endsWith(".xls") ||
    file.type === "text/csv" ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

// Header aliases -> Contact field. Matching is case/space/punctuation
// insensitive; scalars take the first matching column, arrays collect all.
const FIELD_ALIASES: Record<string, string[]> = {
  fullName: ["name", "full name", "fullname", "contact", "contact name", "person"],
  jobTitle: ["job title", "title", "designation", "position", "role"],
  company: ["company", "company name", "organisation", "organization", "employer", "business", "firm"],
  emails: ["email", "email id", "email address", "emailid", "e-mail", "mail"],
  mobileNumbers: ["mobile", "mobile no", "mobile number", "mobile no.", "cell", "mobile phone"],
  telephoneNumbers: ["telephone", "phone", "office phone", "tel", "landline", "direct"],
  website: ["website", "web", "url", "site", "web site"],
  address: ["address", "street", "postal address"],
  companyLocation: ["location", "city", "state", "company location", "place"],
  linkedin: ["linkedin", "linkedin url", "linkedin profile"],
  faxNumbers: ["fax", "fax no", "fax number"],
};

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();
}

function mapHeader(field: string): string[] {
  return (FIELD_ALIASES[field] ?? []).map(normalizeHeader);
}

function headerToField(headers: string[]): Map<number, string> {
  const fieldByCol = new Map<number, string>();
  const used = new Set<string>();

  for (let i = 0; i < headers.length; i++) {
    const normalized = normalizeHeader(headers[i]);
    if (!normalized) continue;

    let matched: string | null = null;
    for (const field of Object.keys(FIELD_ALIASES)) {
      if (used.has(field)) continue;
      if (mapHeader(field).includes(normalized)) {
        matched = field;
        break;
      }
    }
    // Also allow a header to equal any alias exactly.
    if (!matched) {
      for (const field of Object.keys(FIELD_ALIASES)) {
        if (used.has(field)) continue;
        if (mapHeader(field).some((a) => a === normalized)) {
          matched = field;
          break;
        }
      }
    }

    if (matched) {
      fieldByCol.set(i, matched);
      used.add(matched);
    }
  }

  return fieldByCol;
}

function cellValue(row: any[], i: number): string {
  const v = row[i];
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

/**
 * New-contact event. Runs after the response is sent so a slow cleanup/LLM
 * pass never blocks the scan. Processes one contact at a time.
 */
async function runNewContactCleanup(ids: string[]) {
  // Bound the expensive name/job/company LLM pass on large spreadsheet imports.
  // Deterministic cleaning still runs for every row.
  const maxLlmRows = Number(process.env.CONTACT_CLEANUP_LLM_MAX ?? 25);
  let llmBudget = Number.isFinite(maxLlmRows) && maxLlmRows >= 0 ? maxLlmRows : 25;

  for (const id of ids) {
    try {
      const result = await processContactById(id, { llm: llmBudget > 0 });
      if (result.llmUsed) llmBudget -= 1;
      if (result.contact) {
        await publishContactEnrichment(result.contact);
      }
    } catch (err) {
      console.error(`[Scan] Post-create cleanup failed for contactId=${id}:`, err);
    }
  }
}

function scheduleNewContactCleanup(ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;

  try {
    after(() => runNewContactCleanup(unique));
  } catch {
    // outside a request scope (unit tests): run detached instead of failing
    void runNewContactCleanup(unique);
  }
}

export async function GET() {
  const denied = await requireApiSession();
  if (denied) return denied;

  return NextResponse.json({
    status: "ok",
    apiKeyPresent: !!process.env.OPENAI_API_KEY,
  });
}

// The object goes up before the row goes in, so a storage failure can never
// leave a contact whose image does not exist. Only the key is stored: a public
// URL would need a public bucket and a presigned one expires.
async function storeOriginalImage(
  file: File
): Promise<{ key: string; url: string }> {
  const key = buildOriginalImageKey(file.type, file.name);

  await uploadOriginalImage(key, Buffer.from(await file.arrayBuffer()), file.type);

  return { key, url: buildOriginalImageUrl(key) };
}

// The upload failed, so there is nothing to write and nothing to compensate.
// The message is fixed: an SDK error can name the bucket and the key, and this
// route answers anonymous callers.
function imageStorageFailed() {
  return NextResponse.json(
    {
      success: false,
      error: "Could not store the uploaded image. Please try again.",
    },
    { status: 500 }
  );
}

async function deleteUploadedImages(keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await deleteOriginalImage(key);
    } catch (cleanupErr) {
      console.error(`[Scan] Failed to clean up object ${key}:`, cleanupErr);
    }
  }
}

/**
 * Runs `write` and, if the database rejects it, drops the objects we just
 * uploaded so the bucket does not accumulate unreferenced cards. The cleanup
 * is best-effort — the database error is the one worth reporting, so a failed
 * delete is logged and swallowed rather than replacing it.
 */
async function persistWithImageCleanup<T>(
  imageKeys: string[],
  write: () => Promise<T>
): Promise<T> {
  try {
    return await write();
  } catch (err) {
    for (const imageKey of imageKeys) {
      try {
        await deleteOriginalImage(imageKey);
      } catch (cleanupErr) {
        console.error(`[Scan] Failed to clean up object ${imageKey}:`, cleanupErr);
      }
    }

    throw err;
  }
}

function parseObject(value: FormDataEntryValue | null): Record<string, string> | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

type MatchClause = Prisma.ContactWhereInput;

/**
 * The active contact that is this very person. The clauses find everyone who
 * shares an email or a number, colleagues included; the name then decides.
 */
async function findSamePerson(clauses: MatchClause[], fullName: string | null) {
  if (!clauses.length) return null;
  const sharing = await prisma.contact.findMany({
    where: { status: "active", OR: clauses },
    orderBy: { createdAt: "desc" },
  });
  const same = sharing.find((c) => personKey(c.fullName) === personKey(fullName));
  // A card without a name could be any of the colleagues: only its own earlier scan counts.
  if (!personKey(fullName)) return same ?? null;
  return (
    same ??
    sharing.find((c) => c.fullName && samePerson(c.fullName, fullName)) ??
    sharing.find((c) => samePerson(c.fullName, fullName)) ??
    null
  );
}

/** What the card and the contact share, in words for the user. */
function matchedOn(
  card: { fullName: string | null; company: string | null; emails?: string[]; mobileNumbers?: string[]; telephoneNumbers?: string[] },
  contact: { emails: string[]; mobileNumbers: string[]; telephoneNumbers: string[] }
): string {
  const digits = (n: string) => String(n).replace(/[^+0-9]/g, "");
  const emails = new Set(contact.emails.map((e) => String(e).toLowerCase()));
  const numbers = new Set([...contact.mobileNumbers, ...contact.telephoneNumbers].map(digits));
  const email = (card.emails ?? []).find((e) => emails.has(String(e).toLowerCase()));
  if (email) return `email (${email})`;
  const phone = [...(card.mobileNumbers ?? []), ...(card.telephoneNumbers ?? [])].find((n) => digits(n) && numbers.has(digits(n)));
  if (phone) return `phone (${phone})`;
  return `name+company (${card.fullName} / ${card.company})`;
}

export async function POST(req: NextRequest) {
  const denied = await requireApiSession();
  if (denied) return denied;

  // Public by decision: anonymous visitors may scan. See PUBLIC_API_PATHS in
  // lib/permissions.ts. The 8 MB cap and the MIME allowlist further down are
  // now the only thing between an unauthenticated caller and a billable OpenAI
  // vision call, so they are load-bearing rather than cosmetic.
  try {
    const formData = await req.formData();
    const maybeImages = formData.getAll("images").filter((value): value is File => value instanceof File);
    const maybeImage = formData.get("image");
    const maybeFile = formData.get("file");

    // `images` is the two-photo contract. `image` and `file` remain accepted so
    // older clients and single-photo callers keep working.
    const photos = maybeImages.length
      ? maybeImages
      : [
          maybeImage instanceof File ? maybeImage : null,
          maybeFile instanceof File && maybeFile.type.startsWith("image/") ? maybeFile : null,
        ].filter((value): value is File => value !== null);

    const spreadsheet =
      photos.length === 0 && maybeFile instanceof File && isSpreadsheet(maybeFile)
        ? maybeFile
        : null;

    if (photos.length === 0 && !spreadsheet) {
      if (maybeFile instanceof File) {
        return NextResponse.json(
          {
            success: false,
            error: "Unsupported file type. Upload a business card image (JPEG, PNG, WebP).",
          },
          { status: 415 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          error: "No file was received.",
        },
        { status: 400 }
      );
    }

    if (photos.length > MAX_CARD_PHOTOS) {
      return NextResponse.json(
        {
          success: false,
          error: `Scan at most ${MAX_CARD_PHOTOS} photos at a time.`,
        },
        { status: 400 }
      );
    }

    // Spreadsheet import path (CSV/XLSX/XLS)
    if (spreadsheet) {
      const buffer = Buffer.from(await spreadsheet.arrayBuffer());
      const workbook = XLSX.read(buffer, { type: "buffer" });
      const created: any[] = [];
      const createdIds: string[] = [];
      const duplicates: any[] = [];
      let leftOut = 0;

      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        const rows: any[] = XLSX.utils.sheet_to_json(sheet, {
          header: 1,
          defval: null,
        });

        const headers: string[] = (rows.shift() || []).map(
          (h: any, i: number) => {
            if (
              h === null ||
              h === undefined ||
              String(h).trim() === ""
            ) {
              return `column_${i + 1}`;
            }
            return String(h);
          }
        );

        // Map which columns map to which Contact field.
        const fieldByCol = headerToField(headers);

        for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
          const row = rows[rowIndex];
          const scalar: Record<string, string | null> = {
            fullName: null,
            jobTitle: null,
            company: null,
            website: null,
            address: null,
            companyLocation: null,
            linkedin: null,
          };
          const arrays: Record<string, Set<string>> = {
            emails: new Set(),
            mobileNumbers: new Set(),
            telephoneNumbers: new Set(),
            faxNumbers: new Set(),
          };

          for (const [colIndex, field] of fieldByCol.entries()) {
            const value = cellValue(row, colIndex);
            if (!value) continue;

            if (field in arrays) {
              arrays[field].add(value);
            } else if (!scalar[field]) {
              scalar[field] = value;
            }
          }

          const notes = faxLine(Array.from(arrays.faxNumbers));
          const contactData = {
            fullName: scalar.fullName,
            jobTitle: scalar.jobTitle,
            company: scalar.company,
            mobileNumbers: Array.from(arrays.mobileNumbers),
            telephoneNumbers: Array.from(arrays.telephoneNumbers),
            emails: Array.from(arrays.emails).map((e) => e.toLowerCase()),
            website: scalar.website,
            address: scalar.address,
            companyLocation: scalar.companyLocation,
            linkedin: scalar.linkedin,
            ...(notes && { rawNotes: notes }),
          };

          // A row with only a name or only a company is kept, to be completed. One that names
          // nobody is left out and counted; a fully empty row is not a row.
          if (!hasContent({ ...contactData, otherSocials: [], rawNotes: null })) {
            if (row.some((v: unknown) => v !== null && String(v).trim())) leftOut += 1;
            continue;
          }

          const orClauses: MatchClause[] = [];
          for (const e of contactData.emails) orClauses.push({ emails: { has: e } });
          for (const m of contactData.mobileNumbers) orClauses.push({ mobileNumbers: { has: m } });
          for (const t of contactData.telephoneNumbers) orClauses.push({ telephoneNumbers: { has: t } });
          if (contactData.fullName && contactData.company) {
            orClauses.push({
              AND: [
                { fullName: contactData.fullName },
                { company: contactData.company },
              ],
            });
          }

          const key = dedupeKey(contactData);
          if (key) orClauses.push({ dedupeKey: key });

          const exists = await findSamePerson(orClauses, contactData.fullName);

          if (!exists) {
            const createdContact = await prisma.contact.create({
              data: { ...contactData, ...contactDerivedFields(contactData) },
            });
            console.log(`[Scan] Created contact from spreadsheet: ${createdContact.id}`);
            preCacheLocation(createdContact.companyLocation || createdContact.address);
            createdIds.push(createdContact.id);
            created.push(createdContact);
          } else {
            // Track the duplicate for the user.
            const matchedBy = matchedOn(contactData, exists);

            duplicates.push({
              row: rowIndex,
              fullName: contactData.fullName,
              company: contactData.company,
              matchedBy,
              existingId: exists.id,
            });
          }
        }
       

      }
      console.log(`[Scan] Duplicate found : ${duplicates.length}`);
      scheduleNewContactCleanup(createdIds);
      return NextResponse.json({
        success: true,
        data: created,
        duplicates,
        leftOut,
      });
    }

    for (const photo of photos) {
      if (!photo.type || !ALLOWED_IMAGE_TYPES.includes(photo.type)) {
        return NextResponse.json(
          {
            success: false,
            error: "Unsupported file type. Upload a business card image (JPEG, PNG, WebP).",
          },
          { status: 415 }
        );
      }

      if (photo.size > MAX_BYTES) {
        return NextResponse.json(
          {
            success: false,
            error: "Image is too large. Please upload a file under 8MB.",
          },
          { status: 413 }
        );
      }
    }

    // step "read": read the photos and answer, save nothing. step "check": compare a corrected card
    // again. A `card` without a step is one a person has checked: it is saved as sent, not read again.
    const step = formData.get("step");
    const sentCard = formData.get("card");
    let data: ReadCard;

    if (typeof sentCard === "string") {
      try {
        data = cleanCard(JSON.parse(sentCard));
      } catch {
        return NextResponse.json({ success: false, error: "The card details could not be read." }, { status: 400 });
      }
    } else {
      const cardImages: CardImage[] = [];

      for (const photo of photos) {
        const arrayBuffer = await photo.arrayBuffer();
        cardImages.push({
          base64: Buffer.from(arrayBuffer).toString("base64"),
          mediaType: photo.type,
        });
      }

      data =
        cardImages.length === 1
          ? await extractCardFromImage(cardImages[0].base64, cardImages[0].mediaType)
          : await extractCardFromImages(cardImages);
    }

    // While reading, an unreadable card still goes to the review window, where it can be typed in.
    if (step !== "read" && !hasContent(data)) {
      return NextResponse.json(
        {
          success: false,
          error: "Nothing to save. Give at least a name, a company, a phone or an email.",
        },
        { status: 400 }
      );
    }

    // Avoid duplicates: check existing contacts by emails / phones / name+company
    const emailCandidates = (data.emails ?? []).map((e) => String(e).toLowerCase());
    const mobileCandidates = (data.mobileNumbers ?? []).map((m) => String(m).replace(/[^+0-9]/g, ""));
    const telCandidates = (data.telephoneNumbers ?? []).map((t) => String(t).replace(/[^+0-9]/g, ""));

    const orClauses: MatchClause[] = [];
    for (const e of emailCandidates) orClauses.push({ emails: { has: e } });
    for (const m of mobileCandidates) orClauses.push({ mobileNumbers: { has: m } });
    for (const t of telCandidates) orClauses.push({ telephoneNumbers: { has: t } });
    if (data.fullName && data.company) orClauses.push({ AND: [{ fullName: data.fullName }, { company: data.company }] });

    const key = dedupeKey({ ...data, emails: emailCandidates, mobileNumbers: mobileCandidates, telephoneNumbers: telCandidates });
    if (key) orClauses.push({ dedupeKey: key });

    const existing = await findSamePerson(orClauses, data.fullName);

    if (step === "read" || step === "check") {
      return NextResponse.json({
        success: true,
        data,
        check: {
          doubtful: doubtfulFields(data),
          known: existing && { id: existing.id, fullName: existing.fullName, changes: jobChanges(existing, data) },
        },
      });
    }

    const noteLines = [data.rawNotes, faxLine(data.faxNumbers), metLine(parseObject(formData.get("met")))];

    if (!existing) {
      // No match — create new record
      const stored: { key: string; url: string }[] = [];

      try {
        for (const photo of photos) {
          stored.push(await storeOriginalImage(photo));
        }
      } catch (uploadErr) {
        console.error("[Scan] Failed to upload the scanned image:", uploadErr);
        await deleteUploadedImages(stored.map((image) => image.key));
        return imageStorageFailed();
      }

      if (stored.length !== photos.length) {
        await deleteUploadedImages(stored.map((image) => image.key));
        return imageStorageFailed();
      }

      const created = await persistWithImageCleanup(stored.map((image) => image.key), () =>
        prisma.contact.create({
          data: {
            fullName: data.fullName,
            jobTitle: data.jobTitle,
            company: data.company,

            mobileNumbers: data.mobileNumbers ?? [],
            telephoneNumbers: data.telephoneNumbers ?? [],

            emails: (data.emails ?? []).map((e) => String(e).toLowerCase()),

            website: data.website,
            address: data.address,
            companyLocation: data.companyLocation,

            linkedin: data.linkedin,

            rawNotes: addNotes(null, noteLines),

            originalImageUrl: stored[0]?.url ?? null,
            originalBackImageUrl: stored[1]?.url ?? null,

            ...contactDerivedFields({
              ...data,
              emails: (data.emails ?? []).map((e) => String(e).toLowerCase()),
              mobileNumbers: data.mobileNumbers ?? [],
              telephoneNumbers: data.telephoneNumbers ?? [],
            }),
          },
        })
      );

      preCacheLocation(created.companyLocation || created.address);
      scheduleNewContactCleanup([created.id]);
      return NextResponse.json({ success: true, data: created });
    }

    // If found, determine whether there is any new information to merge
    const existingEmails = new Set((existing.emails ?? []).map((e) => String(e).toLowerCase()));
    const matchedBy = matchedOn(data, existing);
    const existingMobiles = new Set((existing.mobileNumbers ?? []).map((m) => String(m).replace(/[^+0-9]/g, "")));
    const existingTels = new Set((existing.telephoneNumbers ?? []).map((t) => String(t).replace(/[^+0-9]/g, "")));

    const newEmails = (data.emails ?? []).filter((e) => !existingEmails.has(String(e).toLowerCase()));
    const newMobiles = (data.mobileNumbers ?? []).filter((m) => !existingMobiles.has(String(m).replace(/[^+0-9]/g, "")));
    const newTels = (data.telephoneNumbers ?? []).filter((t) => !existingTels.has(String(t).replace(/[^+0-9]/g, "")));

    const fieldsToUpdate: any = {};

    if (newEmails.length > 0) fieldsToUpdate.emails = Array.from(new Set([...(existing.emails ?? []).map(String), ...newEmails.map(String).map((s) => s.toLowerCase())]));
    if (newMobiles.length > 0) fieldsToUpdate.mobileNumbers = Array.from(new Set([...(existing.mobileNumbers ?? []).map(String), ...newMobiles.map(String)]));
    if (newTels.length > 0) fieldsToUpdate.telephoneNumbers = Array.from(new Set([...(existing.telephoneNumbers ?? []).map(String), ...newTels.map(String)]));

    // For scalar fields, update if incoming has data and existing doesn't
    if (data.jobTitle && !existing.jobTitle) fieldsToUpdate.jobTitle = data.jobTitle;
    if (data.fullName && !existing.fullName) fieldsToUpdate.fullName = data.fullName;
    if (data.company && !existing.company) fieldsToUpdate.company = data.company;
    if (data.website && !existing.website) fieldsToUpdate.website = data.website;
    if (data.address && !existing.address) fieldsToUpdate.address = data.address;
    if (data.companyLocation && !existing.companyLocation) fieldsToUpdate.companyLocation = data.companyLocation;
    if (data.linkedin && !existing.linkedin) fieldsToUpdate.linkedin = data.linkedin;

    // The new job or company takes the place of the old one only where a person said so for this contact.
    if (formData.get("known") === existing.id) {
      const replace = formData.getAll("replace");
      if (data.jobTitle && replace.includes("jobTitle")) fieldsToUpdate.jobTitle = data.jobTitle;
      if (data.company && replace.includes("company")) fieldsToUpdate.company = data.company;
    }

    // Notes only grow: each meeting and fax number is added once.
    const notes = addNotes(existing.rawNotes, noteLines);
    if (notes !== existing.rawNotes) fieldsToUpdate.rawNotes = notes;

    // A stored image is never replaced. A contact that already has a front or
    // back keeps it, so a repeat scan of the same card uploads nothing and
    // cannot overwrite the reference; a missing slot takes a new photo, which
    // makes it a genuinely new field like every other merge above.
    const missingFront = !existing.originalImageUrl;
    const missingBack = !existing.originalBackImageUrl;
    const photosToStore = missingFront
      ? photos.slice(0, missingBack ? 2 : 1)
      : missingBack && photos.length > 1
        ? [photos[1]]
        : [];

    if (
      Object.keys(fieldsToUpdate).length === 0 &&
      photosToStore.length === 0
    ) {
      // Nothing new — skip saving
      return NextResponse.json({
        success: true,
        data: existing,
        message: "duplicate_skipped",
        alreadyExists: true,
        matchedBy,
      });
    }

    const stored: { key: string; url: string }[] = [];

    try {
      for (const photo of photosToStore) {
        stored.push(await storeOriginalImage(photo));
      }
    } catch (uploadErr) {
      console.error("[Scan] Failed to upload the scanned image:", uploadErr);
      await deleteUploadedImages(stored.map((image) => image.key));
      return imageStorageFailed();
    }

    const storedKeys = stored.map((image) => image.key);

    if (missingFront && stored.length > 0) {
      fieldsToUpdate.originalImageUrl = stored.shift()!.url;
    }

    if (missingBack && stored.length > 0) {
      fieldsToUpdate.originalBackImageUrl = stored.shift()!.url;
    }

    Object.assign(fieldsToUpdate, contactDerivedFields({ ...existing, ...fieldsToUpdate }));

    const updated = await persistWithImageCleanup(storedKeys, () =>
      prisma.contact.update({ where: { id: existing.id }, data: fieldsToUpdate })
    );

    preCacheLocation(updated.companyLocation || updated.address);
    await publishResearchTask(updated);
    return NextResponse.json({
      success: true,
      data: updated,
      message: "merged",
      alreadyExists: true,
      matchedBy,
    });
  } catch (err) {
    console.error("Scan error:", err);

    const message =
      err instanceof Error
        ? err.message
        : "Something went wrong while scanning the card.";

    return NextResponse.json<ScanResponse>(
      {
        success: false,
        error: message,
      },
      {
        status: 500,
      }
    );
  }
}
