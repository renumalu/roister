import { neonExecute, neonQuery, type NeonBatchResult, type Row, type Statement } from "./neon.server";
import { aiJson, FIT_SCHEMA, pool } from "./ai.server";
import {
  cleanCompanyName, cleanPersonName, domainFromWebsite, finalCheck, importStatus,
  normalizeEmail, summarizeStatuses, type ColumnMapping,
} from "./rules";

export const STAGES = ["import", "clean", "company_fit", "title_fit", "finalize", "done"] as const;
export type Stage = (typeof STAGES)[number];

const num = (v: unknown) => Number(v ?? 0);

// ---------------- Campaign CRUD ----------------
export async function listCampaigns(search: string, status: string) {
  const { rows } = await neonQuery(
    `select c.id, c.name, c.status, to_json(c.created_at) as created_at,
       (select count(*) from leads l where l.campaign_id = c.id) as leads
     from campaigns c
     where ($1 = '' or c.name ilike '%' || $1 || '%') and ($2 = '' or c.status = $2)
     order by c.created_at desc limit 200`,
    [search, status],
  );
  return rows.map((r) => ({ id: String(r["id"]), name: String(r["name"]), status: String(r["status"]), createdAt: String(r["created_at"]), leads: num(r["leads"]) }));
}

export async function createCampaign(name: string) {
  const { rows } = await neonExecute("insert into campaigns (name) values ($1) returning id", [name]);
  const id = String(rows[0]!["id"]);
  await neonExecute("insert into processing_jobs (campaign_id) values ($1) on conflict do nothing", [id]);
  return id;
}

export async function deleteCampaign(id: string) {
  await neonExecute("delete from campaigns where id = $1", [id]);
}

export async function getCampaign(id: string) {
  const { results } = await neonQuery<NeonBatchResult>([
    { query: "select id, name, status, stage, paused, error, to_json(created_at) as created_at from campaigns where id = $1", params: [id] },
    { query: `select f.kind, f.filename, f.size_bytes, f.row_count, f.columns, to_json(f.created_at) as created_at,
       coalesce(octet_length(a.content), 0) as stored_bytes
     from uploaded_files f
     left join campaign_attachments a on a.campaign_id = f.campaign_id and a.kind = f.kind
     where f.campaign_id = $1`, params: [id] },
    { query: "select stage, status, processed, total, errors from processing_jobs where campaign_id = $1", params: [id] },
  ], [], { "Neon-Batch-Read-Only": "true" });
  const c = results[0]!.rows[0];
  if (!c) return null;
  const job = results[2]!.rows[0];
  return {
    id: String(c["id"]), name: String(c["name"]), status: String(c["status"]), stage: String(c["stage"]) as Stage,
    paused: Boolean(c["paused"]), error: (c["error"] as string | null) ?? null, createdAt: String(c["created_at"]),
    files: results[1]!.rows.map((f) => ({ kind: String(f["kind"]), filename: String(f["filename"]), sizeBytes: num(f["size_bytes"]), storedBytes: num(f["stored_bytes"]), rowCount: f["row_count"] == null ? null : num(f["row_count"]), columns: (f["columns"] as string[] | null) ?? null, createdAt: String(f["created_at"]) })),
    job: job ? { stage: String(job["stage"]), status: String(job["status"]), processed: num(job["processed"]), total: num(job["total"]), errors: (job["errors"] as { row?: number; message: string }[]) ?? [] } : null,
  };
}

// ---------------- CSV import (chunks sent by the client) ----------------
export async function startCsv(campaignId: string, filename: string, sizeBytes: number, columns: string[], mapping: ColumnMapping) {
  await neonExecute([
    { query: "delete from leads where campaign_id = $1", params: [campaignId] },
    { query: "delete from company_evaluations where campaign_id = $1", params: [campaignId] },
    {
      query: `insert into uploaded_files (campaign_id, kind, filename, size_bytes, columns, row_count)
              values ($1, 'csv', $2, $3, $4, 0)
              on conflict (campaign_id, kind) do update set filename = excluded.filename, size_bytes = excluded.size_bytes, columns = excluded.columns, row_count = 0, created_at = now()`,
      params: [campaignId, filename, sizeBytes, { columns, mapping }],
    },
    { query: `insert into campaign_attachments (campaign_id, kind, content) values ($1, 'csv', ''::bytea)
              on conflict (campaign_id, kind) do update set content = ''::bytea`, params: [campaignId] },
    { query: "update processing_jobs set stage = 'import', status = 'pending', processed = 0, total = 0, errors = '[]'::jsonb where campaign_id = $1", params: [campaignId] },
  ]);
}

