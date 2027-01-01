"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { AlertTriangle, Check, RotateCcw, X } from "lucide-react";

import ScannerStage from "@/components/ScannerStage";
import { doubtfulFields, GROUP_COMPANIES, toComplete, type CardCheck, type JobChange, type Met, type ReadCard } from "@/lib/cardReview";
import { resizeImageFile } from "@/lib/resizeImage";
import { useAppDispatch } from "@/lib/store";
import { scanCards } from "@/lib/store/contactsSlice";
import type { ScanResponse } from "@/types/card";

type Entry = { files: File[]; state: "waiting" | "reading" | "ready" | "failed" | "done"; card?: ReadCard; check?: CardCheck; error?: string };

const FIELDS: { key: keyof ReadCard; label: string; list?: boolean; type?: string }[] = [
  { key: "fullName", label: "Name" },
  { key: "company", label: "Company" },
  { key: "jobTitle", label: "Job title" },
  { key: "mobileNumbers", label: "Mobile", list: true, type: "tel" },
  { key: "telephoneNumbers", label: "Telephone", list: true, type: "tel" },
  { key: "faxNumbers", label: "Fax", list: true, type: "tel" },
  { key: "emails", label: "Email", list: true },
  { key: "website", label: "Website" },
  { key: "address", label: "Address" },
  { key: "companyLocation", label: "City, state" },
];
const LIST_KEYS = FIELDS.filter((f) => f.list).map((f) => f.key);
const inputClass = "w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink focus:border-accent-500 focus:outline-none focus:ring-4 focus:ring-accent-500/10";
const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent-700 px-5 text-sm font-medium text-white transition hover:bg-accent-800 active:scale-[.98] disabled:opacity-40";
const plainButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white px-4 text-sm font-medium text-ink transition hover:border-stone-300 active:scale-[.98] disabled:opacity-40";

async function ask(files: File[], step: "read" | "check", card?: ReadCard): Promise<{ card: ReadCard; check: CardCheck }> {
  const form = new FormData();
  for (const file of files) form.append("images", file);
  form.append("step", step);
  if (card) form.append("card", JSON.stringify(card));
  const res = await fetch("/api/scan", { method: "POST", body: form });
  const json = (await res.json().catch(() => ({}))) as ScanResponse;
  if (!json.success || !json.check) throw new Error(json.error || "The card could not be read. Try a sharper, well-lit photo.");
  return { card: json.data as ReadCard, check: json.check };
}

const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : "It did not work. Please try again.");
const today = () => new Date().toLocaleDateString("en-CA");
const sameChanges = (a: CardCheck | undefined, b: CardCheck) =>
  a?.known?.id === b.known?.id && JSON.stringify(a?.known?.changes ?? []) === JSON.stringify(b.known?.changes ?? []);

