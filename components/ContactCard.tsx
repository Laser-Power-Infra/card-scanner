"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Download,
  Globe,
  Link2,
  Linkedin,
  Mail,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Phone,
} from "lucide-react";

import { initials, whatsappHref } from "@/lib/contact";
import { toComplete } from "@/lib/cardReview";
import type { CardData } from "@/types/card";
import { getDraft, setDraft } from "@/lib/draftStorage";

interface ContactCardProps {
  data: CardData;
  /** Profile page URL; the "View profile" link is hidden when absent. */
  profileHref?: string;
  /** Content of the ⋯ menu; the button is hidden when absent. */
  actions?: React.ReactNode;
  /** Edit mode: fields become inputs that auto-save to localStorage. */
  editMode?: boolean;
  /** Opens the slide-over for full edit. */
  onEdit?: () => void;
  /** Opens the profile drawer; when absent the card falls back to `profileHref`. */
  onViewProfile?: () => void;
  /** Grid mode: no inline expand; "+ N more" links to the profile. */
  compact?: boolean;
}

type Item = { key: string; icon: React.ReactNode; text: string; href?: string; external?: boolean; download?: boolean };

const STATUS_DOT: Record<string, string> = {
  DONE: "bg-accent-500",
  RUNNING: "bg-accent-400 animate-pulse",
  PARTIAL: "bg-amber-500",
  FAILED: "bg-red-500",
  PENDING: "bg-stone-300",
};

const icon = (Icon: typeof Phone) => <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />;
const bare = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const href = (url: string) => (/^https?:\/\//.test(url) ? url : `https://${url}`);

function Line({ item }: { item: Item }) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 text-sm text-stone-700">
      <span className="shrink-0 text-stone-400">{item.icon}</span>
      {item.href ? (
        <a
          href={item.href}
          {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          {...(item.download ? { download: "" } : {})}
          className="relative z-10 truncate transition-colors hover:text-accent-700 hover:underline hover:underline-offset-2"
          title={item.text}
        >
          {item.text}
        </a>
      ) : (
        <span className="relative z-10 truncate" title={item.text}>
          {item.text}
        </span>
      )}
    </li>
  );
}

