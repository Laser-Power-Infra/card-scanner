// Decides if two cards name the same person. Colleagues often share an office
// phone or an "info@" address, so a shared phone or email alone is not enough.

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "er", "engr", "prof", "shri", "sri", "smt"]);

/** "Dr. Rajesh K. SHARMA" as ["rajesh", "k", "sharma"]. */
function nameTokens(name: string | null | undefined): string[] {
  const words = (name ?? "").toLowerCase().normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const rest = words.filter((word, i) => i > 0 || !TITLES.has(word));
  return rest.length ? rest : words;
}

/** The name without titles, dots and word order, for the duplicate key. */
export const personKey = (name: string | null | undefined): string => nameTokens(name).sort().join(" ");

const isInitial = (word: string) => [...word].length === 1;

/**
 * True when every word of the shorter name stands in the longer one, in full or
 * as its initial, and at least one word is the same in full: "R. Sharma" is
 * "Rajesh Sharma", "Amit Sharma" is not. A card without a name fits anyone.
 */
export function samePerson(a: string | null | undefined, b: string | null | undefined): boolean {
  const [short, long] = [nameTokens(a), nameTokens(b)].sort((x, y) => x.length - y.length);
  if (!short.length) return true;
  if (personKey(a) === personKey(b) || short.join("") === long.join("")) return true;

  const left = [...long];
  const take = (fits: (word: string) => boolean) => {
    const at = left.findIndex(fits);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  // Whole words first, so an initial cannot use up a word that is there in full.
  const open = short.filter((word) => isInitial(word) || !take((other) => other === word));
  const wholeWords = long.length - left.length;
  return (
    wholeWords > 0 &&
    open.every((word) =>
      take((other) => (isInitial(word) ? other.startsWith(word) : isInitial(other) && word.startsWith(other)))
    )
  );
}
