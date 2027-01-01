// The check before a card is saved: what the reader found, which fields look doubtful, and what
// differs from the same person's earlier card. Pure, shared by the scan route and the review window.
import type { CardData } from "@/types/card";

const TEXT_FIELDS = ["fullName", "jobTitle", "company", "website", "address", "companyLocation", "linkedin", "rawNotes"] as const;
const LIST_FIELDS = ["mobileNumbers", "telephoneNumbers", "emails", "faxNumbers"] as const;

/** A read card; the fax numbers are kept apart and go into the notes. */
export type ReadCard = CardData & { faxNumbers?: string[]; unsure?: string[] };

export interface JobChange {
  field: "jobTitle" | "company";
  old: string;
  new: string;
}

/** The person already in the directory, with what the new card says differently. */
export interface KnownPerson {
  id: string;
  fullName: string | null;
  changes: JobChange[];
}

export interface CardCheck {
  doubtful: string[];
  known: KnownPerson | null;
}

/** Where and by whom the person was met; chosen once for a whole batch. */
export interface Met {
  event: string;
  date: string;
  by: string;
  forCompany: string;
}

export const GROUP_COMPANIES = ["Laser", "GMD", "UIC", "Ceebuild", "Dailmer"];

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** A card sent back by the review window: known fields only, trimmed, no empty entries. */
export function cleanCard(raw: unknown): ReadCard {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scalars = Object.fromEntries(TEXT_FIELDS.map((f) => [f, text(r[f], f === "rawNotes" ? 4000 : 500)]));
  const lists = Object.fromEntries(
    LIST_FIELDS.map((f) => [f, [...new Set((Array.isArray(r[f]) ? (r[f] as unknown[]) : []).map((v) => text(v, 200)).filter((v): v is string => !!v))].slice(0, 20)])
  );
  return { ...scalars, ...lists, otherSocials: [] } as unknown as ReadCard;
}

/** Worth keeping: a person, a company, or a way to reach them. */
export const hasContent = (c: CardData): boolean =>
  !!(c.fullName?.trim() || c.company?.trim() || c.emails?.length || c.mobileNumbers?.length || c.telephoneNumbers?.length);

/** Still to be completed by hand: no person or no company. */
export const toComplete = (c: Pick<CardData, "fullName" | "company">): boolean => !c.fullName?.trim() || !c.company?.trim();

const digits = (v: string) => v.replace(/\D/g, "");

/** Fields to look at before saving: empty name or company, odd emails and numbers, and what the reader was unsure of. */
export function doubtfulFields(c: ReadCard): string[] {
  const out = new Set<string>((c.unsure ?? []).filter((f) => [...TEXT_FIELDS, ...LIST_FIELDS].includes(f as never)));
  if (!c.fullName?.trim()) out.add("fullName");
  if (!c.company?.trim()) out.add("company");
  if (c.emails?.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) out.add("emails");
  for (const f of ["mobileNumbers", "telephoneNumbers"] as const) {
    if (c[f]?.some((n) => digits(n).length < (f === "mobileNumbers" ? 10 : 6) || digits(n).length > 15)) out.add(f);
  }
  return [...out];
}

// "Laser Power Ltd." and "LASER POWER LIMITED" are one company, not a change of job.
const plain = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .replace(/\b(private|pvt|limited|ltd|llp|inc|co|company)\b/g, " ")
    .replace(/\s+/g, "");

/** What the new card says differently about the job of a known person. */
export function jobChanges(known: Pick<CardData, "jobTitle" | "company">, card: Pick<CardData, "jobTitle" | "company">): JobChange[] {
  return (["company", "jobTitle"] as const).flatMap((field) => {
    const old = known[field]?.trim(), next = card[field]?.trim();
    return old && next && plain(old) !== plain(next) ? [{ field, old, new: next }] : [];
  });
}

export function metLine(met: Partial<Met> | null | undefined): string | null {
  const m = Object.fromEntries(Object.entries(met ?? {}).map(([k, v]) => [k, text(v, 120)])) as Record<keyof Met, string | null>;
  const parts = [m.event && `at ${m.event}`, m.date && `on ${m.date}`, m.by && `by ${m.by}`, m.forCompany && `for ${m.forCompany}`].filter(Boolean);
  return parts.length ? `Met ${parts.join(", ")}` : null;
}

/** Notes with the new lines added once each; what is there already stays. */
export function addNotes(notes: string | null | undefined, lines: (string | null | undefined)[]): string | null {
  const out = (notes ?? "").trim() ? [(notes ?? "").trim()] : [];
  for (const line of lines) {
    const l = line?.trim();
    if (l && !out.some((o) => o.includes(l))) out.push(l);
  }
  return out.length ? out.join("\n") : null;
}

export const faxLine = (numbers: string[] | undefined): string | null => (numbers?.length ? `Fax: ${numbers.join(", ")}` : null);