export default function ContactCard({
  data,
  profileHref,
  actions,
  editMode = false,
  onEdit,
  compact = false,
  onViewProfile,
}: ContactCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const phones = [...(data.mobileNumbers ?? []), ...(data.telephoneNumbers ?? [])];
  const emails = data.emails ?? [];
  const location = data.companyLocation ?? data.address;

  const phoneItem = (p: string, i: number): Item => ({ key: `p${i}`, icon: icon(Phone), text: p, href: `tel:${p}` });
  const emailItem = (e: string, i: number): Item => ({ key: `e${i}`, icon: icon(Mail), text: e, href: `mailto:${e}` });

  const whatsapp = data.mobileNumbers?.[0] ? whatsappHref(data.mobileNumbers[0]) : null;

  const primary: Item[] = [
    ...phones.slice(0, 1).map(phoneItem),
    ...emails.slice(0, 1).map(emailItem),
    ...(location ? [{ key: "loc", icon: icon(MapPin), text: location }] : []),
  ];

  const more: Item[] = [
    ...phones.slice(1).map((p, i) => phoneItem(p, i + 1)),
    ...emails.slice(1).map((e, i) => emailItem(e, i + 1)),
    ...(data.website ? [{ key: "web", icon: icon(Globe), text: bare(data.website), href: href(data.website), external: true }] : []),
    ...(data.linkedin ? [{ key: "in", icon: icon(Linkedin), text: bare(data.linkedin), href: href(data.linkedin), external: true }] : []),
    ...(data.otherSocials ?? []).map((s, i) => ({ key: `s${i}`, icon: icon(Link2), text: `${s.label}: ${bare(s.url)}`, href: href(s.url), external: true })),
    // Location line used companyLocation, so the street address is still unseen.
    ...(data.companyLocation && data.address ? [{ key: "addr", icon: icon(MapPin), text: data.address }] : []),
    ...(data.originalImageUrl
      ? [{ key: "card", icon: icon(Download), text: "Download card", href: data.originalImageUrl, external: true, download: true }]
      : []),
    ...(data.originalBackImageUrl
      ? [{ key: "card-back", icon: icon(Download), text: "Download back", href: data.originalBackImageUrl, external: true, download: true }]
      : []),
  ];

  const visible = expanded && !compact ? [...primary, ...more] : primary;
  const status = data.enrichment?.status ?? null;
  const name = data.fullName ?? data.company;
  const subtitle = data.fullName ? data.company : null;

  const [draft, setDraftState] = useState<Partial<CardData> | null>(null);

  useEffect(() => {
    setDraftState(data.id ? getDraft(data.id) : null);
  }, [data.id, editMode]);

  const hasUnsaved = !!draft && Object.keys(draft).length > 0;

  const handleFieldChange = (field: string, value: string) => {
    if (!data.id) return;
    const existing = getDraft(data.id) ?? {};
    const next = { ...existing, [field]: value };
    setDraft(data.id, next);
    setDraftState(next);
  };

  return (
    <article className="group/card relative flex w-full min-w-0 flex-1 flex-col rounded-2xl bg-white shadow-soft ring-1 ring-stone-900/[0.04] transition-shadow duration-300 ease-spring hover:shadow-lift">
      {(hasUnsaved || status) && (
        <div className="absolute right-3.5 top-3.5 flex gap-1.5">
          {hasUnsaved && (
            <span className="h-2 w-2 rounded-full bg-amber-500" title="Unsaved changes">
              <span className="sr-only">Unsaved changes</span>
            </span>
          )}
          {status && (
            <span
              className={`h-2 w-2 rounded-full ${STATUS_DOT[status] ?? STATUS_DOT.PENDING}`}
              title={`Enrichment: ${status.toLowerCase()}`}
            >
              <span className="sr-only">Enrichment {status.toLowerCase()}</span>
            </span>
          )}
        </div>
      )}

      <div className="flex-1 p-4">
        <header className="flex items-start gap-3">
          <div
            aria-hidden
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-50 font-display text-base font-medium text-accent-800"
          >
            {initials(name) || "?"}
          </div>

          <div className="min-w-0 flex-1 pr-6">
            {editMode ? (
              <input
                key={`fullName-${draft ? "draft" : "base"}`}
                defaultValue={draft?.fullName ?? data.fullName ?? ""}
                onBlur={(e) => handleFieldChange("fullName", e.target.value)}
                className="w-full rounded border border-stone-200 px-2 py-1 font-display text-lg font-medium text-ink"
                placeholder="Full name"
              />
            ) : (
              <h2
                className="line-clamp-2 break-words font-display text-base font-medium leading-snug tracking-tight text-ink"
                title={name ?? undefined}
              >
                {name ?? "Name not found"}
              </h2>
            )}
            {editMode ? (
              <input
                key={`jobTitle-${draft ? "draft" : "base"}`}
                defaultValue={draft?.jobTitle ?? data.jobTitle ?? ""}
                onBlur={(e) => handleFieldChange("jobTitle", e.target.value)}
                className="mt-1 w-full rounded border border-stone-200 px-2 py-0.5 text-sm text-stone-500"
                placeholder="Job title"
              />
            ) : data.jobTitle ? (
              <p className="line-clamp-2 text-sm text-stone-500" title={data.jobTitle}>
                {data.jobTitle}
              </p>
            ) : null}
            {editMode ? (
              <input
                key={`company-${draft ? "draft" : "base"}`}
                defaultValue={draft?.company ?? data.company ?? ""}
                onBlur={(e) => handleFieldChange("company", e.target.value)}
                className="mt-1 w-full rounded border border-stone-200 px-2 py-0.5 text-sm font-medium text-stone-700"
                placeholder="Company"
              />
            ) : subtitle ? (
              <p className="line-clamp-2 text-sm font-medium text-stone-700" title={subtitle}>
                {subtitle}
              </p>
            ) : null}
            {toComplete(data) && (
              <p className="mt-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">To complete</p>
            )}
            {(data.subsidiaryMatches?.length ?? 0) > 0 && (
              <ul aria-label="Matching subsidiaries" className="mt-2 flex flex-wrap gap-1.5">
                {data.subsidiaryMatches!.slice(0, 2).map((subsidiary) => (
                  <li
                    key={subsidiary}
                    className="max-w-full truncate rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-800"
                    title={subsidiary}
                  >
                    {subsidiary}
                  </li>
                ))}
                {data.subsidiaryMatches!.length > 2 && (
                  <li className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-500">
                    +{data.subsidiaryMatches!.length - 2}
                  </li>
                )}
              </ul>
            )}
          </div>
        </header>

        {editMode && onEdit && (
          <button
            onClick={onEdit}
            className="mt-3 w-full rounded-lg bg-accent-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-800"
          >
            Edit all fields
          </button>
        )}

        {visible.length > 0 ? (
          <ul className="mt-4 space-y-1.5">
            {visible.map((item) => (
              <Line key={item.key} item={item} />
            ))}
          </ul>
        ) : more.length === 0 ? (
          <p className="mt-4 text-sm text-stone-500">
            No readable details were found on this card. Try a clearer, well-lit photo.
          </p>
        ) : null}

        {more.length > 0 &&
          (compact && (onViewProfile || profileHref) ? (
            onViewProfile ? (
              <button
                type="button"
                onClick={onViewProfile}
                className="relative z-10 mt-2 inline-block rounded-md text-xs font-medium text-accent-700 transition hover:text-accent-900 hover:underline hover:underline-offset-2"
              >
                + {more.length} more
              </button>
            ) : (
              <Link
                href={profileHref!}
                className="relative z-10 mt-2 inline-block rounded-md text-xs font-medium text-accent-700 transition hover:text-accent-900 hover:underline hover:underline-offset-2"
              >
                + {more.length} more
              </Link>
            )
          ) : (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="relative z-10 mt-2 rounded-md text-xs font-medium text-accent-700 transition hover:text-accent-900 hover:underline hover:underline-offset-2"
            >
              {expanded ? "Show less" : `+ ${more.length} more`}
            </button>
          ))}
      </div>

      {(profileHref || onViewProfile || actions) && (
        <footer className="mt-auto flex shrink-0 items-center justify-between gap-2 border-t border-stone-100 px-4 py-1 transition-colors group-hover/card:bg-stone-50/70">
          {onViewProfile ? (
            <button
              type="button"
              onClick={onViewProfile}
              aria-label={name ? `View profile — ${name}` : "View profile"}
              className={`inline-flex items-center gap-1 rounded-md text-sm font-medium text-ink transition hover:text-accent-700 group-hover/card:text-accent-700 ${
                editMode ? "" : "after:absolute after:inset-0 after:content-['']"
              }`}
            >
              View profile
              <ArrowRight
                className="h-3.5 w-3.5 transition-transform duration-200 ease-spring group-hover/card:translate-x-0.5"
                strokeWidth={2}
              />
            </button>
          ) : profileHref ? (
            <Link
              href={profileHref}
              className="inline-flex items-center gap-1 rounded-md text-sm font-medium text-ink transition hover:text-accent-700 group-hover/card:text-accent-700 after:absolute after:inset-0 after:content-['']"
            >
              View profile
              <ArrowRight
                className="h-3.5 w-3.5 transition-transform duration-200 ease-spring group-hover/card:translate-x-0.5"
                strokeWidth={2}
              />
            </Link>
          ) : (
            <span />
          )}

          {(phones[0] || whatsapp) && (
            <div className="relative z-10 flex gap-1">
              {phones[0] && (
                <a href={`tel:${phones[0]}`} aria-label={`Call ${name ?? phones[0]}`} className="flex h-11 w-11 items-center justify-center rounded-xl text-accent-700 transition hover:bg-accent-50">
                  <Phone className="h-5 w-5" strokeWidth={1.75} />
                </a>
              )}
              {whatsapp && (
                <a href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${name ?? data.mobileNumbers[0]}`} className="flex h-11 w-11 items-center justify-center rounded-xl text-accent-700 transition hover:bg-accent-50">
                  <MessageCircle className="h-5 w-5" strokeWidth={1.75} />
                </a>
              )}
            </div>
          )}

          {actions && (
            <div className="relative z-10">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More actions"
                aria-expanded={menuOpen}
                className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-900/5 hover:text-ink"
              >
                <MoreHorizontal className="h-4 w-4" strokeWidth={2} />
              </button>

              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-40 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div className="absolute bottom-full right-0 z-50 mb-2 w-64 animate-rise rounded-xl bg-white p-3 shadow-pop ring-1 ring-stone-900/[0.06]">
                    <p className="mb-2 text-xs font-medium text-stone-400">Collect profile</p>
                    {actions}
                  </div>
                </>
              )}
            </div>
          )}
        </footer>
      )}
    </article>
  );
}
