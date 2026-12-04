// Pure qualification rules (client-safe, unit-tested).

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}
export function isBlankEmail(email: string | null | undefined): boolean {
  return normalizeEmail(email) === "";
}
export function isValidEmail(email: string | null | undefined): boolean {
  const e = (email ?? "").trim();
  if (!e || e.length > 254 || e.includes("..")) return false;
  const local = e.split("@")[0] ?? "";
  if (local.startsWith(".") || local.endsWith(".")) return false;
  return EMAIL_RE.test(e);
}

/** Returns indexes of rows that are duplicates of an earlier row (case-insensitive email). */
export function duplicateIndexes(emails: string[]): number[] {
  const seen = new Set<string>();
  const dups: number[] = [];
  emails.forEach((e, i) => {
    const n = normalizeEmail(e);
    if (!n) return;
    if (seen.has(n)) dups.push(i); else seen.add(n);
  });
  return dups;
}

export const PERSONAL_DOMAINS = [
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com", "outlook.com", "live.com",
  "msn.com", "icloud.com", "me.com", "aol.com", "protonmail.com", "proton.me",
];

export function emailDomain(email: string): string {
  return normalizeEmail(email).split("@")[1] ?? "";
}

export function domainFromWebsite(website: string | null | undefined): string {
  let w = (website ?? "").trim().toLowerCase();
  if (!w) return "";
  if (w.includes("@")) return w.split("@")[1] ?? "";
  w = w.replace(/^[a-z]+:\/\//, "").split(/[/?#:]/)[0] ?? "";
  return w.replace(/^www\d?\./, "");
}

const MULTI_TLDS = ["co.uk", "co.in", "com.au", "co.jp", "com.br", "co.nz", "com.sg", "co.za", "org.uk", "com.mx"];
/** Registrable base label: "mail.acme.co.uk" -> "acme". */
export function domainBase(domain: string): string {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const parts = d.split(".").filter(Boolean);
  if (parts.length < 2) return d;
  const lastTwo = parts.slice(-2).join(".");
  const idx = MULTI_TLDS.includes(lastTwo) ? parts.length - 3 : parts.length - 2;
  return parts[Math.max(0, idx)] ?? d;
}

export function isPersonalEmailDrop(email: string, companyDomain: string): boolean {
  const ed = emailDomain(email);
  if (!PERSONAL_DOMAINS.includes(ed)) return false;
  return ed !== companyDomain.toLowerCase();
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** True when the email domain plausibly belongs to the company. */
export function emailMatchesCompany(email: string, companyDomain: string, companyName = ""): boolean {
  const ed = emailDomain(email);
  if (!ed) return false;
  const cd = companyDomain.toLowerCase();
  if (cd) {
    if (ed === cd || ed.endsWith("." + cd) || cd.endsWith("." + ed)) return true;
    if (domainBase(ed) === domainBase(cd)) return true; // acme.io vs acme.com
    return false;
  }
  const base = domainBase(ed);
  const name = slug(cleanCompanyName(companyName));
  return base.length >= 3 && name.length >= 3 && (name === base || name.startsWith(base) || base.startsWith(name));
}

const PREFIX_RE = /^(dr|prof|professor|mr|mrs|ms|miss|sir)\.?(?=\s|$)/i;

export function cleanPersonName(name: string | null | undefined): string {
  let s = (name ?? "").trim();
  let changed = false;
  let m: RegExpMatchArray | null;
  while ((m = s.match(PREFIX_RE))) { s = s.slice(m[0].length).trim(); changed = true; }
  const stripped = s.replace(/[^\p{L}\p{M}\s'-]/gu, " ");
  if (stripped !== s) changed = true;
  s = stripped.replace(/\s+/g, " ").trim();
  if (changed) { const first = s.split(" ")[0]; return first ?? ""; }
  return s;
}

const SUFFIX_RE = /[\s,]+(pte\.?\s*ltd|co\.?,?\s*ltd|pvt\.?\s*ltd|private\s+limited|ltd|limited|inc|incorporated|llc|llp|l\.l\.c|corp|corporation|gmbh|plc|co|s\.?a|ag|bv|srl)\.?$/i;

function stripSuffixes(s: string): string {
  let prev = "";
  let cur = s.trim();
  while (prev !== cur) { prev = cur; cur = cur.replace(SUFFIX_RE, "").replace(/[\s,.]+$/, "").trim(); }
  return cur;
}

export function cleanCompanyName(name: string | null | undefined): string {
  let s = (name ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // Drop headlines after a separator: "X - Powered by AI", "X | tagline"
  s = (s.split(/\s+[-–—|:]\s+/)[0] ?? s).trim();
  const paren = s.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (paren) {
    const before = stripSuffixes(paren[1] ?? "");
    const inside = (paren[2] ?? "").trim();
    // Acronym/legal name before a parenthetical brand: "TFWW, Inc (TForce Worldwide)"
    s = /^[A-Z0-9&]{2,6}$/.test(before) && inside ? inside : before || inside;
  }
  return stripSuffixes(s);
}

// ---------- CSV column mapping ----------
export const MAPPABLE_FIELDS = [
  "email", "first_name", "last_name", "full_name", "title", "seniority", "department",
  "company_name", "company_website", "company_industry", "company_employee_count",
  "company_size", "company_description", "company_country", "country",
] as const;
export type MappableField = (typeof MAPPABLE_FIELDS)[number];
export type ColumnMapping = Partial<Record<MappableField, string>>;

const CANDIDATES: Record<MappableField, string[]> = {
  email: ["email", "email address", "work email", "e-mail"],
  first_name: ["first name", "firstname", "first"],
  last_name: ["last name", "lastname", "surname"],
  full_name: ["full name", "name"],
  title: ["title", "job title", "position"],
  seniority: ["seniority"],
  department: ["department"],
  company_name: ["company name", "organization", "company", "account name"],
  company_website: ["company website", "website", "domain", "company domain"],
  company_industry: ["company industry", "industry"],
  company_employee_count: ["company employee count", "employees", "employee count"],
  company_size: ["company size", "headcount"],
  company_description: ["company description", "description"],
  company_country: ["company country"],
  country: ["country"],
};

export function autoMapColumns(headers: string[]): ColumnMapping {
  const norm = (h: string) => h.replace(/^\uFEFF/, "").trim().toLowerCase();
  const map: ColumnMapping = {};
  for (const f of MAPPABLE_FIELDS) {
    for (const c of CANDIDATES[f]) {
      const hit = headers.find((h) => norm(h) === c);
      if (hit) { map[f] = hit; break; }
    }
  }
  return map;
}

// ---------- Pipeline status rules (used by the server; one status per lead) ----------
export type LeadStatus =
  | "dropped_blank" | "dropped_malformed" | "imported" | "dropped_duplicate" | "clean"
  | "company_fit" | "company_no_fit" | "title_fit" | "title_no_fit"
  | "dropped_personal_email" | "dropped_domain_mismatch" | "qualified";

export function importStatus(email: string): { status: "dropped_blank" | "dropped_malformed" | "imported"; reason: string | null } {
  if (isBlankEmail(email)) return { status: "dropped_blank", reason: "Blank email" };
  if (!isValidEmail(email)) return { status: "dropped_malformed", reason: "Malformed email" };
  return { status: "imported", reason: null };
}

export function finalCheck(email: string, companyDomain: string, companyName: string): { status: "qualified" | "dropped_personal_email" | "dropped_domain_mismatch"; reason: string | null } {
  if (isPersonalEmailDrop(email, companyDomain)) return { status: "dropped_personal_email", reason: "Personal email provider" };
  if (!emailMatchesCompany(email, companyDomain, companyName)) return { status: "dropped_domain_mismatch", reason: `Email domain does not match company${companyDomain ? ` (${companyDomain})` : ""}` };
  return { status: "qualified", reason: null };
}

/** Report metrics from per-status lead counts. Each lead has exactly one status. */
export function summarizeStatuses(by: Record<string, number>) {
  const g = (...k: string[]) => k.reduce((a, s) => a + (by[s] ?? 0), 0);
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  const afterTitle = ["title_fit", "dropped_personal_email", "dropped_domain_mismatch", "qualified"];
  const afterCompany = ["company_fit", "title_no_fit", ...afterTitle];
  return {
    totalImported: total,
    blank: g("dropped_blank"), malformed: g("dropped_malformed"), duplicate: g("dropped_duplicate"),
    afterCleaning: total - g("dropped_blank", "dropped_malformed", "dropped_duplicate", "imported"),
    companyFit: g(...afterCompany), companyNoFit: g("company_no_fit"),
    titleFit: g(...afterTitle), titleNoFit: g("title_no_fit"),
    droppedPersonal: g("dropped_personal_email"), droppedDomain: g("dropped_domain_mismatch"),
    qualified: g("qualified"),
  };
}
