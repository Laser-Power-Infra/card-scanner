import { describe, expect, it } from "vitest";

import { contactDerivedFields, dedupeKey } from "@/lib/contact";
import { samePerson } from "@/lib/samePerson";

describe("dedupeKey", () => {
  it("prefers email, lowercased", () => {
    expect(dedupeKey({ emails: ["A@B.com"], mobileNumbers: ["123"] })).toBe("email:a@b.com");
  });

  it("prefers mobile over telephone and strips spaces, + and -", () => {
    expect(dedupeKey({ mobileNumbers: ["+91 98-76"], telephoneNumbers: ["555"] })).toBe("phone:919876");
    expect(dedupeKey({ telephoneNumbers: ["+1 2-3"] })).toBe("phone:123");
  });

  it("keeps colleagues on one number or email apart, whatever the name's order or title", () => {
    const office = { emails: ["info@acme.in"], mobileNumbers: ["98"] };
    const key = dedupeKey({ ...office, fullName: "Rajesh Sharma" });
    expect(key).toBe("email:info@acme.in|rajesh sharma");
    expect(dedupeKey({ ...office, fullName: "Mr. SHARMA Rajesh" })).toBe(key);
    expect(dedupeKey({ ...office, fullName: "Amit Sharma" })).not.toBe(key);
    expect(dedupeKey({ mobileNumbers: ["98"], fullName: "Amit Sharma" })).toBe("phone:98|amit sharma");
  });

  it("falls back to lowercased name|company", () => {
    expect(dedupeKey({ fullName: "Jo Doe", company: "ACME" })).toBe("namecomp:jo doe|acme");
  });

  it("returns null for an empty row", () => {
    expect(dedupeKey({})).toBeNull();
    expect(dedupeKey({ emails: [], fullName: "", company: null })).toBeNull();
  });
});

describe("contactDerivedFields", () => {
  it("derives state/country and key", () => {
    const r = contactDerivedFields({ companyLocation: "Maharashtra", fullName: "X" });
    expect(r).toEqual({ state: "Maharashtra", country: "India", dedupeKey: "namecomp:x|" });
  });
});

describe("samePerson", () => {
  it.each([
    ["Rajesh Sharma", "RAJESH  SHARMA"],
    ["Rajesh Sharma", "Sharma Rajesh"],
    ["Dr. Rajesh Sharma", "Rajesh Sharma"],
    ["R. Sharma", "Rajesh Sharma"],
    ["Rajesh K Sharma", "Rajesh Kumar Sharma"],
    ["Rajesh", "Rajesh Sharma"],
    ["Sai Krishna", "Saikrishna"],
    [null, "Rajesh Sharma"],
  ])("%s is %s", (a, b) => {
    expect(samePerson(a, b)).toBe(true);
    expect(samePerson(b, a)).toBe(true);
  });

  it.each([
    ["Amit Sharma", "Rajesh Sharma"],
    ["A. Sharma", "Rajesh Sharma"],
    ["Rajesh Kumar", "Rajesh Sharma"],
    ["R S", "Rajesh Sharma"],
    ["Md Rahman", "Md Karim"],
    ["Amit Verma", "Rajesh Sharma"],
  ])("%s is not %s", (a, b) => {
    expect(samePerson(a, b)).toBe(false);
    expect(samePerson(b, a)).toBe(false);
  });
});
