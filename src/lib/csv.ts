// Client-safe helpers turning a PapaParse chunk into import rows + row-numbered errors.
import Papa, { type ParseResult } from "papaparse";

export type ImportError = { row: number; message: string };
type Raw = Record<string, string>;

const str = (v: unknown) => (Array.isArray(v) ? v.join(",") : String(v ?? ""));

/**
 * An unterminated quote makes PapaParse swallow every following line into one field.
 * Split that field back into lines and parse each one on its own, so later valid rows survive.
 */
function parseLine(line: string, fields: string[]): { row: Raw; error?: string | undefined } {
  let r = Papa.parse<string[]>(line, { header: false });
  let error = r.errors[0] ? `${r.errors[0].code}: ${r.errors[0].message}` : undefined;
  if (r.errors.some((e) => e.type === "Quotes")) r = Papa.parse<string[]>(line, { header: false, quoteChar: "\u0000" });
  const vals = r.data[0] ?? [];
  if (!error && vals.length !== fields.length) error = `${vals.length < fields.length ? "TooFewFields" : "TooManyFields"}: expected ${fields.length} fields but parsed ${vals.length}`;
  const row: Raw = Object.fromEntries(fields.map((f, i) => [f, vals[i] ?? ""]));
  if (vals.length > fields.length) row["__parsed_extra"] = vals.slice(fields.length).join(",");
  return { row, error };
}

/**
 * A stray quote makes PapaParse read every following line, up to the next quote, as one field.
 * Rebuild that text, split it back into lines and parse each line on its own so later rows survive.
 */
function recoverSwallowed(row: Raw, fields: string[], linebreak: string): { bad: Raw; recovered: { row: Raw; error?: string | undefined }[] } | null {
  const ci = fields.findIndex((f) => (row[f] ?? "").includes(linebreak));
  if (ci < 0) return null;
  const tail = fields.slice(ci + 1).filter((f) => f in row).map((f) => row[f] ?? "");
  const text = [`"${row[fields[ci]!] ?? ""}"`.replace(/"$/, '"'), ...tail].join(",");
  const lines = text.split(linebreak);
  const first = lines.shift() ?? "";
  const head = fields.slice(0, ci).map((f) => row[f] ?? "");
  // The broken row itself: quotes disabled so its values stay as written (and fail validation).
  const badVals = (Papa.parse<string[]>(first, { header: false, quoteChar: "\u0000" }).data[0] ?? []);
  const all = [...head, ...badVals];
  const bad: Raw = Object.fromEntries(fields.map((f, i) => [f, all[i] ?? ""]));
  const recovered = lines.filter((l) => l.trim() !== "").map((l) => parseLine(l, fields));
  return { bad, recovered };
}

// PapaParse reports Quotes errors one row later than other errors (0-based data index + 1).
const errIndex = (e: { type: string; row?: number | undefined }, n: number) =>
  Math.min(Math.max(0, (e.row ?? 0) - (e.type === "Quotes" ? 1 : 0)), Math.max(0, n - 1));

/** `firstRow` is the 1-based data row number of the chunk's first row. */
export function chunkToImport(res: ParseResult<Record<string, unknown>>, firstRow: number) {
  const fields = res.meta.fields ?? [];
  const lb = res.meta.linebreak || "\n";
  const quoteRows = new Set(res.errors.filter((e) => e.type === "Quotes").map((e) => errIndex(e, res.data.length)));
  const rows: Raw[] = [];
  const errors: ImportError[] = [];
  const indexMap: number[] = []; // original data index -> output index
  res.data.forEach((r, i) => {
    const raw: Raw = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, str(v)]));
    indexMap[i] = rows.length;
    const rec = quoteRows.has(i) ? recoverSwallowed(raw, fields, lb) : null;
    if (!rec) { rows.push(raw); return; }
    rows.push(rec.bad);
    for (const x of rec.recovered) {
      rows.push(x.row);
      if (x.error) errors.push({ row: firstRow + rows.length - 1, message: x.error.slice(0, 500) });
    }
  });
  for (const e of res.errors) {
    const i = errIndex(e, res.data.length);
    errors.push({ row: firstRow + (indexMap[i] ?? i), message: `${e.code}: ${e.message}`.slice(0, 500) });
  }
  errors.sort((a, b) => a.row - b.row);
  return { rows, errors };
}
