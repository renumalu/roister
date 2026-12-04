import { describe, expect, it } from "vitest";
import { domainFromWebsite, duplicateIndexes, finalCheck, importStatus, summarizeStatuses, type LeadStatus } from "@/lib/rules";

// Mirrors the server pipeline order: import -> duplicate -> company fit -> title fit -> final checks.
type In = { email: string; website: string; company: string; companyFit: boolean; titleFit: boolean };
function runPipeline(leads: In[]): LeadStatus[] {
  const st: LeadStatus[] = leads.map((l) => importStatus(l.email).status);
  const live = st.flatMap((s, i) => (s === "imported" ? [i] : []));
  const dups = new Set(duplicateIndexes(live.map((i) => leads[i]!.email)).map((k) => live[k]!));
  return st.map((s, i) => {
    if (s !== "imported") return s;
    if (dups.has(i)) return "dropped_duplicate";
    const l = leads[i]!;
    if (!l.companyFit) return "company_no_fit";
    if (!l.titleFit) return "title_no_fit";
    return finalCheck(l.email, domainFromWebsite(l.website), l.company).status;
  });
}
const L = (email: string, website = "acme.com", companyFit = true, titleFit = true): In => ({ email, website, company: "Acme", companyFit, titleFit });

const leads: In[] = [
  L(""), L("   "),                                  // 2 blank
  L("bad"), L("x@y"),                               // 2 malformed
  L("q1@acme.com"), L("Q1@ACME.com"),               // 1 qualified + 1 duplicate
  L("q2@acme.io"),                                  // qualified (TLD variant)
  L("n1@acme.com", "acme.com", false),              // company no fit
  L("n2@acme.com", "acme.com", false, false),       // company no fit (title never matters)
  L("t1@acme.com", "acme.com", true, false),        // title no fit
  L("jane@gmail.com"),                              // personal email
  L("lee@otherco.com"),                             // domain mismatch
  L("me@gmail.com", "gmail.com"),                   // same-domain exception -> qualified
];

describe("processing metrics", () => {
  const statuses = runPipeline(leads);
  const by: Record<string, number> = {};
  statuses.forEach((s) => (by[s] = (by[s] ?? 0) + 1));
  const m = summarizeStatuses(by);

  it("counts each stage exactly", () => {
    expect(m).toEqual({
      totalImported: 13, blank: 2, malformed: 2, duplicate: 1, afterCleaning: 8,
      companyFit: 6, companyNoFit: 2, titleFit: 5, titleNoFit: 1,
      droppedPersonal: 1, droppedDomain: 1, qualified: 3,
    });
  });
  it("every lead lands in exactly one terminal bucket", () => {
    expect(m.blank + m.malformed + m.duplicate + m.companyNoFit + m.titleNoFit + m.droppedPersonal + m.droppedDomain + m.qualified).toBe(m.totalImported);
    expect(m.companyFit + m.companyNoFit).toBe(m.afterCleaning);
    expect(m.titleFit + m.titleNoFit).toBe(m.companyFit);
    expect(m.droppedPersonal + m.droppedDomain + m.qualified).toBe(m.titleFit);
  });
});
