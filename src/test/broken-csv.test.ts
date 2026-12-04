import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { chunkToImport } from "@/lib/csv";
import { importStatus } from "@/lib/rules";

const text = readFileSync(path.resolve(__dirname, "fixtures/broken.csv"), "utf8");

describe("broken CSV import", () => {
  const res = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: "greedy" });
  const { rows, errors } = chunkToImport(res, 1);
  const emails = rows.map((r) => r["Email"]);

  it("keeps every data row, including valid rows after an unterminated quote", () => {
    expect(rows).toHaveLength(8);
    expect(emails).toEqual(["ok1@acme.com", "", "not-an-email", '"bad@acme.com', "extra@acme.com", "short@acme.com", "ok2@beta.io", "ok3@gamma.com"]);
    expect(rows[6]?.["Company Name"]).toBe("Beta, LLC");
  });
  it("records errors against the right data row numbers", () => {
    const at = (n: number) => errors.filter((e) => e.row === n).map((e) => e.message).join(" ");
    expect(at(4)).toMatch(/Quotes/);
    expect(at(5)).toMatch(/TooManyFields/);
    expect(at(6)).toMatch(/TooFewFields/);
    expect(at(7)).toBe("");
    expect(at(8)).toBe("");
  });
  it("gives each row one import status", () => {
    const s = rows.map((r) => importStatus(String(r["Email"] ?? "")).status);
    expect(s).toEqual(["imported", "dropped_blank", "dropped_malformed", "dropped_malformed", "imported", "imported", "imported", "imported"]);
  });
});
