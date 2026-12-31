// Small, framework-free helpers shared by the directory and the profile page.

import { deriveStateCountry } from "@/lib/location";
import { personKey } from "@/lib/samePerson";

type VCardInput = {
  fullName: string | null;
  company: string | null;
  jobTitle: string | null;
  mobileNumbers?: string[];
  telephoneNumbers?: string[];
  emails?: string[];
  website: string | null;
  address: string | null;
};

export function initials(name: string | null): string {
  return (name ?? "")
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function toVCard(c: VCardInput): string {
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    c.fullName ? `FN:${c.fullName}` : "",
    c.company ? `ORG:${c.company}` : "",
    c.jobTitle ? `TITLE:${c.jobTitle}` : "",
    ...(c.mobileNumbers ?? []).map((p) => `TEL;TYPE=CELL:${p}`),
    ...(c.telephoneNumbers ?? []).map((p) => `TEL;TYPE=WORK:${p}`),
    ...(c.emails ?? []).map((e) => `EMAIL:${e}`),
    c.website ? `URL:${c.website}` : "",
    c.address ? `ADR;TYPE=WORK:;;${c.address.replace(/\n/g, " ")}` : "",
    "END:VCARD",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Browser-only: triggers a .vcf download. */
export function downloadVCard(c: VCardInput) {
  const url = URL.createObjectURL(new Blob([toVCard(c)], { type: "text/vcard" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${c.fullName ?? c.company ?? "contact"}.vcf`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Normalises a bare domain to a clickable URL. */
export const toHref = (url: string) => (/^https?:\/\//.test(url) ? url : `https://${url}`);

/** Strips protocol and trailing slash for display. */
export const bareUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** wa.me link from a phone number, or null if it has too few digits. */
export function whatsappHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? `https://wa.me/${digits}` : null;
}

type LocationLabelInput = {
  companyLocation?: string | null;
  address?: string | null;
  companyLocations?: {
    city: string | null;
    state: string | null;
    country: string | null;
    is_primary: boolean;
    status: string;
    precision: string;
  }[];
};

/**
 * What the directory shows in its Location column: the primary worker-found
 * location as "City, State" (country when there is no state), else the first
 * location, else the card's own free text. `extra` counts the other locations
 * for a "+N" badge; `detail` is the status and precision, for a tooltip.
 */
export function primaryLocationLabel(c: LocationLabelInput): {
  label: string | null;
  extra: number;
  detail: string | null;
} {
  const locs = c.companyLocations ?? [];
  const shown = locs.find((l) => l.is_primary) ?? locs[0];
  if (shown) {
    const parts = [shown.city, shown.state || shown.country]
      .map((p) => p?.trim())
      .filter((p): p is string => !!p);
    if (parts.length) {
      return {
        label: parts.join(", "),
        extra: locs.length - 1,
        detail: `${shown.status === "VERIFIED" ? "Verified" : "Approximate"} · ${shown.precision.toLowerCase()} precision`,
      };
    }
  }
  const text = (c.companyLocation || c.address || "").trim();
  return { label: text || null, extra: Math.max(locs.length - (shown ? 1 : 0), 0), detail: null };
}

/** Label for empty values in directory filters. */
export const BLANK = "(Blank)";

type KeyFields = {
  emails?: string[] | null;
  mobileNumbers?: string[] | null;
  telephoneNumbers?: string[] | null;
  fullName?: string | null;
  company?: string | null;
};

/**
 * Identity key: email, else phone, each with the person's name; else name|company.
 * The name is part of it because colleagues share an office phone or a common email.
 * The newest row per key stays active. Null for an empty row so blanks never collapse together.
 */
export function dedupeKey(c: KeyFields): string | null {
  const email = (c.emails && c.emails[0]) || "";
  const phone = (c.mobileNumbers && c.mobileNumbers[0]) || (c.telephoneNumbers && c.telephoneNumbers[0]) || "";
  const nameCompany = `${c.fullName || ""}|${c.company || ""}`;
  const person = personKey(c.fullName);
  const who = person && `|${person}`;
  if (email) return `email:${email.toLowerCase()}${who}`;
  if (phone) return `phone:${phone.replace(/\s|\+|-/g, "")}${who}`;
  if (nameCompany === "|") return null;
  return `namecomp:${nameCompany.toLowerCase()}`;
}

/** Columns derived from card fields: state, country and dedupeKey. */
export function contactDerivedFields(c: KeyFields & { address?: string | null; companyLocation?: string | null }) {
  const { state, country } = deriveStateCountry({ companyLocation: c.companyLocation, address: c.address });
  return { state, country, dedupeKey: dedupeKey(c) };
}