export async function appendCsvAttachment(campaignId: string, base64: string) {
  const { rows } = await neonExecute(
    `update campaign_attachments set content = content || decode($2, 'base64')
     where campaign_id = $1 and kind = 'csv' returning octet_length(content) as stored_bytes`,
    [campaignId, base64],
  );
  if (!rows[0]) throw new Error("Start the CSV upload before saving its attachment.");
  return { storedBytes: num(rows[0]["stored_bytes"]) };
}

const pick = (raw: Record<string, string>, col?: string) => (col ? (raw[col] ?? "").trim() : "");

export async function appendCsvChunk(campaignId: string, startRow: number, rows: Record<string, string>[], mapping: ColumnMapping, parseErrors: { row: number; message: string }[]) {
  const stmts: Statement[] = [];
  const values: unknown[] = [];
  const tuples: string[] = [];
  rows.forEach((raw, i) => {
    const email = pick(raw, mapping.email);
    let first = pick(raw, mapping.first_name);
    let last = pick(raw, mapping.last_name);
    const full = pick(raw, mapping.full_name);
    if (!first && full) { const parts = full.split(/\s+/); first = parts[0] ?? ""; last = last || parts.slice(1).join(" "); }
    const company = pick(raw, mapping.company_name);
    const website = pick(raw, mapping.company_website);
    const domain = domainFromWebsite(website);
    const companyKey = domain || cleanCompanyName(company).toLowerCase() || "";
    const { status, reason } = importStatus(email);
    const vals = [campaignId, startRow + i, raw, email || null, normalizeEmail(email) || null, first || null, last || null,
      pick(raw, mapping.title) || null, pick(raw, mapping.seniority) || null, pick(raw, mapping.department) || null,
      company || null, companyKey || null, website || null, domain || null, status, reason];
    const base = values.length;
    tuples.push(`(${vals.map((_, j) => `$${base + j + 1}`).join(",")})`);
    values.push(...vals);
  });
  if (tuples.length) {
    stmts.push({
      query: `insert into leads (campaign_id, row_number, raw, email, email_norm, first_name, last_name, title, seniority, department, company_name, company_key, company_website, company_domain, status, rejection_reason)
              values ${tuples.join(",")} on conflict (campaign_id, row_number) do nothing`,
      params: values,
    });
  }
  stmts.push({ query: "update uploaded_files set row_count = (select count(*) from leads where campaign_id = $1) where campaign_id = $1 and kind = 'csv'", params: [campaignId] });
  if (parseErrors.length) {
    stmts.push({ query: "update processing_jobs set errors = errors || $2::jsonb where campaign_id = $1", params: [campaignId, JSON.stringify(parseErrors.slice(0, 200))] });
  }
  await neonExecute(stmts);
}

// ---------------- ICP ----------------
const ICP_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["profile", "company_fit_prompt", "title_fit_prompt"],
  properties: {
    profile: {
      type: "object", additionalProperties: false,
      required: ["segment", "industries", "niche", "sub_niche", "employee_ranges", "locations", "company_characteristics", "primary_titles", "secondary_titles", "seniority", "positive_signals", "negative_signals", "disqualifying_signals"],
      properties: Object.fromEntries(
        ["industries", "employee_ranges", "locations", "company_characteristics", "primary_titles", "secondary_titles", "seniority", "positive_signals", "negative_signals", "disqualifying_signals"]
          .map((k) => [k, { type: "array", items: { type: "string" } }])
          .concat([["segment", { type: "string" }], ["niche", { type: "string" }], ["sub_niche", { type: "string" }]] as never),
      ),
    },
    company_fit_prompt: { type: "string" },
    title_fit_prompt: { type: "string" },
  },
};