/** One card: the photo beside what was read. Mounted afresh for each card. */
function CardForm({ card, check, busy, onSave, onSkip }: { card: ReadCard; check: CardCheck; busy: boolean; onSave: (card: ReadCard, replace: JobChange["field"][]) => void; onSkip: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map(({ key, list }) => [key, list ? ((card[key] as string[]) ?? []).join(", ") : ((card[key] as string) ?? "")]))
  );
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [answers, setAnswers] = useState<Partial<Record<JobChange["field"], "old" | "new">>>({});

  const current = {
    ...card,
    ...Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, LIST_KEYS.includes(k as keyof ReadCard) ? v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) : v.trim() || null])),
    unsure: [],
  } as ReadCard;
  // A field the reader was unsure of is settled once a person has changed it; an odd value stays marked.
  const marked = new Set([...doubtfulFields(current), ...check.doubtful.filter((f) => !touched.has(f) && card.unsure?.includes(f))]);
  const changes = check.known?.changes ?? [];
  const open = changes.some((c) => !answers[c.field]);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(current, changes.filter((c) => answers[c.field] === "new").map((c) => c.field));
      }}
    >
      {check.known && (
        <div className="rounded-xl bg-accent-50 p-3 text-sm text-ink">
          <p className="font-medium">{check.known.fullName ?? "This person"} is already in the directory.</p>
          <p className="text-stone-600">{changes.length ? "The new card differs. Which is right?" : "New details are added to the same contact."}</p>
          {changes.map((c) => (
            <fieldset key={c.field} className="mt-3">
              <legend className="text-xs font-medium text-stone-600">{c.field === "company" ? "Company" : "Job title"}</legend>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {(["old", "new"] as const).map((side) => (
                  <label key={side} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border bg-white px-3 py-2 ${answers[c.field] === side ? "border-accent-700 ring-1 ring-accent-700" : "border-stone-200"}`}>
                    <input type="radio" name={c.field} checked={answers[c.field] === side} onChange={() => setAnswers((a) => ({ ...a, [c.field]: side }))} className="accent-accent-700" />
                    <span className="min-w-0 break-words">
                      <span className="block text-xs text-stone-500">{side === "old" ? "Keep the old one" : "Use the new one"}</span>
                      {c[side]}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map(({ key, label, list, type }) => (
          <label key={key} className={`block text-xs font-medium text-stone-600 ${key === "address" ? "sm:col-span-2" : ""}`}>
            <span className="mb-1 flex items-center gap-1.5">
              {label}
              {marked.has(key) && (
                <span className="inline-flex items-center gap-1 text-amber-800">
                  <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden />
                  please check
                </span>
              )}
            </span>
            <input
              value={draft[key]}
              type={type ?? "text"}
              placeholder={list ? "Separate with commas" : undefined}
              onChange={(e) => {
                setDraft((d) => ({ ...d, [key]: e.target.value }));
                setTouched((t) => new Set(t).add(key));
              }}
              className={`${inputClass} ${marked.has(key) ? "border-amber-500 bg-amber-50" : "border-stone-200"}`}
            />
          </label>
        ))}
      </div>

      {toComplete(current) && <p className="text-sm text-stone-600">Without a name or a company it is saved as &quot;To complete&quot;.</p>}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t border-stone-200 bg-paper px-4 py-3 sm:-mx-6 sm:px-6">
        <button type="button" onClick={onSkip} disabled={busy} className={plainButton}>Do not save</button>
        <button type="submit" disabled={busy || open} className={primaryButton}>
          <Check className="h-4 w-4" strokeWidth={2} aria-hidden />
          {busy ? "Saving…" : open ? "Choose old or new first" : "Save contact"}
        </button>
      </div>
    </form>
  );
}

/** The cards given together, read one after the other and saved only after a person has looked at each. */
export default function CardReview({ cards, onClose }: { cards: File[][]; onClose: () => void }) {
  const dispatch = useAppDispatch();
  const { data: session } = useSession();
  const [entries, setEntries] = useState<Entry[]>(() => cards.map((files) => ({ files, state: "waiting" })));
  const [met, setMet] = useState<Met>({ event: "", date: today(), by: "", forCompany: "" });
  const [metBy, setMetBy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const [asking, setAsking] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const reading = useRef(false);

  const at = entries.findIndex((e) => e.state !== "done");
  const entry = at >= 0 ? entries[at] : null;
  const files = entry?.files;
  const left = entries.filter((e) => e.state !== "done").length;
  const by = metBy ?? session?.user?.name ?? "";

  const patch = (i: number, change: Partial<Entry>) => setEntries((list) => list.map((e, j) => (j === i ? { ...e, ...change } : e)));

  // Read ahead, one card at a time, while the person checks the earlier ones.
  useEffect(() => {
    const next = entries.findIndex((e) => e.state === "waiting");
    if (next < 0 || reading.current) return;
    reading.current = true;
    patch(next, { state: "reading" });
    void (async () => {
      let change: Partial<Entry>;
      try {
        const small = await Promise.all(entries[next].files.map((f) => resizeImageFile(f)));
        change = { files: small, state: "ready", ...(await ask(small, "read")) };
      } catch (e) {
        change = { state: "failed", error: message(e) };
      }
      reading.current = false;
      patch(next, change);
    })();
  }, [entries]);

  const urls = useMemo(() => (files ?? []).map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  useEffect(() => dialog.current?.focus(), []);
  useEffect(() => {
    if (at < 0) onClose();
  }, [at, onClose]);

  const save = async (card: ReadCard, replace: JobChange["field"][]) => {
    if (!entry) return;
    setSaving(true);
    setSaveError(null);
    try {
      // The corrected name or number may point to another person: ask again before anything is changed.
      const again = await ask(entry.files, "check", card);
      if (again.check.known?.changes.length && !sameChanges(entry.check, again.check)) {
        patch(at, { card, check: again.check });
        return;
      }
      await dispatch(scanCards({ files: entry.files, card, known: again.check.known?.id, replace, met: { ...met, by: met.event ? by : "", date: met.event ? met.date : "" } })).unwrap();
      setSaved((n) => n + 1);
      patch(at, { state: "done" });
    } catch (e) {
      setSaveError(message(e));
    } finally {
      setSaving(false);
    }
  };

  const close = () => (left > 0 && !asking ? setAsking(true) : onClose());
  const skip = () => {
    setSaveError(null);
    patch(at, { state: "done" });
  };

  if (!entry) return null;

  return createPortal(
    <div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Check the card"
      onKeyDown={(e) => e.key === "Escape" && !saving && close()}
      className="fixed inset-0 z-[60] overflow-y-auto bg-paper outline-none"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <header className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-b border-stone-200 bg-paper px-4 py-3 sm:-mx-6 sm:px-6">
          <h2 className="font-display text-xl font-medium text-ink">Check the card</h2>
          {entries.length > 1 && <p className="text-sm text-stone-600">Card {at + 1} of {entries.length}, {saved} saved</p>}
          <button type="button" onClick={close} disabled={saving} aria-label="Close" className="ml-auto flex h-11 w-11 items-center justify-center rounded-xl text-stone-600 hover:bg-stone-900/5">
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
          {asking && (
            <div role="alert" className="flex w-full flex-wrap items-center gap-2 text-sm text-ink">
              <span className="mr-auto">{left === 1 ? "This card is" : `${left} cards are`} not saved. Close anyway?</span>
              <button type="button" className={plainButton} onClick={() => setAsking(false)}>Go on checking</button>
              <button type="button" className={primaryButton} onClick={onClose}>Close</button>
            </div>
          )}
        </header>

        <div className="grid gap-6 py-4 md:grid-cols-2">
          <div className="md:sticky md:top-20 md:self-start">
            <ScannerStage imageUrls={urls} scanning={entry.state === "reading" || entry.state === "waiting"} />
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <fieldset className="rounded-xl border border-stone-200 p-3">
              <legend className="px-1 text-sm font-medium text-ink">Where we met{entries.length > 1 ? ", for all these cards" : ""}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-stone-600">Event or place
                  <input value={met.event} onChange={(e) => setMet((m) => ({ ...m, event: e.target.value }))} placeholder="For example ELECRAMA 2027" className={`${inputClass} mt-1 border-stone-200`} />
                </label>
                <label className="text-xs font-medium text-stone-600">For which company
                  <select value={met.forCompany} onChange={(e) => setMet((m) => ({ ...m, forCompany: e.target.value }))} className={`${inputClass} mt-1 border-stone-200`}>
                    <option value="">Not chosen</option>
                    {GROUP_COMPANIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                {met.event && (
                  <>
                    <label className="text-xs font-medium text-stone-600">Date
                      <input type="date" value={met.date} onChange={(e) => setMet((m) => ({ ...m, date: e.target.value }))} className={`${inputClass} mt-1 border-stone-200`} />
                    </label>
                    <label className="text-xs font-medium text-stone-600">Who met
                      <input value={by} onChange={(e) => setMetBy(e.target.value)} className={`${inputClass} mt-1 border-stone-200`} />
                    </label>
                  </>
                )}
              </div>
            </fieldset>

            {saveError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">{saveError}</p>}

            {entry.state === "failed" && (
              <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
                <p>{entry.error}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={plainButton} onClick={() => patch(at, { state: "waiting", error: undefined })}>
                    <RotateCcw className="h-4 w-4" strokeWidth={2} aria-hidden />Try again
                  </button>
                  <button type="button" className={plainButton} onClick={skip}>Leave it out</button>
                </div>
              </div>
            )}

            {entry.state === "ready" && entry.card && entry.check && (
              <CardForm key={`${at}-${JSON.stringify(entry.check.known)}`} card={entry.card} check={entry.check} busy={saving} onSave={save} onSkip={skip} />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
