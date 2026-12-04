import { streamResponse, GatewayError } from "@lovable.dev/ai-gateway";

const MODEL = "openai/gpt-6.1-sol" as const;

/** Streams a JSON-schema response to completion and returns the parsed object. */
export async function aiJson<T>(opts: { instructions: string; input: string; name: string; schema: Record<string, unknown> }): Promise<T> {
  if (process.env["AI_TEST_MODE"] === "deterministic" && (opts.name === "company_fit" || opts.name === "title_fit_batch")) return deterministicAi(opts.name, opts.input) as T;
  let text = "";
  try {
    const stream = await streamResponse({
      model: MODEL,
      instructions: opts.instructions,
      input: opts.input,
      reasoning: { effort: "low" },
      text: { format: { type: "json_schema", name: opts.name, schema: opts.schema, strict: true } },
    });
    for await (const ev of stream) {
      if (ev.type === "response.output_text.delta") text += ev.delta;
    }
  } catch (err) {
    if (err instanceof GatewayError) {
      console.error("AI gateway error", err.code, err.httpStatus, err.message);
      throw new Error(`AI request failed (${err.code})`);
    }
    throw err;
  }
  return JSON.parse(text) as T;
}

export const FIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["classification", "reason", "confidence"],
  properties: {
    classification: { type: "string", enum: ["fit", "no_fit", "insufficient_data"] },
    reason: { type: "string" },
    confidence: { type: "number" },
  },
} as const;

/** Runs tasks with bounded concurrency. */
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = { status: "fulfilled", value: await fn(items[idx]!) }; }
      catch (e) { out[idx] = { status: "rejected", reason: e }; }
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------- Deterministic TEST MODE (throughput testing only; never real qualification) ----------
// Enabled only when the server runs with AI_TEST_MODE=deterministic. Results are labelled.
const TEST_LABEL = "[TEST MODE: deterministic, not AI]";
function hash(s: string) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function deterministicAi(name: string, input: string): unknown {
  if (name === "title_fit_batch") {
    const items = JSON.parse(input) as { id: string; title: string }[];
    return { results: items.map((i) => {
      const fit = /(head|director|vp|vice|chief|manager|lead)/i.test(String(i.title ?? ""));
      return { id: i.id, classification: fit ? "fit" : "no_fit", reason: `${TEST_LABEL} title rule`, confidence: 0.5 };
    }) };
  }
  if (name === "company_fit") {
    const fit = hash(input) % 2 === 0;
    return { classification: fit ? "fit" : "no_fit", reason: `${TEST_LABEL} hash rule`, confidence: 0.5 };
  }
  throw new Error(`AI_TEST_MODE has no deterministic output for ${name}`);
}