export type IcpProfile = Record<string, string | string[]>;

export async function processIcp(campaignId: string, filename: string, sizeBytes: number, bytes: Uint8Array, base64: string) {
  await neonExecute([
    { query: `insert into uploaded_files (campaign_id, kind, filename, size_bytes) values ($1, 'icp', $2, $3)
              on conflict (campaign_id, kind) do update set filename = excluded.filename, size_bytes = excluded.size_bytes, created_at = now()`, params: [campaignId, filename, sizeBytes] },
    { query: `insert into campaign_attachments (campaign_id, kind, content) values ($1, 'icp', decode($2, 'base64'))
              on conflict (campaign_id, kind) do update set content = excluded.content`, params: [campaignId, base64] },
  ]);
  const { extractText, getDocumentProxy } = await import("unpdf");
  let text = "";
  try {
    const pdf = await getDocumentProxy(bytes);
    const res = await extractText(pdf, { mergePages: true });
    text = (Array.isArray(res.text) ? res.text.join("\n") : res.text).trim();
  } catch (e) {
    console.error("PDF read failed", e);
    throw new Error("This PDF could not be read. Upload a text-based (not scanned) PDF.");
  }
  if (text.length < 50) throw new Error("No readable text was found in this PDF. Upload a text-based ICP PDF.");

  const out = await aiJson<{ profile: IcpProfile; company_fit_prompt: string; title_fit_prompt: string }>({
    name: "icp_extraction",
    schema: ICP_SCHEMA,
    instructions: `You read an Ideal Customer Profile (ICP) document and convert it into structured targeting criteria.
Use ONLY what the document states; never invent criteria. Use empty arrays/strings when the document is silent.
If the document lists several segments but describes one in detail, extract that detailed segment and do not merge others.
Then write two system prompts for a lead-qualification AI:
1. company_fit_prompt: how to judge whether a COMPANY fits this ICP. Must list the exact industries/niche, employee ranges, locations, characteristics, positive, negative and disqualifying signals from the document. Instruct: use all evidence (industry, description, products/services, employee count, location), never classify by industry alone, never assume missing data means fit, apply disqualifiers strictly, return "insufficient_data" when key facts are missing, and give an evidence-based reason.
2. title_fit_prompt: how to judge whether a PERSON's job title matches the ICP decision-makers. Must list the exact primary and secondary buyer titles, and explain acceptable variations (e.g. VP/Head/Director-level equivalents in the same function), seniority and department expectations, and that unrelated functions or junior roles are no_fit.
Both prompts must state that the answer is JSON {classification: fit|no_fit|insufficient_data, reason, confidence 0-1}.`,
    input: `ICP DOCUMENT TEXT:\n\n${text.slice(0, 60000)}`,
  });

  await neonExecute([
    { query: `insert into icp_profiles (campaign_id, raw_text, profile) values ($1, $2, $3)
              on conflict (campaign_id) do update set raw_text = excluded.raw_text, profile = excluded.profile, created_at = now()`, params: [campaignId, text, out.profile] },
    { query: `insert into qualification_prompts (campaign_id, kind, version, content)
              values ($1, 'company', coalesce((select max(version) from qualification_prompts where campaign_id = $1 and kind = 'company'), 0) + 1, $2)`, params: [campaignId, out.company_fit_prompt] },
    { query: `insert into qualification_prompts (campaign_id, kind, version, content)
              values ($1, 'title', coalesce((select max(version) from qualification_prompts where campaign_id = $1 and kind = 'title'), 0) + 1, $2)`, params: [campaignId, out.title_fit_prompt] },
  ]);
}

export async function getIcp(campaignId: string) {
  const { rows } = await neonQuery("select raw_text, profile from icp_profiles where campaign_id = $1", [campaignId]);
  const r = rows[0];
  return r ? { rawText: String(r["raw_text"]), profile: (r["profile"] as IcpProfile | null) ?? null } : null;
}

