import { randomInt } from "node:crypto";

// No 0/O, 1/l/I: an admin may read it out on the phone.
const LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A random password an admin hands to one person, who then chooses their own. */
export function oneTimePassword(length = 12): string {
  return Array.from({ length }, () => LETTERS[randomInt(LETTERS.length)]).join("");
}