export async function getPrompts(campaignId: string) {
  const { rows } = await neonQuery(
    `select distinct on (kind) kind, version, content, to_json(created_at) as created_at from qualification_prompts
     where campaign_id = $1 order by kind, version desc`, [campaignId]);
  const find = (k: string) => {
    const r = rows.find((x) => x["kind"] === k);
    return r ? { version: num(r["version"]), content: String(r["content"]), createdAt: String(r["created_at"]) } : null;
  };
  return { company: find("company"), title: find("title") };
}

export async function savePrompt(campaignId: string, kind: "company" | "title", content: string) {
  await neonExecute(
    `insert into qualification_prompts (campaign_id, kind, version, content)
     values ($1, $2, coalesce((select max(version) from qualification_prompts where campaign_id = $1 and kind = $2), 0) + 1, $3)`,
    [campaignId, kind, content]);
}

export async function markUploaded(campaignId: string) {
  await neonExecute("update campaigns set status = 'uploaded', updated_at = now() where id = $1 and status in ('draft','failed','uploaded')", [campaignId]);
}

// ---------------- Processing ----------------
export async function getSettings() {
  const { rows } = await neonQuery("select batch_size, concurrency from app_settings where id = 1");
  const r = rows[0];
  return { batchSize: num(r?.["batch_size"] ?? 10), concurrency: num(r?.["concurrency"] ?? 5) };
}
export async function saveSettings(batchSize: number, concurrency: number) {
  await neonExecute("update app_settings set batch_size = $1, concurrency = $2 where id = 1", [batchSize, concurrency]);
}

export async function startProcessing(campaignId: string) {
  const prompts = await getPrompts(campaignId);
  if (!prompts.company || !prompts.title) throw new Error("Upload an ICP PDF first so prompts can be generated.");
  const { rows } = await neonQuery("select count(*) as n from leads where campaign_id = $1", [campaignId]);
  if (!num(rows[0]?.["n"])) throw new Error("Upload a leads CSV first.");
  // Reset every downstream result so a rerun is idempotent and uses the latest prompts.
  await neonExecute([
    { query: `update leads set status = 'imported', rejection_reason = null, company_fit = null, company_reason = null, title_fit = null, title_reason = null, title_confidence = null, clean_first_name = null, clean_company_name = null
              where campaign_id = $1 and status not in ('dropped_blank','dropped_malformed')`, params: [campaignId] },
    { query: "delete from company_evaluations where campaign_id = $1", params: [campaignId] },
    { query: "delete from processing_batches where campaign_id = $1", params: [campaignId] },
    { query: "update processing_jobs set stage = 'clean', status = 'running', processed = 0, total = 0, lock_until = null, updated_at = now() where campaign_id = $1", params: [campaignId] },
    { query: "update campaigns set status = 'processing', stage = 'clean', paused = false, error = null, updated_at = now() where id = $1", params: [campaignId] },
  ]);
}

export async function setPaused(campaignId: string, paused: boolean) {
  await neonExecute("update campaigns set paused = $2, updated_at = now() where id = $1", [campaignId, paused]);
}

async function setStage(campaignId: string, stage: Stage, total: number) {
  await neonExecute([
    { query: "update processing_jobs set stage = $2, processed = 0, total = $3, updated_at = now() where campaign_id = $1", params: [campaignId, stage, total] },
    { query: "update campaigns set stage = $2, updated_at = now() where id = $1", params: [campaignId, stage] },
  ]);
}

/** Advances the job by one bounded unit of work. Safe to call repeatedly; a lock prevents overlap. */
export async function runStep(campaignId: string): Promise<{ stage: string; done: boolean }> {
  const lock = await neonExecute(
    `update processing_jobs set lock_until = now() + interval '120 seconds'
     where campaign_id = $1 and (lock_until is null or lock_until < now())
       and exists (select 1 from campaigns where id = $1 and status = 'processing' and not paused)
     returning stage`, [campaignId]);
  const stage = lock.rows[0]?.["stage"] as Stage | undefined;
  if (!stage) {
    const { rows } = await neonQuery("select stage, status from campaigns where id = $1", [campaignId]);
    return { stage: String(rows[0]?.["stage"] ?? "unknown"), done: rows[0]?.["status"] !== "processing" };
  }
  try {
    if (stage === "clean") await stepClean(campaignId);
    else if (stage === "company_fit") await stepCompanyFit(campaignId);
    else if (stage === "title_fit") await stepTitleFit(campaignId);
    else if (stage === "finalize") await stepFinalize(campaignId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("runStep failed", e);
    await neonExecute([
      { query: "update processing_jobs set errors = errors || $2::jsonb, lock_until = null where campaign_id = $1", params: [campaignId, JSON.stringify([{ message: `${stage}: ${message}` }])] },
      { query: "update campaigns set paused = true, error = $2 where id = $1", params: [campaignId, `Paused during ${stage}: ${message}`] },
    ]);
    return { stage, done: false };
  }
  await neonExecute("update processing_jobs set lock_until = null where campaign_id = $1", [campaignId]);
  const { rows } = await neonQuery("select stage, status from campaigns where id = $1", [campaignId]);
  return { stage: String(rows[0]?.["stage"]), done: rows[0]?.["status"] !== "processing" };
}

async function stepClean(campaignId: string) {
  await neonExecute([
    { query: `update leads l set status = 'dropped_duplicate', rejection_reason = 'Duplicate email (first occurrence kept: row ' || d.first_row || ')'
              from (select id, min(row_number) over (partition by email_norm) as first_row, row_number() over (partition by email_norm order by row_number) as rn
                    from leads where campaign_id = $1 and status = 'imported') d
              where l.id = d.id and d.rn > 1`, params: [campaignId] },
    { query: "update leads set status = 'clean' where campaign_id = $1 and status = 'imported'", params: [campaignId] },
    { query: `insert into company_evaluations (campaign_id, company_key, company_name)
              select $1, company_key, min(company_name) from leads where campaign_id = $1 and status = 'clean' and company_key is not null group by company_key
              on conflict do nothing`, params: [campaignId] },
    { query: "update leads set status = 'company_no_fit', company_fit = 'insufficient_data', company_reason = 'No company name or website provided', rejection_reason = 'Company not identifiable' where campaign_id = $1 and status = 'clean' and company_key is null", params: [campaignId] },
  ]);
  const { rows } = await neonQuery("select count(*) as n from company_evaluations where campaign_id = $1", [campaignId]);
  await setStage(campaignId, "company_fit", num(rows[0]?.["n"]));
}

const COMPANY_FIELDS = ["Company Name", "Organization", "Company Website", "Company Industry", "Company Industry Tags", "Company Product and Services", "Company Description", "Company SEO Description", "Company Employee Count", "Company Size", "Company Type", "Company Location", "Company Country", "Company State", "Company City", "Company Annual Revenue", "Company Founding Year", "Company Total headcount growth (12 months)"];

function companyFacts(raw: Record<string, string>, mapping: ColumnMapping) {
  const facts: Record<string, string> = {};
  const keys = new Set([...COMPANY_FIELDS, ...Object.entries(mapping).filter(([k]) => k.startsWith("company")).map(([, v]) => v)]);
  for (const k of keys) {
    const v = (raw[k] ?? "").trim();
    if (v) facts[k] = v.slice(0, 1500);
  }
  return facts;
}

async function getMapping(campaignId: string): Promise<ColumnMapping> {
  const { rows } = await neonQuery("select columns from uploaded_files where campaign_id = $1 and kind = 'csv'", [campaignId]);
  return ((rows[0]?.["columns"] as { mapping?: ColumnMapping } | null)?.mapping) ?? {};
}

async function stepCompanyFit(campaignId: string) {
  const { batchSize, concurrency } = await getSettings();
  const { results } = await neonQuery<NeonBatchResult>([
    { query: `select e.company_key, (select raw from leads l where l.campaign_id = e.campaign_id and l.company_key = e.company_key and l.status = 'clean' order by row_number limit 1) as raw
              from company_evaluations e where e.campaign_id = $1 and e.classification is null order by e.company_key limit $2`, params: [campaignId, batchSize] },
    { query: "select version, content from qualification_prompts where campaign_id = $1 and kind = 'company' order by version desc limit 1", params: [campaignId] },
  ]);
  const todo = results[0]!.rows;
  const prompt = results[1]!.rows[0];
  if (!prompt) throw new Error("Company-fit prompt missing");
  if (!todo.length) {
    await neonExecute([
      { query: `update leads l set company_fit = e.classification, company_reason = e.reason,
                  status = case when e.classification = 'fit' then 'company_fit' else 'company_no_fit' end,
                  rejection_reason = case when e.classification = 'fit' then null else 'Company ' || replace(e.classification, '_', ' ') end
                from company_evaluations e where l.campaign_id = $1 and l.status = 'clean' and e.campaign_id = $1 and e.company_key = l.company_key`, params: [campaignId] },
    ]);
    const { rows } = await neonQuery("select count(*) as n from leads where campaign_id = $1 and status = 'company_fit'", [campaignId]);
    await setStage(campaignId, "title_fit", num(rows[0]?.["n"]));
    return;
  }
  const mapping = await getMapping(campaignId);
  const version = num(prompt["version"]);
  const settled = await pool(todo, concurrency, async (r) => {
    const facts = companyFacts((r["raw"] as Record<string, string>) ?? {}, mapping);
    const res = await aiJson<{ classification: string; reason: string; confidence: number }>({
      name: "company_fit", schema: FIT_SCHEMA as unknown as Record<string, unknown>, instructions: String(prompt["content"]),
      input: `Evaluate this company. Use only these facts; missing fields are unknown, not evidence of fit.\n${JSON.stringify(facts, null, 1)}`,
    });
    return { key: String(r["company_key"]), ...res };
  });
  const ok = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  const failed = settled.length - ok.length;
  const stmts: Statement[] = ok.map((v) => ({
    query: "update company_evaluations set classification = $3, reason = $4, confidence = $5, prompt_version = $6, evaluated_at = now() where campaign_id = $1 and company_key = $2",
    params: [campaignId, v.key, v.classification, v.reason.slice(0, 2000), Math.max(0, Math.min(1, Number(v.confidence) || 0)), version],
  }));
  stmts.push({ query: "update processing_jobs set processed = (select count(*) from company_evaluations where campaign_id = $1 and classification is not null), updated_at = now() where campaign_id = $1", params: [campaignId] });
  stmts.push({ query: "insert into processing_batches (campaign_id, stage, size, succeeded, failed) values ($1, 'company_fit', $2, $3, $4)", params: [campaignId, todo.length, ok.length, failed] });
  await neonExecute(stmts);
  if (!ok.length && failed) {
    const reason = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
    throw new Error(reason?.reason instanceof Error ? reason.reason.message : "AI calls failed");
  }
}

const TITLE_BATCH_SCHEMA = {
  type: "object", additionalProperties: false, required: ["results"],
  properties: { results: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "classification", "reason", "confidence"], properties: { id: { type: "string" }, ...FIT_SCHEMA.properties } } } },
};

async function stepTitleFit(campaignId: string) {
  const { batchSize, concurrency } = await getSettings();
  const per = 20;
  const { results } = await neonQuery<NeonBatchResult>([
    { query: "select id, title, seniority, department from leads where campaign_id = $1 and status = 'company_fit' and title_fit is null order by id limit $2", params: [campaignId, per * Math.max(1, Math.min(batchSize, concurrency))] },
    { query: "select content from qualification_prompts where campaign_id = $1 and kind = 'title' order by version desc limit 1", params: [campaignId] },
  ]);
  const todo = results[0]!.rows;
  const prompt = results[1]!.rows[0];
  if (!prompt) throw new Error("Title-fit prompt missing");
  if (!todo.length) {
    await neonExecute("update leads set status = case when title_fit = 'fit' then 'title_fit' else 'title_no_fit' end, rejection_reason = case when title_fit = 'fit' then null else 'Title ' || replace(title_fit, '_', ' ') end where campaign_id = $1 and status = 'company_fit'", [campaignId]);
    const { rows } = await neonQuery("select count(*) as n from leads where campaign_id = $1 and status = 'title_fit'", [campaignId]);
    await setStage(campaignId, "finalize", num(rows[0]?.["n"]));
    return;
  }
  const chunks: Row[][] = [];
  for (let i = 0; i < todo.length; i += per) chunks.push(todo.slice(i, i + per));
  const settled = await pool(chunks, concurrency, async (chunk) => {
    const items = chunk.map((r) => ({ id: String(r["id"]), title: r["title"] ?? "", seniority: r["seniority"] ?? "", department: r["department"] ?? "" }));
    const res = await aiJson<{ results: { id: string; classification: string; reason: string; confidence: number }[] }>({
      name: "title_fit_batch", schema: TITLE_BATCH_SCHEMA, instructions: `${String(prompt["content"])}\n\nYou will receive several people; return one result per id. A blank title is insufficient_data.`,
      input: JSON.stringify(items),
    });
    return res.results.filter((x) => items.some((i) => i.id === x.id));
  });
  const ok = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  const stmts: Statement[] = ok.map((v) => ({
    query: "update leads set title_fit = $3, title_reason = $4, title_confidence = $5 where campaign_id = $1 and id = $2",
    params: [campaignId, v.id, v.classification, v.reason.slice(0, 1000), Math.max(0, Math.min(1, Number(v.confidence) || 0))],
  }));
  stmts.push({ query: "update processing_jobs set processed = (select count(*) from leads where campaign_id = $1 and status = 'company_fit' and title_fit is not null), updated_at = now() where campaign_id = $1", params: [campaignId] });
  stmts.push({ query: "insert into processing_batches (campaign_id, stage, size, succeeded, failed) values ($1, 'title_fit', $2, $3, $4)", params: [campaignId, todo.length, ok.length, todo.length - ok.length] });
  for (let i = 0; i < stmts.length; i += 150) await neonExecute(stmts.slice(i, i + 150));
  if (!ok.length) {
    const reason = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
    throw new Error(reason?.reason instanceof Error ? reason.reason.message : "AI calls returned no results");
  }
}

async function stepFinalize(campaignId: string) {
  const { rows } = await neonQuery("select id, email, first_name, raw, company_name, company_domain from leads where campaign_id = $1 and status = 'title_fit' and clean_company_name is null order by id limit 400", [campaignId]);
  if (!rows.length) {
    await neonExecute([
      { query: "update processing_jobs set stage = 'done', status = 'completed', updated_at = now() where campaign_id = $1", params: [campaignId] },
      { query: "update campaigns set stage = 'done', status = 'completed', updated_at = now() where id = $1", params: [campaignId] },
    ]);
    return;
  }
  const mapping = await getMapping(campaignId);
  const stmts: Statement[] = rows.map((r) => {
    const email = String(r["email"] ?? "");
    const domain = String(r["company_domain"] ?? "");
    const company = String(r["company_name"] ?? "");
    const raw = (r["raw"] as Record<string, string>) ?? {};
    const cleanFirst = cleanPersonName(String(r["first_name"] ?? "") || pick(raw, mapping.full_name));
    const cleanCompany = cleanCompanyName(company) || company;
    const { status, reason } = finalCheck(email, domain, company);
    return { query: "update leads set status = $2, rejection_reason = $3, clean_first_name = $4, clean_company_name = $5 where id = $1", params: [r["id"], status, reason, cleanFirst, cleanCompany] };
  });
  stmts.push({ query: "update processing_jobs set processed = processed + $2, updated_at = now() where campaign_id = $1", params: [campaignId, rows.length] });
  await neonExecute(stmts);
}

// ---------------- Original attachments ----------------
export async function getAttachment(campaignId: string, kind: "csv" | "icp") {
  const { rows } = await neonQuery(
    `select f.filename, f.size_bytes, coalesce(octet_length(a.content), 0) as stored_bytes
     from uploaded_files f
     left join campaign_attachments a on a.campaign_id = f.campaign_id and a.kind = f.kind
     where f.campaign_id = $1 and f.kind = $2 limit 1`,
    [campaignId, kind],
  );
  const row = rows[0];
  return row ? { filename: String(row["filename"]), sizeBytes: num(row["size_bytes"]), storedBytes: num(row["stored_bytes"]) } : null;
}

export async function readAttachmentChunk(campaignId: string, kind: "csv" | "icp", offset: number, limit: number) {
  const { rows } = await neonQuery(
    `select encode(substring(content from $3 for $4), 'base64') as content
     from campaign_attachments where campaign_id = $1 and kind = $2`,
    [campaignId, kind, offset, limit],
  );
  return String(rows[0]?.["content"] ?? "");
}

// ---------------- Results ----------------
export async function getSummary(campaignId: string) {
  const { results } = await neonQuery<NeonBatchResult>([
    { query: "select status, count(*) as n from leads where campaign_id = $1 group by status", params: [campaignId] },
    { query: "select count(*) filter (where classification is not null) as scored, count(*) filter (where classification = 'fit') as fit, count(*) as total from company_evaluations where campaign_id = $1", params: [campaignId] },
    { query: "select count(*) as n from leads where campaign_id = $1 and title_fit is not null", params: [campaignId] },
  ], [], { "Neon-Batch-Read-Only": "true" });
  const by: Record<string, number> = {};
  for (const r of results[0]!.rows) by[String(r["status"])] = num(r["n"]);
  const c = results[1]!.rows[0] ?? {};
  return {
    ...summarizeStatuses(by),
    companiesScored: num(c["scored"]), companiesTotal: num(c["total"]), companiesFit: num(c["fit"]),
    titlesScored: num(results[2]!.rows[0]?.["n"]),
  };
}

export type LeadFilters = { page: number; pageSize: number; search: string; companyFit: string; titleFit: string; status: string };

export async function listLeads(campaignId: string, f: LeadFilters) {
  const where = `campaign_id = $1 and ($2 = '' or email ilike '%' || $2 || '%' or company_name ilike '%' || $2 || '%' or first_name ilike '%' || $2 || '%' or title ilike '%' || $2 || '%')
    and ($3 = '' or coalesce(company_fit, 'pending') = $3) and ($4 = '' or coalesce(title_fit, 'pending') = $4)
    and ($5 = '' or status = $5)`;
  const p = [campaignId, f.search, f.companyFit, f.titleFit, f.status];
  const { results } = await neonQuery<NeonBatchResult>([
    { query: `select count(*) as n from leads where ${where}`, params: p },
    { query: `select id, row_number, email, first_name, clean_first_name, title, company_name, clean_company_name, company_fit, company_reason, title_fit, title_reason, status, rejection_reason
              from leads where ${where} order by row_number limit $6 offset $7`, params: [...p, f.pageSize, (f.page - 1) * f.pageSize] },
  ], [], { "Neon-Batch-Read-Only": "true" });
  return {
    total: num(results[0]!.rows[0]?.["n"]),
    rows: results[1]!.rows.map((r) => ({
      id: String(r["id"]), row: num(r["row_number"]), email: (r["email"] as string) ?? "", firstName: (r["clean_first_name"] as string) || (r["first_name"] as string) || "",
      title: (r["title"] as string) ?? "", company: (r["clean_company_name"] as string) || (r["company_name"] as string) || "",
      companyFit: (r["company_fit"] as string | null) ?? null, companyReason: (r["company_reason"] as string | null) ?? null,
      titleFit: (r["title_fit"] as string | null) ?? null, titleReason: (r["title_reason"] as string | null) ?? null,
      status: String(r["status"]), rejectionReason: (r["rejection_reason"] as string | null) ?? null,
    })),
  };
}

export async function qualifiedPage(campaignId: string, afterId: number, limit: number) {
  const { rows } = await neonQuery("select id, raw, clean_first_name, clean_company_name, company_reason, title_reason from leads where campaign_id = $1 and status = 'qualified' and id > $2 order by id limit $3", [campaignId, afterId, limit]);
  return rows;
}

export async function getCsvColumns(campaignId: string): Promise<string[]> {
  const { rows } = await neonQuery("select columns from uploaded_files where campaign_id = $1 and kind = 'csv'", [campaignId]);
  return ((rows[0]?.["columns"] as { columns?: string[] } | null)?.columns) ?? [];
}
